// What the Payday Plan buttons do to a profile. Pure: each returns a new profile.
//
// - Accept (or adjust, then accept) a split: stores the amounts and where each goes.
// - "I got paid": records what landed (typed-in accounts and the demo; synced accounts
//   learn it from the bank) and adds it to the receiving account's balance.
// - Tick a transfer: on typed-in accounts the balances move (there's no bank to tell us);
//   on synced accounts it's only noted until the bank shows the transfer.
// Money only ever moves between the user's own accounts here, so totals are conserved.

import { checklist, decisionFor, operatingAccount } from "./engine/actuals";
import type { SplitLeg, WindfallSplit } from "./engine/plan";
import type { Account, PaydayDecision, PaydayLegKind, Profile } from "./types";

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
 * Accept a split. `legs` defaults to the suggested ones; `basisCents` defaults to the
 * payment amount (or, when re-accepting after the money landed, what actually landed).
 */
export function acceptSplit(p: Profile, w: WindfallSplit, opts: { legs?: Pick<SplitLeg, "kind" | "amountCents" | "toAccountId">[]; basisCents?: number; adjusted?: boolean } = {}): Profile {
  if (!w.key) return p;
  const prev = decisionFor(p, w.key);
  const legs = legsOf(opts.legs ?? w.legs);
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
  const step = checklist(p, d).steps.find((s) => s.kind === kind);
  if (!step || step.status === "seen") return p;
  const done = { ...d.done };
  if (on) done[kind] = p.today;
  else delete done[kind];
  let next = upsertDecision(p, { ...d, done });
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
