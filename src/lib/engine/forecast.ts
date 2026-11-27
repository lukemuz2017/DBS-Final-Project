// Runway's forecast engine. Pure, deterministic, no I/O: same profile in, same
// forecast out. The UI and (later) the AI assistant only explain its numbers.
//
// Method, in plain words:
// - We project the CHECKING (operating) balance day by day for 12 weeks.
//   Savings ("reserve") is shown separately: a dip in checking that savings can
//   cover is fixable by moving money; a dip savings can't cover is a real shortfall.
// - Three cases, built from each item's own uncertainty:
//     low  = Likely income late (latest date) and at the low end;
//            bills at the high end; day-to-day spending above average.
//     base = everything on its expected date at its expected amount
//            (Certain income is always exact: its amount on its date).
//     high = Likely income early and at the high end;
//            bills and spending at the low end.
// - Spending uncertainty grows with the square root of time, so the range widens
//   the further out you look.
// - With tax tracking on, the forecast assumes you follow the Payday Plan's first
//   step: a share of every untaxed payment moves to tax savings the day it lands.
//   The rest of the plan (buffer, retirement, goals) comes in through `extra`
//   (see forecastWithPlan in plan.ts). Those events carry fromPlan, so the UI can
//   say which numbers assume the plan is followed.

import { addDays, ceilHundred, daysBetween, fmtDate, fmtRange, toDate, toISO, usd } from "../format";
import type { Confidence, Profile } from "../types";
import { cardsOwed } from "./cards";
import { acceptedUpcoming, incoming, operatingAccount, paymentKey, pendingMoves, receivedKeys } from "./actuals";
import { rulesOf } from "./rules";
import { estimatedTaxPeriod } from "./taxPeriods";

export const HORIZON_WEEKS = 12;
const HORIZON_DAYS = HORIZON_WEEKS * 7;

export type Case = "low" | "base" | "high";
export type Status = "ok" | "tight" | "short" | "shortfall";

export interface CashEvent {
  id: string;
  kind: "income" | "bill" | "transfer" | "planned" | "tax";
  label: string;
  sourceName?: string;
  /** What produced this event, so the UI can open the right editor: an income stream, bill or plan id, or "tax" for the computed estimate. */
  sourceId: string;
  date: Record<Case, string>;
  amount: Record<Case, number>;
  included: Record<Case, boolean>;
  confidence?: Confidence;
  toReserve?: boolean;
  /** Tax payments only, checking view: the part paid from the earmarked tax savings account. */
  earmarkedCents?: number;
  essential?: boolean;
  /** A Payday Plan move (tax set-aside, buffer, retirement, goals): assumed, not scheduled. */
  fromPlan?: boolean;
  /** Plan moves: the account the money goes to. */
  toAccountId?: string;
  /** Income events (and moves that belong to one): the expected payment's key, `${streamId}@${expectedDate}`. */
  paymentKey?: string;
}

export interface WeekResult {
  index: number; // 1..12
  start: string;
  end: string;
  low: number;
  base: number;
  high: number;
  lowMinDate: string;
  status: Status;
  /** Projected checking balance on the last day of the week (expected case). */
  endBase: number;
}

export interface Reasons {
  outflows: { label: string; date: string; amount: number }[];
  waitingFor: { label: string; earliest: string; latest: string; amount: number } | null;
  sentence: string;
}

export interface Fix {
  kind: "move" | "shortfall";
  amount: number;
  from?: string;
  /** For a move: each savings account to draw from, and how much (largest first). */
  legs?: { accountId: string; account: string; amount: number; balance: number }[];
  /** For a move: the checking account to move it into. */
  to?: string;
  by?: string;
  sentence: string;
  rule: string;
}

export interface WindowResult {
  index: number; // 1..6
  weeks: [WeekResult, WeekResult];
  start: string;
  end: string;
  low: number;
  base: number;
  high: number;
  lowMinDate: string;
  status: Status;
  reasons?: Reasons;
  fix?: Fix;
  /** Set when this window is the same dip as an earlier flagged window. */
  continuesFrom?: number;
}

/**
 * Which balance the 12 weeks track:
 * - "checking": the operating account(s) bills come out of (default). A dip that
 *   savings can cover is "short" (move money); one it can't is "shortfall".
 * - "cash": checking plus savings ("buffer" accounts) together. Transfers between
 *   them cancel out. Investments and retirement accounts are never included.
 */
export type Scope = "checking" | "cash";

export interface Forecast {
  today: string;
  scope: Scope;
  /** Balance the forecast starts from: checking, or checking + savings. */
  startBalance: number;
  zFor: number;
  operatingToday: number;
  reserveToday: number;
  /** Balance of the tax savings account: earmarked for taxes, so it's not runway. */
  taxEarmarkToday: number;
  /** Owed today on cards paid in full (net of payments already out of checking): spent, so not runway. */
  cardsOwedToday: number;
  /** Cash today: checking and savings, minus tax savings (owed to the IRS) and what's owed on cards paid in full. */
  cashToday: number;
  reserveAccounts: { id: string; name: string; balance: number }[];
  events: CashEvent[];
  weeks: WeekResult[];
  windows: WindowResult[];
  lowest: { base: number; baseDate: string; low: number; lowDate: string };
  runway: { weeks: number; weeklyBurn: number; liquid: number; target: number };
  /** setAside is in tax savings today; plannedSetAside is what the Payday Plan adds before the due date. */
  tax?: { amount: number; dueDate: string; setAside: number; plannedSetAside: number; covered: boolean; basis?: TaxBasis };
  cushion: number;
  /** True when some numbers assume the Payday Plan is followed. */
  followsPlan: boolean;
}

const Z = { 80: 1.2816, 90: 1.6449 } as const;

// ---------------------------------------------------------------------------
// 1. Expand the profile into dated cash events inside the horizon.

function expandBillDates(
  bill: Profile["recurringBills"][number],
  from: string,
  to: string,
): string[] {
  const dates: string[] = [];
  if (bill.cadence === "weekly" || bill.cadence === "biweekly") {
    const step = bill.cadence === "weekly" ? 7 : 14;
    let d = bill.firstDate!;
    while (d < from) d = addDays(d, step);
    for (; d <= to; d = addDays(d, step)) dates.push(d);
    return dates;
  }
  const monthStep = bill.cadence === "bimonthly" ? 2 : 1;
  const start = toDate(bill.firstDate ?? from);
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth();
  for (let i = 0; i < 6; i++) {
    const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const day = Math.min(bill.dayOfMonth ?? start.getUTCDate(), lastDay);
    const d = toISO(new Date(Date.UTC(y, m, day)));
    if (d >= from && d <= to) dates.push(d);
    m += monthStep;
    if (m > 11) { y += Math.floor(m / 12); m %= 12; }
  }
  return dates;
}

/** Next occurrence of a monthly due day after today (a card with no due day: in 3 weeks). */
export function nextDueDate(today: string, day?: number): string {
  if (!day) return addDays(today, 21);
  const t = toDate(today);
  for (let m = 0; m < 2; m++) {
    const lastDay = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + m + 1, 0)).getUTCDate();
    const d = toISO(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + m, Math.min(day, lastDay))));
    if (d > today) return d;
  }
  return addDays(today, 30);
}

/** How the estimated tax was figured: untaxed income this period × the set-aside %. */
export interface TaxBasis {
  /** Received so far this period: what you entered plus expected payments that already landed. */
  receivedCents: number;
  /** Still expected before the period ends (expected case). */
  expectedCents: number;
  pct: number;
  periodStart: string;
  periodEnd: string;
}

function buildEvents(p: Profile, from: string, to: string): { events: CashEvent[]; taxAmount?: number; taxBasis?: TaxBasis } {
  const events: CashEvent[] = [];
  const inRange = (d: string) => d >= from && d <= to;

  // Payments that already landed are in today's balance: forecasting them again would
  // count the same money twice.
  const received = receivedKeys(p);
  for (const s of p.incomeStreams) {
    s.payments.forEach((pay, i) => {
      const key = paymentKey(s.id, pay.expectedDate);
      if (received.has(key)) return;
      const conf = pay.confidence ?? s.confidence;
      // Certain means the exact amount on the exact date, in every case: only Likely
      // income is hedged by its range.
      const exact = conf === "certain";
      // Certain but not in yet, and still expected (Received vs projected says "waiting"
      // until its latest date): it's counted, exact, arriving tomorrow.
      const due = exact && pay.expectedDate <= p.today && p.today <= (pay.latestDate ?? pay.expectedDate) ? addDays(p.today, 1) : pay.expectedDate;
      const latest = exact ? due : pay.latestDate ?? pay.expectedDate;
      const earliest = exact ? due : pay.earliestDate ?? pay.expectedDate;
      const spread = exact ? 0 : s.amountSpreadCents;
      const ev: CashEvent = {
        id: `${s.id}-${i}`,
        paymentKey: key,
        sourceId: s.id,
        kind: "income",
        label: pay.label ?? s.name,
        sourceName: s.name,
        confidence: conf,
        date: { low: latest, base: exact ? due : pay.expectedDate, high: earliest },
        amount: {
          low: Math.max(0, pay.amountCents - spread),
          base: pay.amountCents,
          high: pay.amountCents + spread,
        },
        included: {
          low: inRange(latest),
          base: inRange(exact ? due : pay.expectedDate),
          high: inRange(earliest),
        },
      };
      if (ev.included.low || ev.included.base || ev.included.high) events.push(ev);
    });
  }

  // Cards: purchases are part of everyday spending, and a card payment from checking is a
  // transfer, not spending. So what you owe today (past purchases) becomes one payment on
  // the due date, for cards paid in full. Old-style "card payment" bills would count the
  // same money twice, so they're skipped whenever a credit card account is set up.
  // A payment that already left checking is in checking's balance: it's taken off what's
  // owed (cardsOwed), so it isn't paid a second time.
  const cards = p.accounts.filter((a) => a.type === "credit_card");
  for (const { account: c, owedCents } of cardsOwed(p)) {
    if (owedCents <= 0) continue;
    const due = nextDueDate(p.today, c.paymentDueDay);
    if (!inRange(due)) continue;
    events.push({
      id: `card-${c.id}`,
      sourceId: c.id,
      kind: "planned",
      label: `${c.institution} ${c.name} payment (balance owed)`,
      date: { low: due, base: due, high: due },
      amount: { low: -owedCents, base: -owedCents, high: -owedCents },
      included: { low: true, base: true, high: true },
      essential: true,
    });
  }

  for (const b of p.recurringBills) {
    if (b.category === "card_payment" && cards.length > 0) continue;
    for (const d of expandBillDates(b, from, to)) {
      const isTransfer = Boolean(b.toAccountId);
      events.push({
        id: `${b.id}-${d}`,
        sourceId: b.id,
        kind: isTransfer ? "transfer" : "bill",
        label: b.name,
        date: { low: d, base: d, high: d },
        amount: {
          low: b.amountCents - b.amountSpreadCents,
          base: b.amountCents,
          high: Math.min(0, b.amountCents + b.amountSpreadCents),
        },
        included: { low: true, base: true, high: true },
        toReserve: isTransfer,
        toAccountId: b.toAccountId,
        essential: b.essential,
      });
    }
  }

  for (const e of p.plannedEvents) {
    if (!inRange(e.dueDate)) continue;
    events.push({
      id: e.id,
      sourceId: e.id,
      kind: e.kind === "tax_payment" ? "tax" : "planned",
      label: e.name,
      date: { low: e.dueDate, base: e.dueDate, high: e.dueDate },
      amount: { low: e.amountCents, base: e.amountCents, high: e.amountCents },
      included: { low: true, base: true, high: true },
    });
  }

  // Estimated tax: set-aside % of untaxed income in the period (received so far
  // plus what the base case expects before the period ends). A planned
  // tax_payment on the due date overrides this.
  let taxAmount: number | undefined;
  let taxBasis: TaxBasis | undefined;
  if (p.tax && inRange(p.tax.dueDate) && !p.plannedEvents.some((e) => e.kind === "tax_payment" && e.dueDate === p.tax!.dueDate)) {
    const untaxedStreams = new Set(p.incomeStreams.filter((s) => !s.taxWithheld).map((s) => s.id));
    const expected = events
      .filter((e) => e.kind === "income" && e.included.base && e.date.base <= p.tax!.periodEnd && untaxedStreams.has(e.sourceId))
      .reduce((sum, e) => sum + e.amount.base, 0);
    // Expected payments that already landed this period left the events above, but they're
    // still income for this period's tax.
    const periodStart = estimatedTaxPeriod(p.tax.periodEnd).periodStart;
    const landed = incoming(p)
      .items.filter((i) => i.status === "received" && !i.taxWithheld && i.receipt!.date >= periodStart && i.receipt!.date <= p.tax!.periodEnd)
      .reduce((sum, i) => sum + i.receipt!.amountCents, 0);
    taxAmount = -ceilHundred(((p.tax.receivedThisPeriodCents + landed + expected) * p.tax.setAsidePct) / 100);
    taxBasis = { receivedCents: p.tax.receivedThisPeriodCents + landed, expectedCents: expected, pct: p.tax.setAsidePct, periodStart, periodEnd: p.tax.periodEnd };
    events.push({
      id: "est-tax",
      sourceId: "tax",
      kind: "tax",
      label: "Estimated tax payment",
      date: { low: p.tax.dueDate, base: p.tax.dueDate, high: p.tax.dueDate },
      amount: { low: taxAmount, base: taxAmount, high: taxAmount },
      included: { low: true, base: true, high: true },
      essential: false,
    });
  }

  // Payday Plan, step one: set aside tax from every untaxed payment, the day it lands.
  if (p.tax?.reserveAccountId) {
    const pct = p.tax.setAsidePct;
    const untaxed = new Set(p.incomeStreams.filter((s) => !s.taxWithheld).map((s) => s.id));
    const acct = p.accounts.find((a) => a.id === p.tax!.reserveAccountId);
    const accepted = acceptedUpcoming(p);
    for (const inc of events.filter((e) => e.kind === "income" && untaxed.has(e.sourceId))) {
      // An accepted split sets the tax share itself (the user may have adjusted it).
      const fixed = inc.paymentKey ? accepted.get(inc.paymentKey)?.legs.find((l) => l.kind === "tax") : undefined;
      const acceptedHere = inc.paymentKey !== undefined && accepted.has(inc.paymentKey);
      const computed = (c: Case) => -Math.round((inc.amount[c] * pct) / 100 / 1000) * 1000;
      // Accepted: the expected case uses the accepted amount; low and high keep their usual
      // shape, shifted by the user's adjustment (none if accepted as suggested).
      const offset = acceptedHere ? -(fixed?.amountCents ?? 0) - computed("base") : 0;
      const share = (c: Case) => Math.min(0, computed(c) + offset);
      events.push({
        id: `setaside-${inc.id}`,
        sourceId: "tax",
        kind: "transfer",
        label: `Tax set-aside → ${acct ? `${acct.institution} ${acct.name}` : "tax savings"}`,
        date: { ...inc.date },
        amount: { low: share("low"), base: share("base"), high: share("high") },
        included: { low: inc.included.low && inRange(inc.date.low), base: inc.included.base && inRange(inc.date.base), high: inc.included.high && inRange(inc.date.high) },
        toReserve: true,
        toAccountId: p.tax.reserveAccountId,
        fromPlan: true,
        paymentKey: inc.paymentKey,
      });
    }
  }

  // Payments that already landed, with transfers still to make: assume they happen
  // tomorrow (the dashboard assumes the Payday Plan is followed). Tax here; the other
  // moves are Payday Plan events (plan.ts).
  for (const m of pendingMoves(p).filter((x) => x.kind === "tax")) {
    const ev = pendingMoveEvent(p, m, from);
    if (ev) events.push(ev);
  }

  return { events, taxAmount, taxBasis };
}

/**
 * A move still to make for a payment that already landed, as a forecast event on `date`
 * (tomorrow). The forecast tracks checking, so a move only shows up when checking is one
 * side of it: out of checking (to savings, tax savings or retirement), or into checking
 * (keep/spend money that landed in savings). Moves between two other accounts don't
 * change checking and are left out.
 */
export function pendingMoveEvent(p: Profile, m: { key: string; kind: string; amountCents: number; fromAccountId: string; toAccountId: string }, date: string): CashEvent | null {
  const op = operatingAccount(p)?.id;
  const name = (id: string) => {
    const a = p.accounts.find((x) => x.id === id);
    return a ? `${a.institution} ${a.name}` : "savings";
  };
  const base = {
    id: `pending-${m.kind}-${m.key}`,
    sourceId: m.kind === "tax" ? "tax" : "payday",
    kind: "transfer" as const,
    date: { low: date, base: date, high: date },
    included: { low: true, base: true, high: true },
    fromPlan: true,
    paymentKey: m.key,
  };
  if (m.fromAccountId === op) {
    const to = p.accounts.find((a) => a.id === m.toAccountId);
    const amount = -m.amountCents;
    return { ...base, label: `Payday Plan move → ${name(m.toAccountId)}`, amount: { low: amount, base: amount, high: amount }, toReserve: to?.tier === "reserve", toAccountId: m.toAccountId };
  }
  if (m.toAccountId === op) {
    // Into checking from savings: the savings side is the counterpart.
    const amount = m.amountCents;
    return { ...base, label: `Payday Plan move from ${name(m.fromAccountId)}`, amount: { low: amount, base: amount, high: amount }, toReserve: true, toAccountId: m.fromAccountId };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 2. Simulate daily balances for each case.

function simulate(p: Profile, events: CashEvent[], c: Case, start: number, z: number) {
  const days = HORIZON_DAYS;
  const delta = new Array<number>(days + 1).fill(0);
  const reserveDelta = new Array<number>(days + 1).fill(0);
  for (const e of events) {
    if (!e.included[c]) continue;
    const i = daysBetween(p.today, e.date[c]);
    if (i < 1 || i > days) continue;
    delta[i] += e.amount[c] + (e.earmarkedCents ?? 0);
    // Savings that could cover a dip later; tax set-asides are owed, so they don't count.
    if (e.toReserve && e.toAccountId !== p.tax?.reserveAccountId) reserveDelta[i] -= e.amount[c];
  }
  const daily = p.spending.weeklyMeanCents / 7;
  const bal: number[] = [start];
  const reserveAdd: number[] = [0];
  let running = start;
  let reserveRunning = 0;
  for (let i = 1; i <= days; i++) {
    running += delta[i];
    reserveRunning += reserveDelta[i];
    const spentSoFar = daily * i;
    const wobble = z * p.spending.weeklySdCents * Math.sqrt(i / 7);
    const spend = c === "low" ? spentSoFar + wobble : c === "high" ? Math.max(0, spentSoFar - wobble) : spentSoFar;
    bal.push(Math.round(running - spend));
    reserveAdd.push(reserveRunning);
  }
  return { bal, reserveAdd };
}

// ---------------------------------------------------------------------------
// 3. Explain a dip: what lands before it, and what it is waiting for.

function explain(events: CashEvent[], minDate: string): Reasons {
  const impact = (e: CashEvent) => e.amount.low + (e.earmarkedCents ?? 0);
  const outflows = events
    .filter((e) => e.included.low && e.kind !== "income" && e.kind !== "transfer")
    .filter((e) => e.date.low <= minDate && daysBetween(e.date.low, minDate) <= 20 && impact(e) <= -40_000)
    .sort((a, b) => impact(a) - impact(b))
    .slice(0, 3)
    .map((e) => ({ label: e.earmarkedCents ? `${e.label} (beyond tax savings)` : e.label, date: e.date.low, amount: impact(e) }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  const next = events
    .filter((e) => e.kind === "income" && e.included.high && e.date.high <= addDays(minDate, 21) && e.date.low >= minDate)
    .sort((a, b) => b.amount.base - a.amount.base)[0];

  const waitingFor = next
    ? { label: next.sourceName ?? next.label, earliest: next.date.high, latest: next.date.low, amount: next.amount.base }
    : null;

  const names = outflows.map((o) => `${o.label} (${usd(-o.amount)}, ${fmtDate(o.date)})`);
  const list = names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  let sentence: string;
  if (list && waitingFor) {
    const when = waitingFor.earliest === waitingFor.latest ? fmtDate(waitingFor.latest) : fmtRange(waitingFor.earliest, waitingFor.latest).replace(" – ", "–");
    sentence = `${list} ${outflows.length > 1 ? "land" : "lands"} before ${waitingFor.label} (${usd(waitingFor.amount)}) arrives, likely ${when}.`;
  } else if (list) {
    sentence = `${list} ${outflows.length > 1 ? "come" : "comes"} out before your next income.`;
  } else {
    sentence = "Day-to-day spending outpaces income here in the low case.";
  }
  return { outflows, waitingFor, sentence };
}

// ---------------------------------------------------------------------------
// 4. Put it together.

/** Savings that can cover a dip, in the order to draw on them: emergency fund first, goal savings last, tax savings never. */
export function coverOrder(p: Profile) {
  const rank = (a: Profile["accounts"][number]) => (a.purpose === "emergency" ? 0 : a.purpose === "goals" ? 2 : 1);
  return p.accounts
    .filter((a) => a.tier === "reserve" && a.id !== p.tax?.reserveAccountId)
    .sort((a, b) => rank(a) - rank(b) || b.balanceCents - a.balanceCents);
}

export function forecast(p: Profile, opts: { scope?: Scope; extra?: CashEvent[] } = {}): Forecast {
  const scope: Scope = opts.scope ?? "checking";
  const z = Z[p.rangeConfidence];
  const from = addDays(p.today, 1);
  const to = addDays(p.today, HORIZON_DAYS);
  const built = buildEvents(p, from, to);
  const taxAmount = built.taxAmount;
  // Copies, so the tax earmark below never writes into the caller's extra events.
  const events = [...built.events, ...(opts.extra ?? []).map((e) => ({ ...e }))];

  const operatingToday = p.accounts.filter((a) => a.tier === "operating").reduce((s, a) => s + a.balanceCents, 0);
  const reserveAccounts = p.accounts.filter((a) => a.tier === "reserve").map((a) => ({ id: a.id, name: `${a.institution} ${a.name}`, balance: a.balanceCents }));
  const reserveToday = reserveAccounts.reduce((s, a) => s + a.balance, 0);
  const op = p.accounts.find((a) => a.tier === "operating");
  const operatingName = op ? `${op.institution} ${op.name}` : "checking";

  // Tax savings is earmarked: estimated tax is paid from it first (in both views),
  // and it is never offered to cover other bills or counted as spendable cash.
  const taxAccountId = p.tax?.reserveAccountId;
  // Tax savings grows with each set-aside, so a bill can use what lands before it.
  const setAsides = events.filter((e) => e.toAccountId === taxAccountId && e.toReserve && e.included.base);
  const setAsideBefore = (date: string) => setAsides.filter((e) => e.date.base < date).reduce((s, e) => s - e.amount.base, 0);
  if (taxAccountId) {
    let used = 0;
    for (const e of events.filter((x) => x.kind === "tax").sort((a, b) => (a.date.base < b.date.base ? -1 : 1))) {
      const available = (p.accounts.find((a) => a.id === taxAccountId)?.balanceCents ?? 0) + setAsideBefore(e.date.base) - used;
      const fromSavings = Math.max(0, Math.min(available, -e.amount.base));
      if (fromSavings > 0) e.earmarkedCents = fromSavings;
      used += fromSavings;
    }
  }
  const order = coverOrder(p).map((a) => a.id);
  const coverAccounts = reserveAccounts.filter((a) => a.id !== taxAccountId).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const coverToday = coverAccounts.reduce((s, a) => s + a.balance, 0);

  // In the "cash" scope savings are part of the balance, so transfers into savings move
  // money between two counted accounts and are left out of the simulation.
  // "Checking + savings" never counts tax savings: that money is owed. So set-asides
  // leave spendable cash, and tax bills are paid from tax savings first in both views.
  const startBalance = scope === "cash" ? operatingToday + coverToday : operatingToday;
  const simEvents = scope === "cash" ? events.filter((e) => !(e.toReserve && e.toAccountId !== taxAccountId)) : events;
  // Savings still outside the tracked balance, available to cover a dip (not tax savings).
  const outsideReserve = scope === "cash" ? 0 : coverToday;
  const sims = {
    low: simulate(p, simEvents, "low", startBalance, z),
    base: simulate(p, simEvents, "base", startBalance, z),
    high: simulate(p, simEvents, "high", startBalance, z),
  };

  // Weekly burn: essential bills + everyday spending, averaged over the horizon.
  const essentialBills = events
    .filter((e) => e.kind === "bill" && e.essential)
    .reduce((s, e) => s - e.amount.base, 0);
  const weeklyBurn = Math.round(essentialBills / HORIZON_WEEKS + p.spending.weeklyMeanCents);
  // Cushion: the weeks of essentials the user wants to keep in checking (money rules), at least $500.
  const cushion = Math.max(50_000, Math.round((weeklyBurn * rulesOf(p).cushionWeeks) / 100) * 100);

  const weeks: WeekResult[] = [];
  for (let w = 1; w <= HORIZON_WEEKS; w++) {
    const first = (w - 1) * 7 + 1;
    const last = w * 7;
    let lowMin = Infinity, lowIdx = first, baseMin = Infinity, highMin = Infinity;
    for (let i = first; i <= last; i++) {
      if (sims.low.bal[i] < lowMin) { lowMin = sims.low.bal[i]; lowIdx = i; }
      baseMin = Math.min(baseMin, sims.base.bal[i]);
      highMin = Math.min(highMin, sims.high.bal[i]);
    }
    const reserveThen = outsideReserve + (scope === "cash" ? 0 : sims.low.reserveAdd[lowIdx]);
    const status: Status =
      lowMin < 0 ? (lowMin + reserveThen < 0 ? "shortfall" : "short") : lowMin < cushion ? "tight" : "ok";
    weeks.push({
      index: w,
      start: addDays(p.today, first),
      end: addDays(p.today, last),
      low: lowMin,
      base: baseMin,
      high: highMin,
      lowMinDate: addDays(p.today, lowIdx),
      status,
      endBase: sims.base.bal[last],
    });
  }

  const rank: Record<Status, number> = { ok: 0, tight: 1, short: 2, shortfall: 3 };
  const windows: WindowResult[] = [];
  for (let i = 0; i < HORIZON_WEEKS / 2; i++) {
    const a = weeks[2 * i];
    const b = weeks[2 * i + 1];
    const lowWeek = a.low <= b.low ? a : b;
    const status = rank[a.status] >= rank[b.status] ? a.status : b.status;
    const win: WindowResult = {
      index: i + 1,
      weeks: [a, b],
      start: a.start,
      end: b.end,
      low: Math.min(a.low, b.low),
      base: Math.min(a.base, b.base),
      high: Math.min(a.high, b.high),
      lowMinDate: lowWeek.lowMinDate,
      status,
    };
    windows.push(win);
  }

  // A dip that spans several windows is one problem: explain it once, on the
  // first window, using the deepest point of the whole run.
  for (let i = 0; i < windows.length; i++) {
    const first = windows[i];
    if (first.status === "ok") continue;
    let j = i;
    while (j + 1 < windows.length && windows[j + 1].status !== "ok" && windows[j + 1].status !== "tight" && first.status !== "tight") j++;
    const run = windows.slice(i, j + 1);
    const worst = run.reduce((a, b) => (b.low < a.low ? b : a));
    const status = run.reduce<Status>((s, w) => (rank[w.status] > rank[s] ? w.status : s), "ok");
    const win = first;
    win.reasons = explain(events, worst.lowMinDate);
    for (const later of run.slice(1)) later.continuesFrom = first.index;
    // The fix has to be in place before the run's first dip below zero.
    const firstDip = run.find((w) => w.low < 0) ?? worst;
    {
      if (status === "short" && coverAccounts.length > 0) {
        const amount = Math.min(ceilHundred(-worst.low + 20_000), coverToday);
        const by = addDays(firstDip.lowMinDate, -3) > p.today ? addDays(firstDip.lowMinDate, -3) : addDays(p.today, 1);
        // Draw from the emergency fund first, then other savings, goal savings last.
        const parts: string[] = [];
        const legs: NonNullable<Fix["legs"]> = [];
        let left = amount;
        for (const r of coverAccounts) {
          if (left <= 0) break;
          const take = Math.min(left, Math.floor(r.balance / 10_000) * 10_000);
          if (take > 0) { parts.push(`${usd(take)} from ${r.name}`); legs.push({ accountId: r.id, account: r.name, amount: take, balance: r.balance }); left -= take; }
        }
        const from = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
        win.fix = {
          kind: "move",
          amount,
          from,
          legs,
          to: operatingName,
          by,
          sentence: `Move ${from} to checking by ${fmtDate(by)}.`,
          rule: "Rule of thumb: checking should cover the low case; savings is the buffer, not the bill-payer.",
        };
      } else if (status === "shortfall") {
        const shortBy = ceilHundred(-(worst.low + outsideReserve));
        win.fix = {
          kind: "shortfall",
          amount: shortBy,
          sentence: `${scope === "cash" ? "Counting checking and savings together" : "Even with all savings moved to checking"}, you'd be about ${usd(shortBy)} short around ${fmtDate(worst.lowMinDate)} in the low case. Push a planned expense, chase an invoice, or line up extra income before then.`,
          rule: "Rule of thumb: fix a real shortfall weeks ahead, while you still have options.",
        };
      } else if (status === "tight") {
        win.fix = {
          kind: "move",
          amount: 0,
          sentence: `Nothing to move yet. Checking stays positive, but with less than a week of spending to spare around ${fmtDate(win.lowMinDate)}.`,
          rule: "Rule of thumb: keep about one week of spending in checking as a cushion.",
        };
      }
    }
    i = j;
  }

  let lowest = { base: Infinity, baseDate: p.today, low: Infinity, lowDate: p.today };
  for (let i = 1; i <= HORIZON_DAYS; i++) {
    if (sims.base.bal[i] < lowest.base) lowest = { ...lowest, base: sims.base.bal[i], baseDate: addDays(p.today, i) };
    if (sims.low.bal[i] < lowest.low) lowest = { ...lowest, low: sims.low.bal[i], lowDate: addDays(p.today, i) };
  }

  // Runway counts checking and savings, but never tax savings or what's owed on cards
  // paid in full: that money is already spent.
  const taxEarmarkToday = reserveToday - coverToday;
  const cardsOwedToday = cardsOwed(p).reduce((s, c) => s + c.owedCents, 0);
  const liquid = Math.max(0, operatingToday + coverToday - cardsOwedToday);
  let tax: Forecast["tax"];
  if (p.tax && taxAmount !== undefined) {
    const setAside = p.accounts.find((a) => a.id === p.tax!.reserveAccountId)?.balanceCents ?? 0;
    const planned = setAsideBefore(p.tax.dueDate);
    tax = { amount: -taxAmount, dueDate: p.tax.dueDate, setAside, plannedSetAside: planned, covered: setAside + planned >= -taxAmount, basis: built.taxBasis };
  }

  return {
    today: p.today,
    scope,
    startBalance,
    zFor: z,
    operatingToday,
    reserveToday,
    taxEarmarkToday,
    cardsOwedToday,
    cashToday: operatingToday + coverToday - cardsOwedToday,
    reserveAccounts,
    events,
    weeks,
    windows,
    lowest,
    runway: { weeks: weeklyBurn > 0 ? liquid / weeklyBurn : Infinity, weeklyBurn, liquid, target: p.runwayTargetWeeks },
    tax,
    cushion,
    followsPlan: events.some((e) => e.fromPlan),
  };
}

/** Base-case events in the next `days` days, soonest first (for the "Coming up" list). */
export function upcoming(f: Forecast, days: number) {
  const until = addDays(f.today, days);
  return f.events
    .filter((e) => e.included.base && e.date.base > f.today && e.date.base <= until)
    .sort((a, b) => (a.date.base < b.date.base ? -1 : a.date.base > b.date.base ? 1 : b.amount.base - a.amount.base));
}
