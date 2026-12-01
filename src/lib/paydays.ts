// What the Payday Plan buttons do to a profile. Pure: each returns a new profile.
//
// - Accept (or adjust, then accept) a split: stores the amounts and where each goes.
// - "I got paid": records what landed (typed-in accounts and the demo; synced accounts
//   learn it from the bank) and adds it to the receiving account's balance.
// - Tick a transfer: on typed-in accounts the balances move (there's no bank to tell us);
//   on synced accounts it's only noted until the bank shows the transfer.
// Money only ever moves between the user's own accounts here, so totals are conserved.

import { checklist, decisionFor, operatingAccount } from "./engine/actuals";
import { goalRoomLeft, type SplitLeg, type WindfallSplit } from "./engine/plan";
import { incomeDefaults, withTaxTracking } from "./engine/rules";
import type { Account, PaydayDecision, PaydayLegKind, Profile, Transaction } from "./types";

// A live bank connection. (Demo accounts say "via Plaid Sandbox" but are a snapshot: nothing syncs.)
const isSynced = (a?: Account) => Boolean(a?.connectionId);

function upsertDecision(p: Profile, d: PaydayDecision): Profile {
  const rest = (p.paydays ?? []).filter((x) => x.key !== d.key);
  return { ...p, paydays: [...rest, d] };
}

function moveBalance(p: Profile, id: string, delta: number): Profile {
  return { ...p, accounts: p.accounts.map((a) => (a.id === id ? { ...a, balanceCents: a.balanceCents + delta } : a)) };
}

/** Legs as stored: amount and destination only. Zero legs are dropped. */
export function legsOf(legs: Pick<SplitLeg, "kind" | "amountCents" | "toAccountId">[]): PaydayDecision["legs"] {
  return legs.filter((l) => l.amountCents > 0).map((l) => ({ kind: l.kind, amountCents: l.amountCents, ...(l.toAccountId ? { toAccountId: l.toAccountId } : {}) }));
}

/**
 * Never more toward goals than they still need (after what's saved and other committed
 * splits): the extra stays in checking, as part of "Bills & everyday spending".
 */
function capGoals(p: Profile, key: string, legs: PaydayDecision["legs"]): PaydayDecision["legs"] {
  const g = legs.find((l) => l.kind === "goals");
  if (!g) return legs;
  // A goals move this split already made is in the goal account's balance (so not in the
  // room left), but it's still this split's: allow it back.
  const prev = decisionFor(p, key);
  const made = prev ? checklist(p, prev).steps.filter((s) => s.kind === "goals" && (s.status === "done" || s.status === "seen")).reduce((s, x) => s + x.amountCents, 0) : 0;
  return capLeg(p, legs, "goals", Math.min(g.amountCents, goalRoomLeft(p, key) + made));
}

/** Lower one leg to `cents`; the difference stays in checking ("keep"). */
function capLeg(p: Profile, legs: PaydayDecision["legs"], kind: PaydayLegKind, cents: number): PaydayDecision["legs"] {
  const leg = legs.find((l) => l.kind === kind);
  const extra = leg ? leg.amountCents - cents : 0;
  if (extra <= 0) return legs;
  const checking = operatingAccount(p)?.id;
  const out = legs.map((l) => (l.kind === kind ? { ...l, amountCents: cents } : l.kind === "keep" ? { ...l, amountCents: l.amountCents + extra } : l));
  if (!out.some((l) => l.kind === "keep")) out.push({ kind: "keep", amountCents: extra, ...(checking ? { toAccountId: checking } : {}) });
  return out.filter((l) => l.amountCents > 0);
}

/**
 * Accept a split. `legs` defaults to the suggested ones; `basisCents` defaults to the
 * payment amount (or, when re-accepting after the money landed, what actually landed).
 */
export function acceptSplit(p: Profile, w: WindfallSplit, opts: { legs?: Pick<SplitLeg, "kind" | "amountCents" | "toAccountId">[]; basisCents?: number; adjusted?: boolean } = {}): Profile {
  if (!w.key) return p;
  const prev = decisionFor(p, w.key);
  const legs = capGoals(p, w.key, legsOf(opts.legs ?? w.legs));
  return upsertDecision(p, {
    key: w.key,
    basisCents: opts.basisCents ?? prev?.receipt?.amountCents ?? w.receipt?.amountCents ?? w.amountCents,
    legs,
    adjusted: opts.adjusted ?? false,
    acceptedAt: p.today,
    receipt: prev?.receipt,
    done: prev?.done ?? {},
  });
}

/** Undo an acceptance (back to the suggested split). Ticked transfers are forgotten only if none moved money. */
export function unacceptSplit(p: Profile, key: string): Profile {
  const d = decisionFor(p, key);
  if (!d || Object.keys(d.done).length > 0 || d.receipt) return p;
  return { ...p, paydays: (p.paydays ?? []).filter((x) => x.key !== key) };
}

/**
 * "I got paid": the payment landed in checking. Accepts the split as suggested if it
 * wasn't yet, records the receipt, and adds the money to checking (typed-in only; a
 * synced balance comes from the bank).
 */
export function gotPaid(p: Profile, w: WindfallSplit, amountCents: number, date: string, streamName: string): Profile {
  const op = operatingAccount(p);
  if (!w.key || !op || isSynced(op) || amountCents <= 0) return p;
  const accepted = decisionFor(p, w.key) ? p : acceptSplit(p, w, { basisCents: w.amountCents });
  const d = decisionFor(accepted, w.key)!;
  const transactionId = `paid-${w.key}`;
  const withReceipt = upsertDecision(accepted, { ...d, receipt: { date, amountCents, accountId: op.id, transactionId, source: "you" } });
  const withTx = {
    ...withReceipt,
    transactions: [{ id: transactionId, accountId: op.id, postedDate: date, amountCents, merchant: streamName, category: "Income" }, ...withReceipt.transactions.filter((t) => t.id !== transactionId)],
  };
  return moveBalance(withTx, op.id, amountCents);
}

/** Tick (or untick) one transfer on the checklist. */
export function tickStep(p: Profile, key: string, kind: PaydayLegKind, on: boolean): Profile {
  const d = decisionFor(p, key);
  if (!d) return p;
  const list = checklist(p, d);
  const step = list.steps.find((s) => s.kind === kind);
  // Seen in the bank: nothing to tick. Skipped: un-skip it first. A different amount
  // landed (paused): re-accept the split before moving any money.
  if (!step || step.status === "seen" || step.status === "skipped" || (on && list.paused)) return p;
  const done = { ...d.done };
  if (on) done[kind] = p.today;
  else delete done[kind];
  // A goals step capped below its leg (the goals needed less): ticking makes the cap part
  // of the split, so the step shows, and unticking moves back, exactly what moved.
  const legs = on && kind === "goals" ? capLeg(p, d.legs, "goals", step.amountCents) : d.legs;
  let next = upsertDecision(p, { ...d, legs, done });
  // Typed-in accounts: the user is the bank. Move the money (or move it back).
  const from = p.accounts.find((a) => a.id === step.fromAccountId);
  const to = p.accounts.find((a) => a.id === step.toAccountId);
  const wasMoved = step.status === "done";
  if (!isSynced(from) && !isSynced(to) && on !== wasMoved) {
    const sign = on ? 1 : -1;
    next = moveBalance(moveBalance(next, step.fromAccountId, -sign * step.amountCents), step.toAccountId, sign * step.amountCents);
  }
  return next;
}

// ---------------------------------------------------------------------------
// Money nobody projected

/**
 * "Split it": a surprise deposit was income. Add it as a one-off payment from that payer
 * on that day; the matcher pairs it with the deposit, so it lands in the Payday Plan
 * (tax set-aside first) like any other payment. Untaxed unless taxes come out of the pay.
 */
export function splitSurprise(p: Profile, t: Transaction): Profile {
  const id = `oneoff-${t.id}`;
  if (p.incomeStreams.some((s) => s.id === id)) return p;
  // Untaxed income turns on estimated-tax tracking if it isn't on yet.
  return withTaxTracking({
    ...p,
    incomeStreams: [
      ...p.incomeStreams,
      {
        id,
        name: t.merchant,
        kind: "freelance_client",
        cadence: "irregular",
        confidence: "certain",
        amountSpreadCents: 0,
        taxWithheld: incomeDefaults(p).taxWithheld,
        summary: "One-off payment",
        payments: [{ label: t.merchant, expectedDate: t.postedDate, amountCents: t.amountCents }],
      },
    ],
  });
}

/** "Not income": a refund, a reimbursement, money from a friend. No alert, no tax. */
export function ignoreDeposit(p: Profile, transactionId: string): Profile {
  return { ...p, ignoredDeposits: [...new Set([...(p.ignoredDeposits ?? []), transactionId])] };
}

/**
 * Demo only: money arrives in checking as a bank deposit would (a transaction, and the
 * balance goes up). Nothing links it to a payment: the matcher decides, exactly as it does
 * with real bank data.
 */
export function simulateDeposit(p: Profile, from: string, amountCents: number, date = p.today): Profile {
  const op = operatingAccount(p);
  if (!op || amountCents <= 0 || !from.trim()) return p;
  const n = p.transactions.filter((t) => t.id.startsWith("sim-")).length + 1;
  const tx: Transaction = { id: `sim-${n}-${date}`, accountId: op.id, postedDate: date, amountCents, merchant: from.trim(), category: "Deposit" };
  return moveBalance({ ...p, transactions: [tx, ...p.transactions] }, op.id, amountCents);
}

/** "It was Halden": this deposit is that expected payment (when the matcher didn't pair them itself). */
export function linkDeposit(p: Profile, transactionId: string, paymentKey: string): Profile {
  // One deposit per payment: drop any other link to the same payment.
  const rest = Object.fromEntries(Object.entries(p.depositLinks ?? {}).filter(([tx, key]) => tx !== transactionId && key !== paymentKey));
  return { ...p, depositLinks: { ...rest, [transactionId]: paymentKey } };
}

/**
 * "I made all these moves": ticks every move still to do. On typed-in accounts the
 * balances move (each step through tickStep, so a capped goals step moves its cap).
 */
export function tickAll(p: Profile, key: string): Profile {
  const d = decisionFor(p, key);
  if (!d) return p;
  let next = p;
  for (const s of checklist(p, d).steps.filter((x) => x.status === "todo")) next = tickStep(next, key, s.kind, true);
  return next;
}

/**
 * Don't make this move (or, with on = false, make it after all). The money stays where it
 * landed and the forecast stops assuming the move. Only a move still to do (or ticked but
 * not yet seen at the bank) can be skipped: one already made has to be unticked first.
 */
export function skipStep(p: Profile, key: string, kind: PaydayLegKind, on: boolean): Profile {
  const d = decisionFor(p, key);
  if (!d) return p;
  const list = checklist(p, d);
  const step = list.steps.find((s) => s.kind === kind);
  // Nothing to skip before the money lands (un-accept the split instead).
  if (!step || (on && !list.receipt)) return p;
  const skipped = { ...d.skipped };
  if (on) {
    if (step.status !== "todo" && step.status !== "waiting") return p;
    skipped[kind] = p.today;
  } else {
    if (step.status !== "skipped") return p;
    delete skipped[kind];
  }
  // A skipped move isn't ticked.
  const done = { ...d.done };
  if (on) delete done[kind];
  return upsertDecision(p, { ...d, done, skipped });
}

/** Skip every move still to do for this payment. */
export function skipAll(p: Profile, key: string): Profile {
  const d = decisionFor(p, key);
  if (!d) return p;
  let next = p;
  for (const s of checklist(p, d).steps.filter((x) => x.status === "todo" || x.status === "waiting")) next = skipStep(next, key, s.kind, true);
  return next;
}
