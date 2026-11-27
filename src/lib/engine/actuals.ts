// What actually happened, next to what the forecast expected. Pure and deterministic.
//
// 1. Incoming cash: each expected payment is matched to the deposit that paid it (bank
//    data via Plaid, or the user's "I got paid"). Received payments leave the forecast,
//    because the balance already holds the money; that's what keeps it from counting twice.
// 2. The Payday Plan checklist: for a split the user accepted, the transfers still to make.
//    Money that already sits in the right account isn't a transfer. A transfer is done
//    when the user ticks it (typed-in accounts) or when the bank shows it (synced ones).
//
// No imports from forecast.ts at runtime: forecast.ts and plan.ts call into this module.

import { addDays, daysBetween } from "../format";
import { goalNeedCents } from "./goals";
import { estimatedTaxPeriod } from "./taxPeriods";
import type { Account, PaydayDecision, PaydayLegKind, PaydayReceipt, Profile, Transaction } from "../types";

export const paymentKey = (streamId: string, expectedDate: string) => `${streamId}@${expectedDate}`;

/** How far back expected payments are checked against bank data. */
export const LOOKBACK_DAYS = 60;
/** A deposit can come a few days early, or a couple of weeks late. */
const EARLY_DAYS = 5;
const LATE_DAYS = 14;
/** One that names the client can come much earlier (an invoice paid early). */
const EARLY_BY_NAME_DAYS = 30;
/** A transfer for a checklist step shows up in the bank within this many days of the payment. */
const STEP_DAYS = 10;
/** Deposits smaller than this aren't worth flagging as "not projected". */
const UNPROJECTED_MIN_CENTS = 10_000;

export interface ExpectedItem {
  key: string;
  streamId: string;
  streamName: string;
  label: string;
  expectedDate: string;
  earliestDate: string;
  latestDate: string;
  amountCents: number;
  spreadCents: number;
  taxWithheld: boolean;
  /** Paid on a schedule (salary, stipend): never "early by weeks"; that's the previous paycheck. */
  regular: boolean;
}

export interface IncomingItem extends ExpectedItem {
  status: "waiting" | "received" | "overdue";
  receipt?: PaydayReceipt;
  /** Received minus expected (negative = short). */
  diffCents?: number;
  /** Days after the expected date it landed (negative = early). */
  daysLate?: number;
}

export interface Incoming {
  items: IncomingItem[];
  /** Money in that no expected payment accounts for (since Runway started projecting). */
  unprojected: Transaction[];
}

export const operatingAccount = (p: Profile): Account | undefined => p.accounts.find((a) => a.tier === "operating");
export const decisionFor = (p: Profile, key: string): PaydayDecision | undefined => p.paydays?.find((d) => d.key === key);

const STOP = new Set(["the", "and", "llc", "inc", "co", "corp", "ltd", "payment", "payments", "pay", "for", "from", "client"]);
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w));

/** Does a bank description name this income source? ("Halden Media LLC" ~ "Halden Magazine") */
export function namesMatch(description: string, streamName: string): boolean {
  const have = new Set(tokens(description));
  return tokens(streamName).some((w) => have.has(w));
}

export function expectedItems(p: Profile): ExpectedItem[] {
  // 60 days back, or to the start of the current tax period if that's earlier: payments
  // received this period must stay in this period's estimated tax.
  const lookback = addDays(p.today, -LOOKBACK_DAYS);
  const periodStart = p.tax ? estimatedTaxPeriod(p.tax.periodEnd).periodStart : lookback;
  const from = periodStart < lookback ? periodStart : lookback;
  return p.incomeStreams.flatMap((s) =>
    s.payments
      .filter((pay) => (pay.latestDate ?? pay.expectedDate) >= from)
      .map((pay) => ({
        key: paymentKey(s.id, pay.expectedDate),
        streamId: s.id,
        streamName: s.name,
        label: pay.label ?? s.name,
        expectedDate: pay.expectedDate,
        earliestDate: pay.earliestDate ?? pay.expectedDate,
        latestDate: pay.latestDate ?? pay.expectedDate,
        amountCents: pay.amountCents,
        spreadCents: s.amountSpreadCents,
        taxWithheld: s.taxWithheld,
        regular: s.cadence !== "irregular" && s.cadence !== "per_term",
      })),
  );
}

const cache = new WeakMap<Profile, Incoming>();

export function incoming(p: Profile): Incoming {
  let r = cache.get(p);
  if (!r) {
    r = buildIncoming(p);
    cache.set(p, r);
  }
  return r;
}

function buildIncoming(p: Profile): Incoming {
  const expected = expectedItems(p).sort((a, b) => (a.expectedDate < b.expectedDate ? -1 : a.expectedDate > b.expectedDate ? 1 : a.key < b.key ? -1 : 1));
  const cash = new Set(p.accounts.filter((a) => a.type === "checking" || a.type === "savings").map((a) => a.id));
  const deposits = p.transactions.filter((t) => t.amountCents > 0 && !t.isInternalTransfer && cash.has(t.accountId) && t.postedDate <= p.today);
  const used = new Set<string>();
  // Receipts the user recorded or confirmed come first, and their transactions are taken.
  for (const d of p.paydays ?? []) if (d.receipt?.transactionId) used.add(d.receipt.transactionId);
  // Deposits the user linked to a payment ("It was Halden"): payment key → transaction.
  const byTx = new Map(deposits.map((t) => [t.id, t]));
  const linked = new Map<string, Transaction>();
  for (const [txId, key] of Object.entries(p.depositLinks ?? {})) {
    const t = byTx.get(txId);
    if (t && !used.has(txId)) {
      linked.set(key, t);
      used.add(txId);
    }
  }

  // When Runway started expecting payments: the setup date (signed in), or today (demo
  // personas). Older bank history was never projected: it can't be "unexpected", or an
  // early payment. It must not depend on the payment list, which "Split it" adds to.
  const since = p.trackingSince ?? p.today;

  const items: IncomingItem[] = expected.map((e) => {
    const stored = decisionFor(p, e.key)?.receipt;
    if (stored) return received(e, stored);
    const link = linked.get(e.key);
    if (link) return received(e, { date: link.postedDate, amountCents: link.amountCents, accountId: link.accountId, transactionId: link.id, source: "bank" });
    const from = addDays(e.earliestDate, -EARLY_DAYS);
    const fromByName = addDays(e.earliestDate, -EARLY_BY_NAME_DAYS);
    const to = addDays(e.latestDate, LATE_DAYS);
    const tolerance = Math.max(e.spreadCents, Math.round(e.amountCents * 0.15));
    const best = deposits
      .filter((t) => !used.has(t.id) && t.postedDate >= fromByName && t.postedDate <= to)
      .map((t) => ({ t, name: namesMatch(t.merchant, e.streamName), off: Math.abs(t.amountCents - e.amountCents), days: Math.abs(daysBetween(e.expectedDate, t.postedDate)) }))
      // Early by more than a few days only counts for a client (not a paycheck), when the
      // deposit names them, is about the right amount, and arrived after tracking began.
      .filter((c) => c.t.postedDate >= from || (!e.regular && c.name && c.off <= tolerance && c.t.postedDate >= since))
      .filter((c) => c.name || c.off <= tolerance)
      .sort((a, b) => Number(b.name) - Number(a.name) || a.days - b.days || a.off - b.off || (a.t.id < b.t.id ? -1 : 1))[0];
    if (best) {
      used.add(best.t.id);
      return received(e, { date: best.t.postedDate, amountCents: best.t.amountCents, accountId: best.t.accountId, transactionId: best.t.id, source: "bank" });
    }
    return { ...e, status: p.today > e.latestDate ? "overdue" : "waiting" };
  });

  // Only flag deposits from when Runway was already expecting payments (see `since`).
  const floor = addDays(p.today, -LOOKBACK_DAYS);
  const unprojected = deposits.filter((t) => !used.has(t.id) && t.amountCents >= UNPROJECTED_MIN_CENTS && t.postedDate >= (since > floor ? since : floor));
  return { items, unprojected };
}

/** A deposit this size or bigger that nobody projected gets an alert (the Payday Plan's own threshold). */
export const SURPRISE_MIN_CENTS = 50_000;

/**
 * Big money in that no projection accounts for: a new client, a forgotten invoice, a bonus.
 * For a freelancer it still owes tax, so it's worth flagging. Not flagged: deposits the user
 * said aren't income, and money from a regular paycheck source (an expected kind of deposit
 * that just wasn't scheduled).
 */
export function surprises(p: Profile): Transaction[] {
  const ignored = new Set(p.ignoredDeposits ?? []);
  const regular = p.incomeStreams.filter((s) => s.cadence !== "irregular" && s.cadence !== "per_term");
  return incoming(p).unprojected.filter(
    (t) => t.amountCents >= SURPRISE_MIN_CENTS && !ignored.has(t.id) && !regular.some((s) => namesMatch(t.merchant, s.name)),
  );
}

function received(e: ExpectedItem, r: PaydayReceipt): IncomingItem {
  return { ...e, status: "received", receipt: r, diffCents: r.amountCents - e.amountCents, daysLate: daysBetween(e.expectedDate, r.date) };
}

/** Expected payments that already landed: the forecast drops them (the balance has the money). */
export function receivedKeys(p: Profile): Set<string> {
  return new Set(incoming(p).items.filter((i) => i.status === "received").map((i) => i.key));
}

/**
 * How long a payment that landed without an accepted split is still split (and its moves
 * assumed). After that, the assumption ends; an accepted split's checklist never expires.
 */
export const RECENT_DAYS = 14;

/** Untaxed payments that landed in the last two weeks: the Payday Plan still splits them. */
export function recentlyLanded(p: Profile): IncomingItem[] {
  const since = addDays(p.today, -RECENT_DAYS);
  return incoming(p).items.filter((i) => i.status === "received" && !i.taxWithheld && i.receipt!.date >= since);
}

// ---------------------------------------------------------------------------
// The checklist for an accepted split.

export interface ChecklistStep {
  kind: PaydayLegKind;
  amountCents: number;
  fromAccountId: string;
  toAccountId: string;
  /**
   * todo: still to do. waiting: ticked, but the bank (synced account) hasn't shown it yet.
   * done: ticked on typed-in accounts (balances were moved). seen: the bank shows it.
   * skipped: the user chose not to make it; the money stays where it landed.
   */
  status: "todo" | "waiting" | "done" | "seen" | "skipped";
  transactionId?: string;
}

export interface Checklist {
  /** The account the money lands in (or landed in). */
  landsIn: string;
  receipt?: PaydayReceipt;
  steps: ChecklistStep[];
  /** What landed differs from what the split was accepted for: re-accept before moving money. */
  paused?: { receivedCents: number; basisCents: number };
  /** What this split moves to goals: its goals leg, capped at what the goals still need. */
  goalsCents?: number;
}

/** Where a leg's money belongs: its own account, or checking for "keep" and "spend". */
export function legDestination(p: Profile, leg: PaydayDecision["legs"][number]): string | undefined {
  return leg.kind === "keep" || leg.kind === "spend" ? operatingAccount(p)?.id : leg.toAccountId;
}

const checklistCache = new WeakMap<Profile, Map<string, { d: PaydayDecision; c: Checklist }>>();

/**
 * Every checklist at once, sharing one set of bank transfers: a transfer can tick off one
 * step of one payment, never two (oldest payment first).
 */
function allChecklists(p: Profile) {
  let m = checklistCache.get(p);
  if (!m) {
    m = new Map();
    const used = new Set<string>();
    // Goals never get more than they still need, oldest payment first.
    const goalRoom = { left: goalNeedCents(p) };
    const items = new Map(incoming(p).items.map((i) => [i.key, i]));
    const date = (d: PaydayDecision) => items.get(d.key)?.receipt?.date ?? d.receipt?.date ?? "9999";
    for (const d of [...effectiveDecisions(p)].sort((a, b) => (date(a) < date(b) ? -1 : date(a) > date(b) ? 1 : a.key < b.key ? -1 : 1))) {
      m.set(d.key, { d, c: buildChecklist(p, d, used, goalRoom) });
    }
    // A skipped step the bank shows anyway (the user made it after all): matched only to
    // transfers no step still to do claimed, so one transfer never counts twice.
    for (const { c } of m.values()) {
      if (!c.receipt) continue;
      for (const s of c.steps.filter((x) => x.status === "skipped")) {
        const seen = seenInBank(p, c.receipt, c.landsIn, s.toAccountId, s.amountCents, used);
        if (seen) {
          used.add(seen.id);
          s.status = "seen";
          s.transactionId = seen.id;
        }
      }
    }
    checklistCache.set(p, m);
  }
  return m;
}

export function checklist(p: Profile, d: PaydayDecision): Checklist {
  const known = allChecklists(p).get(d.key);
  return known && known.d === d ? known.c : buildChecklist(p, d, new Set());
}

function buildChecklist(p: Profile, d: PaydayDecision, used: Set<string>, goalRoom = { left: goalNeedCents(p) }): Checklist {
  const item = incoming(p).items.find((i) => i.key === d.key);
  const receipt = item?.receipt ?? d.receipt;
  const landsIn = receipt?.accountId ?? operatingAccount(p)?.id ?? "";
  // Live bank connections only: the demo's "via Plaid Sandbox" accounts are a snapshot.
  const synced = new Set(p.accounts.filter((a) => a.connectionId).map((a) => a.id));
  const steps: ChecklistStep[] = [];
  let goalsCents: number | undefined;
  for (const leg of d.legs) {
    const to = legDestination(p, leg);
    // Already where it belongs (keep/spend landing in checking), or nowhere to send it.
    if (leg.amountCents <= 0 || !to || to === landsIn) continue;
    // A skipped step looks at the bank only after every step still to do (allChecklists).
    const isSkipped = Boolean(d.skipped?.[leg.kind]);
    const seen = receipt && !isSkipped ? seenInBank(p, receipt, landsIn, to, leg.amountCents, used) : undefined;
    if (seen) used.add(seen.id);
    const ticked = d.done[leg.kind];
    // What the bank shows wins over a skip; a skip wins over a tick.
    const status: ChecklistStep["status"] = seen ? "seen" : d.skipped?.[leg.kind] ? "skipped" : ticked ? (synced.has(landsIn) || synced.has(to) ? "waiting" : "done") : "todo";
    let amountCents = leg.amountCents;
    if (leg.kind === "goals") {
      // Still to arrive in the goal account: never more than the goals still need (what's
      // already there counts in goalNeedCents through the account's balance).
      if (status === "todo" || status === "waiting") {
        amountCents = Math.max(0, Math.min(amountCents, goalRoom.left));
        goalRoom.left -= amountCents;
      }
      // Skipped: nothing goes to goals from this split (unless the bank shows it after all).
      goalsCents = status === "skipped" ? 0 : amountCents;
      if (amountCents <= 0) continue;
    }
    steps.push({ kind: leg.kind, amountCents, fromAccountId: landsIn, toAccountId: to, status, transactionId: seen?.id });
  }
  const paused = receipt && receipt.amountCents !== d.basisCents ? { receivedCents: receipt.amountCents, basisCents: d.basisCents } : undefined;
  return { landsIn, receipt, steps, paused, goalsCents };
}

/** A transfer out of the receiving account for this amount (±$1), soon after the payment landed. */
function seenInBank(p: Profile, r: PaydayReceipt, from: string, to: string, cents: number, used: Set<string>): Transaction | undefined {
  const until = addDays(r.date, STEP_DAYS);
  const near = (t: Transaction) => t.postedDate >= r.date && t.postedDate <= until && !used.has(t.id);
  return p.transactions.find(
    (t) =>
      t.accountId === from &&
      near(t) &&
      Math.abs(-t.amountCents - cents) <= 100 &&
      (t.isInternalTransfer || p.transactions.some((u) => u.accountId === to && near(u) && Math.abs(u.amountCents - cents) <= 100)),
  );
}

/** A move the forecast should still assume: from a received payment's checklist, not yet reflected in balances. */
export interface PendingMove {
  key: string;
  kind: PaydayLegKind;
  amountCents: number;
  fromAccountId: string;
  toAccountId: string;
}

/**
 * Every decision that applies: the user's, plus, for untaxed payments that landed before
 * a split was accepted, an implicit one with just the tax set-aside. The forecast always
 * assumes tax is set aside the day money lands; this keeps that true after it lands.
 */
export function effectiveDecisions(p: Profile): PaydayDecision[] {
  const own = p.paydays ?? [];
  const taxTo = p.tax?.reserveAccountId;
  if (!p.tax || !taxTo) return own;
  const pct = p.tax.setAsidePct;
  const implicit = recentlyLanded(p)
    .filter((i) => !own.some((d) => d.key === i.key))
    .map((i): PaydayDecision => {
      const amount = i.receipt!.amountCents;
      return { key: i.key, basisCents: amount, legs: [{ kind: "tax", amountCents: Math.round((amount * pct) / 100 / 1000) * 1000, toAccountId: taxTo }], adjusted: false, acceptedAt: "", done: {} };
    });
  return [...own, ...implicit];
}

/**
 * Moves still to come for payments that already landed. "todo" and "waiting" count (the
 * balances don't show them yet); "done" (balances moved by hand) and "seen" (in the bank)
 * don't. A paused checklist still assumes the accepted split until it's re-accepted.
 */
export function pendingMoves(p: Profile): PendingMove[] {
  const keys = receivedKeys(p);
  return effectiveDecisions(p)
    .filter((d) => keys.has(d.key))
    .flatMap((d) =>
      checklist(p, d)
        .steps.filter((s) => s.status === "todo" || s.status === "waiting")
        .map((s) => ({ key: d.key, kind: s.kind, amountCents: s.amountCents, fromAccountId: s.fromAccountId, toAccountId: s.toAccountId })),
    );
}

/** Accepted splits for payments that haven't landed yet: these replace the computed split. */
export function acceptedUpcoming(p: Profile): Map<string, PaydayDecision> {
  const keys = receivedKeys(p);
  return new Map((p.paydays ?? []).filter((d) => !keys.has(d.key)).map((d) => [d.key, d]));
}

/** How firmly to remind: new (just landed), late (3+ days), stale (7+ days: offer "made them" or "skip them"). */
export const NUDGE_LATE_DAYS = 3;
export const NUDGE_STALE_DAYS = 7;
export type NudgeLevel = "new" | "late" | "stale";

/** Days since a received payment landed with steps still to do (for the reminder). */
export function overdueSteps(p: Profile): { key: string; label: string; receipt: PaydayReceipt; todo: number; days: number; level: NudgeLevel }[] {
  const items = new Map(incoming(p).items.map((i) => [i.key, i]));
  return effectiveDecisions(p)
    .map((d) => ({ d, item: items.get(d.key) }))
    .filter((x) => x.item?.status === "received" && x.item.receipt)
    .map(({ d, item }) => {
      const days = daysBetween(item!.receipt!.date, p.today);
      const level: NudgeLevel = days >= NUDGE_STALE_DAYS ? "stale" : days >= NUDGE_LATE_DAYS ? "late" : "new";
      return { key: d.key, label: item!.streamName, receipt: item!.receipt!, todo: checklist(p, d).steps.filter((s) => s.status === "todo").length, days, level };
    })
    .filter((x) => x.todo > 0);
}

// ---------------------------------------------------------------------------
// The Checklist tab: accepted splits, grouped by what's left to do.

export interface ChecklistEntry {
  d: PaydayDecision;
  item?: IncomingItem;
  list: Checklist;
}

/** How long a finished payment stays under "Done". */
export const DONE_DAYS = 30;

/**
 * The user's accepted splits (never the implicit tax-only ones), in three groups:
 * ready: the money landed and something is left (a move to make, or a paused split);
 * waiting: accepted, the money hasn't landed;
 * done: landed and every move made, seen in the bank or skipped, in the last 30 days.
 */
export function checklistGroups(p: Profile): { ready: ChecklistEntry[]; waiting: ChecklistEntry[]; done: ChecklistEntry[] } {
  const items = new Map(incoming(p).items.map((i) => [i.key, i]));
  const received = receivedKeys(p);
  const ready: ChecklistEntry[] = [];
  const waiting: ChecklistEntry[] = [];
  const done: ChecklistEntry[] = [];
  for (const d of p.paydays ?? []) {
    const item = items.get(d.key);
    const list = checklist(p, d);
    if (!received.has(d.key)) {
      waiting.push({ d, item, list });
      continue;
    }
    const open = Boolean(list.paused) || list.steps.some((s) => s.status === "todo" || s.status === "waiting");
    if (open) ready.push({ d, item, list });
    else if (list.receipt && list.receipt.date >= addDays(p.today, -DONE_DAYS)) done.push({ d, item, list });
  }
  const landed = (e: ChecklistEntry) => e.list.receipt?.date ?? "";
  const expected = (e: ChecklistEntry) => e.item?.expectedDate ?? "";
  ready.sort((a, b) => (landed(a) < landed(b) ? -1 : 1));
  waiting.sort((a, b) => (expected(a) < expected(b) ? -1 : 1));
  done.sort((a, b) => (landed(a) > landed(b) ? -1 : 1));
  return { ready, waiting, done };
}
