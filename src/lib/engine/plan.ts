// Planning helpers built on the forecast engine. Pure and deterministic, like
// forecast.ts: same profile in, same answer out. The UI only explains these numbers.
//
// - safePay: how much a freelancer can pay themselves each week or two weeks.
// - windfallSplits: what to do with each upcoming client payment (tax first).
// - retirementPlan: SEP / Solo 401(k) room for the self-employed; 401(k) match for employees.
// - refundPlan: how far a student's loan refund stretches, and how much less to borrow.
//
// 2026 limits (IRS, announced Nov 2025): IRA $7,500; 401(k) employee deferral $24,500;
// SEP and Solo 401(k) total $72,000. Federal grad Direct Unsubsidized 2026-27: 8.07%.

import { addDays, ceilHundred, daysBetween, fmtDate, usd } from "../format";
import type { Goal, PaydayDecision, PaydayLegKind, PaydayReceipt, Profile, RecurringBill } from "../types";
import { acceptedUpcoming, checklist, decisionFor, incoming, operatingAccount, pendingMoves, recentlyLanded } from "./actuals";
import { coverOrder, forecast, HORIZON_WEEKS, pendingMoveEvent, type CashEvent, type Forecast } from "./forecast";
import { goalNeedCents, goalPace, linkedSaved } from "./goals";
import { pauseToBalanced, resolveRules, type ResolvedRules } from "./rules";

export const LIMITS_2026 = {
  ira: 750_000,
  employee401k: 2_450_000,
  sepOrSoloTotal: 7_200_000,
} as const;

const roundDown = (cents: number, step = 500) => Math.max(0, Math.floor(cents / step) * step);
const round10 = (cents: number) => Math.round(cents / 1000) * 1000;

/** Average monthly cost of a bill, whatever its schedule (negative). */
export function billPerMonth(b: RecurringBill) {
  const n = { monthly: 1, bimonthly: 0.5, weekly: 52 / 12, biweekly: 26 / 12 }[b.cadence];
  return Math.round(b.amountCents * n);
}

// ---------------------------------------------------------------------------
// 1. Pay yourself: the most everyday spending per week that keeps CHECKING above the
//    cushion (money rules: ½, 1 or 2 weeks) in the low case (the expected case for very
//    steady income), assuming the Payday Plan is followed. Like the
//    plan, it looks as far as the last client payment it splits (at least four weeks):
//    savings is for dips and goals, not for paying yourself.

export interface SafePay {
  weeklyCents: number;
  paycheckCents: number; // every two weeks
  currentWeeklyCents: number;
  cushionCents: number;
  /** False when even $0 of everyday spending dips below the cushion. */
  feasible: boolean;
  /** How far below the cushion the cash gets with no everyday spending (when not feasible). */
  gapCents: number;
  /** Which case it plans on: the expected case only for very steady income. */
  basis: "low" | "base";
  /** The user's minimum weekly spending (money rules); 0 = not set. */
  minWeeklyCents: number;
}

export function safePay(p: Profile): SafePay {
  const cushion = forecast(p).cushion;
  const plan = paydayPlan(p);
  const { payBasis: basis, minWeeklySpendCents: minWeeklyCents } = resolveRules(p);
  const lowest = (weekly: number) =>
    Math.min(
      ...forecast({ ...p, spending: { ...p.spending, weeklyMeanCents: weekly } }, { extra: plan.events })
        .weeks.filter((w) => w.start <= plan.lookahead)
        .map((w) => (basis === "base" ? w.base : w.low)),
    );
  const ok = (weekly: number) => lowest(weekly) >= cushion;

  if (!ok(0)) {
    return { weeklyCents: 0, paycheckCents: 0, currentWeeklyCents: p.spending.weeklyMeanCents, cushionCents: cushion, feasible: false, gapCents: ceilHundred(cushion - lowest(0)), basis, minWeeklyCents };
  }
  // Binary search (to within $1) between $0 and $5,000 a week, then round down to $5.
  let lo = 0;
  let hi = 500_000;
  while (hi - lo > 100) {
    const mid = Math.round((lo + hi) / 2);
    if (ok(mid)) lo = mid;
    else hi = mid;
  }
  const weekly = roundDown(lo);
  return { weeklyCents: weekly, paycheckCents: weekly * 2, currentWeeklyCents: p.spending.weeklyMeanCents, cushionCents: cushion, feasible: true, gapCents: 0, basis, minWeeklyCents };
}

// ---------------------------------------------------------------------------
// 2. Payday Plan: when an untaxed payment lands, where should it go?
//    Order: tax set-aside -> buffer (if runway is below target) -> retirement ->
//    goals -> yours to spend -> keep in checking.
//
//    Each step is tested against CHECKING (the account the money leaves). Saving steps
//    are planned payment by payment in date order, after earlier payments' moves; then
//    spending is planned for every payment, after all the saving:
//    - buffer and goals move money to savings, so they only use money checking
//      doesn't need in the low case (otherwise a suggestion would move it back);
//    - retirement leaves your cash for good, so checking must stay above the
//      cushion in the expected case;
//    - spending money must be safe in the low case.
//    The dashboard's forecast then assumes the plan is followed (forecastWithPlan).

export interface SplitLeg {
  kind: PaydayLegKind;
  label: string;
  /** Display name of the account the money goes to. */
  account?: string;
  /** The account the money goes to ("keep" and "spend" stay in checking). */
  toAccountId?: string;
  amountCents: number;
}

export interface WindfallSplit {
  event: CashEvent;
  amountCents: number;
  legs: SplitLeg[];
  note?: string;
  /** The expected payment's key (`${streamId}@${expectedDate}`). */
  key?: string;
  /** Set when the user accepted (or adjusted and accepted) this split: its amounts are used. */
  accepted?: PaydayDecision;
  /** Set when the payment already landed (it's split as of tomorrow). */
  receipt?: PaydayReceipt;
  /** Bills sit below a step that took money: how short checking could come up, and when (low case). */
  shortfall?: { cents: number; date: string };
}

export interface PaydayPlan {
  splits: WindfallSplit[];
  /** The money rules as applied (Push hard may be paused). */
  rules: ResolvedRules;
  /** How far the plan looks in the low case: the last payment it splits, at least four weeks out. */
  lookahead: string;
  /** The plan's moves after tax (buffer, retirement, goals), as forecast events. */
  events: CashEvent[];
}

const floor10 = (cents: number) => Math.max(0, Math.floor(cents / 1000) * 1000);
const planCache = new WeakMap<Profile, PaydayPlan>();

/** The Payday Plan for every untaxed payment of $500 or more in the next 12 weeks. */
export function paydayPlan(p: Profile): PaydayPlan {
  let plan = planCache.get(p);
  if (!plan) {
    plan = buildPaydayPlan(p);
    planCache.set(p, plan);
  }
  return plan;
}

export function windfallSplits(p: Profile, max = 5): WindfallSplit[] {
  return paydayPlan(p).splits.slice(0, max);
}

/** The forecast, assuming you follow the Payday Plan. Use this for anything the dashboard shows. */
export function forecastWithPlan(p: Profile, opts: { scope?: "checking" | "cash" } = {}): Forecast {
  return forecast(p, { ...opts, extra: paydayPlan(p).events });
}

function accountName(p: Profile, id?: string) {
  const a = p.accounts.find((x) => x.id === id);
  return a ? `${a.institution} ${a.name}` : undefined;
}

/** Goals the Payday Plan's goals step funds: their own savings account, not reached yet (the emergency fund is the buffer step's job). */
function planGoals(p: Profile): Goal[] {
  return p.goals.filter((g) => g.kind !== "emergency_fund" && g.accountId && g.targetCents > linkedSaved(p, g));
}

/** Goal moves from payments that landed, not in the goal accounts' balances yet. */
function pendingGoalMoves(p: Profile, exceptKey?: string): number {
  return pendingMoves(p).filter((m) => m.kind === "goals" && m.key !== exceptKey).reduce((s, m) => s + m.amountCents, 0);
}

/**
 * What the goals still need, after what's saved and every other committed split
 * (accepted for upcoming payments, or landed with the move still to make). A split never
 * puts more than this toward goals: the rest stays in checking.
 */
export function goalRoomLeft(p: Profile, exceptKey?: string): number {
  const need = goalNeedCents(p);
  const upcoming = [...acceptedUpcoming(p).values()].filter((d) => d.key !== exceptKey).reduce((s, d) => s + (d.legs.find((l) => l.kind === "goals")?.amountCents ?? 0), 0);
  return Math.max(0, need - pendingGoalMoves(p, exceptKey) - upcoming);
}

function buildPaydayPlan(p: Profile): PaydayPlan {
  const base = forecast(p); // checking, with tax set-asides
  const rules = resolveRules(p, { runwayWeeks: base.runway.weeks, lowestLow: base.lowest.low, lowestLowDate: base.lowest.lowDate });
  if (!p.tax) return { splits: [], events: [], lookahead: addDays(p.today, HORIZON_WEEKS * 7), rules };
  const plan = planWith(p, base, rules);
  // Push hard never squeezes everyday necessities: if it would leave less than the
  // user's minimum weekly spending (in the case Pay yourself plans on), fall back to Balanced.
  if (rules.applied === "push" && rules.minWeeklySpendCents > 0 && !coversMinimum(p, plan, rules)) {
    return planWith(p, base, pauseToBalanced(rules, { reason: "necessities" }, p));
  }
  return plan;
}

function coversMinimum(p: Profile, plan: PaydayPlan, rules: ResolvedRules): boolean {
  const f = forecast({ ...p, spending: { ...p.spending, weeklyMeanCents: rules.minWeeklySpendCents } }, { extra: plan.events });
  const weeks = f.weeks.filter((w) => w.start <= plan.lookahead);
  return Math.min(...weeks.map((w) => (rules.payBasis === "base" ? w.base : w.low))) >= f.cushion;
}

function planWith(p: Profile, base: Forecast, rules: ResolvedRules): PaydayPlan {
  const untaxed = new Set(p.incomeStreams.filter((s) => !s.taxWithheld).map((s) => s.id));
  const cover = coverOrder(p);
  const bufferAccount = cover.find((a) => a.purpose === "emergency") ?? cover.find((a) => a.purpose !== "goals");
  let bufferGap = Math.max(0, Math.round((base.runway.target - base.runway.weeks) * base.runway.weeklyBurn));
  const ret = p.retirement && (p.retirement.plan === "sep_ira" || p.retirement.plan === "solo_401k") ? p.retirement : undefined;
  let retirementRoom = ret ? retirementPlan(p).roomCents : 0;

  // Goals with their own savings account (the emergency fund is the buffer step's job):
  // each month, up to the pace that reaches the goal by its date.
  const goals = planGoals(p);
  const goalMonthly = goals.reduce((s, g) => s + goalPace({ ...g, savedCents: linkedSaved(p, g) }, p.today).neededMonthlyCents, 0);
  // Goal moves still owed from payments that landed count against what's left.
  let goalRoom = Math.max(0, goalNeedCents(p) - pendingGoalMoves(p));
  const goalAccounts = [...new Set(goals.map((g) => g.accountId!))];
  const goalsAccountId = goalAccounts.length === 1 ? goalAccounts[0] : undefined;
  const goalsByMonth = new Map<string, number>();

  // Payments that landed recently are split too, as of tomorrow (the money is already in
  // the balance, so they're not income events; only their moves are planned).
  const tomorrowDate = addDays(p.today, 1);
  // Accepted splits stay until their checklist is done, however long ago the money landed.
  const recent = recentlyLanded(p);
  const accepted0 = incoming(p).items.filter((i) => i.status === "received" && !i.taxWithheld && decisionFor(p, i.key) && !recent.some((r) => r.key === i.key) && checklist(p, decisionFor(p, i.key)!).steps.some((st) => st.status === "todo" || st.status === "waiting"));
  const landedItems = [...recent, ...accepted0];
  const landed: CashEvent[] = landedItems
    .filter((i) => i.receipt!.amountCents >= 50_000)
    .map((i) => {
      const amt = i.receipt!.amountCents;
      return {
        id: `landed-${i.key}`, sourceId: i.streamId, kind: "income" as const, label: i.label, sourceName: i.streamName, paymentKey: i.key,
        date: { low: tomorrowDate, base: tomorrowDate, high: tomorrowDate }, amount: { low: amt, base: amt, high: amt }, included: { low: true, base: true, high: true },
      };
    });
  const landedIds = new Set(landed.map((e) => e.id));
  const incomes = [
    ...landed,
    ...base.events.filter((e) => e.kind === "income" && e.included.base && untaxed.has(e.sourceId) && e.amount.base >= 50_000),
  ].sort((a, b) => (a.date.base < b.date.base ? -1 : a.date.base > b.date.base ? 1 : 0));

  // Past the last big payment Runway knows about, the forecast only has money going
  // out, so judging room there would block savings for anyone with irregular income.
  // Look only as far as the last payment this plan splits (per case), at least four weeks.
  const lastLow = incomes.filter((e) => e.included.low).reduce((d, e) => (e.date.low > d ? e.date.low : d), p.today);
  const lastBase = incomes.reduce((d, e) => (e.date.base > d ? e.date.base : d), p.today);

  const moves: CashEvent[] = []; // what the forecast assumes
  const goalLabel = goals.length === 1 ? goals[0].name : "Goals";
  const move = (e: CashEvent, kind: string, label: string, cents: number, toAccountId: string | undefined, toReserve: boolean): CashEvent => ({
    id: `plan-${kind}-${e.id}`,
    sourceId: "payday",
    kind: "transfer",
    label,
    date: { ...e.date },
    amount: { low: -cents, base: -cents, high: -cents },
    included: { ...e.included },
    toReserve,
    toAccountId,
    fromPlan: true,
  });

  // Room in checking after a payment lands, given the moves planned so far. Each case is
  // judged from the day the payment lands in that case to the last payment the plan
  // splits, and always at least four weeks (a month of bills).
  const room = (e: CashEvent, extra: CashEvent[]) => {
    const f = extra.length ? forecast(p, { extra }) : base;
    const between = (from: string, last: string) => {
      const until = last > addDays(from, 28) ? last : addDays(from, 28);
      const ws = f.weeks.filter((w) => w.end >= from && w.start <= until);
      return ws.length ? ws : f.weeks.filter((w) => w.end >= from).slice(0, 1);
    };
    const lowWeeks = e.included.low ? between(e.date.low, lastLow) : [];
    const lowWeek = lowWeeks.length ? lowWeeks.reduce((a, b) => (b.low < a.low ? b : a)) : f.weeks[f.weeks.length - 1];
    return {
      // Not in the low case at all (lands too late): nothing is safe to move.
      low: lowWeeks.length ? Math.max(0, lowWeek.low - f.cushion) : 0,
      lowDate: lowWeek.lowMinDate,
      base: Math.max(0, Math.min(...between(e.date.base, lastBase).map((w) => w.base)) - f.cushion),
    };
  };

  // Splits the user accepted: their amounts (and accounts) replace the computed ones.
  const accepted = acceptedUpcoming(p);
  // Landed payments use the user's accepted split if there is one; its moves are the
  // checklist's pending moves (added below), so they aren't planned a second time.
  // A landed split's skipped moves were never made: that money stayed in checking ("keep"),
  // so it doesn't count as buffer, retirement or goal money already set aside.
  const withoutSkipped = (d: PaydayDecision): PaydayDecision => {
    const sk = d.skipped ?? {};
    const isSkipped = (l: PaydayDecision["legs"][number]) => Boolean(sk[l.kind]) && l.kind !== "keep" && l.kind !== "spend";
    const stayed = d.legs.filter(isSkipped).reduce((s, l) => s + l.amountCents, 0);
    if (stayed === 0) return d;
    const legs = d.legs.filter((l) => !isSkipped(l));
    const keep = legs.find((l) => l.kind === "keep");
    return { ...d, legs: keep ? legs.map((l) => (l === keep ? { ...l, amountCents: l.amountCents + stayed } : l)) : [...legs, { kind: "keep", amountCents: stayed, toAccountId: operatingAccount(p)?.id }] };
  };
  const decided = (e: CashEvent) => {
    if (!e.paymentKey) return undefined;
    if (!landedIds.has(e.id)) return accepted.get(e.paymentKey);
    const d = decisionFor(p, e.paymentKey);
    return d && withoutSkipped(d);
  };
  const movesPlannedElsewhere = (e: CashEvent) => landedIds.has(e.id) && Boolean(e.paymentKey && decisionFor(p, e.paymentKey));
  const legOf = (d: PaydayDecision, k: PaydayLegKind) => d.legs.find((l) => l.kind === k);
  // Payments that already landed, with moves still to make: assumed tomorrow.
  const tomorrow = addDays(p.today, 1);
  for (const m of pendingMoves(p).filter((x) => x.kind !== "tax" && x.kind !== "spend")) {
    const ev = pendingMoveEvent(p, m, tomorrow);
    if (ev) moves.push(ev);
  }

  const destinations = (d: PaydayDecision | undefined) => ({
    buffer: d ? legOf(d, "buffer")?.toAccountId : bufferAccount?.id,
    retirement: d ? legOf(d, "retirement")?.toAccountId : ret?.accountId,
    goals: d ? legOf(d, "goals")?.toAccountId : goalsAccountId,
  });
  const movesFor = (e: CashEvent, to: ReturnType<typeof destinations>, buffer: number, retirement: number, toGoals: number) =>
    [
      buffer > 0 && move(e, "buffer", `Buffer top-up → ${accountName(p, to.buffer)}`, buffer, to.buffer, true),
      retirement > 0 && move(e, "retirement", `Retirement → ${accountName(p, to.retirement) ?? "retirement"}`, retirement, to.retirement, false),
      toGoals > 0 && move(e, "goals", `${goalLabel} → ${accountName(p, to.goals) ?? "goal savings"}`, toGoals, to.goals, true),
    ].filter((x): x is CashEvent => Boolean(x));

  // Accepted splits are commitments, whatever their date: reserve them first (what each
  // goal, the buffer and retirement still need, and their moves out of checking), so the
  // payments still to be split fill around them in date order instead of on top of them.
  // Goals never get more than they still need: the rest of that leg stays in checking.
  // (A landed payment's goal move is already counted in goalRoom, as a pending move.)
  const goalsCapped = new Map<string, number>();
  for (const e of incomes) {
    const d = decided(e);
    if (!d) continue;
    const buffer = legOf(d, "buffer")?.amountCents ?? 0;
    const retirement = legOf(d, "retirement")?.amountCents ?? 0;
    const asked = legOf(d, "goals")?.amountCents ?? 0;
    // Landed: what its checklist moves (capped there, oldest payment first).
    const stored = landedIds.has(e.id) ? decisionFor(p, e.paymentKey!) : undefined;
    const toGoals = stored ? checklist(p, stored).goalsCents ?? asked : Math.min(asked, goalRoom);
    goalsCapped.set(e.id, toGoals);
    bufferGap -= buffer;
    retirementRoom -= retirement;
    if (!landedIds.has(e.id)) goalRoom -= toGoals;
    const month = e.date.base.slice(0, 7);
    goalsByMonth.set(month, (goalsByMonth.get(month) ?? 0) + toGoals);
    if (!movesPlannedElsewhere(e)) moves.push(...movesFor(e, destinations(d), buffer, retirement, toGoals));
  }

  const order = rules.order;

  // Payment by payment in date order: the waterfall. Each step in the user's order gets
  // up to its cap from what's left of the payment; when it runs out, the steps below wait
  // for the next payment. "Bills & everyday spending" keeps what checking needs: steps
  // below it can only use what checking can spare in the low case. Whatever is left after
  // the last step is the Extra: it stays in checking too.
  const splits = incomes.map((e) => {
    const r = room(e, moves);
    const amount = e.amount.base;
    const d = decided(e);
    const month = e.date.base.slice(0, 7);
    const got = { tax: 0, bills: 0, buffer: 0, retirement: 0, goals: 0, extra: 0 };
    let shortfall: { cents: number; date: string } | undefined;
    if (d) {
      // Already reserved above.
      got.tax = legOf(d, "tax")?.amountCents ?? 0;
      got.buffer = legOf(d, "buffer")?.amountCents ?? 0;
      got.retirement = legOf(d, "retirement")?.amountCents ?? 0;
      got.goals = goalsCapped.get(e.id) ?? 0;
      // An accepted split's Extra (an older one's "Extra to spend") stays in checking.
      got.extra = legOf(d, "spend")?.amountCents ?? 0;
      got.bills = Math.max(0, amount - got.tax - got.buffer - got.retirement - got.goals - got.extra);
    } else {
      const tax = round10((amount * p.tax!.setAsidePct) / 100);
      const afterTax = amount - tax;
      // What checking needs from this payment: everything checking can't spare (low case).
      const billsNeed = Math.max(0, afterTax - floor10(r.low));
      // Retirement is judged on the expected case (a settled decision): it may also use
      // the part of the bills reserve that only the low case needs.
      const billsNeedExpected = Math.max(0, afterTax - floor10(r.base));
      let remaining = amount;
      const give = (cap: number) => {
        const g = Math.max(0, Math.min(cap, remaining));
        remaining -= g;
        return g;
      };
      for (const step of order) {
        if (step === "tax") got.tax = give(tax);
        else if (step === "bills") {
          got.bills = give(billsNeed);
          if (got.bills < billsNeed) shortfall = { cents: billsNeed - got.bills, date: r.lowDate };
        } else if (step === "buffer" && bufferAccount) got.buffer = give(floor10(Math.min(round10((afterTax * rules.bufferPct) / 100), bufferGap)));
        else if (step === "retirement" && ret) {
          const cap = floor10(Math.min(round10((afterTax * rules.retirementPct) / 100), retirementRoom));
          // What's left, plus the low-case-only part of the bills reserve (if Bills came first).
          const spareBills = Math.max(0, got.bills - billsNeedExpected);
          const total = floor10(Math.min(cap, remaining + spareBills));
          const fromRemaining = Math.min(total, remaining);
          remaining -= fromRemaining;
          got.bills -= total - fromRemaining;
          got.retirement = total;
        }
        else if (step === "goals" && goals.length) {
          // Push hard saves ahead of the goal's pace.
          const monthLeft = Math.max(0, goalMonthly * rules.goalPace - (goalsByMonth.get(month) ?? 0));
          got.goals = give(floor10(Math.min(round10(monthLeft), goalRoom)));
        }
      }
      bufferGap -= got.buffer;
      retirementRoom -= got.retirement;
      goalsByMonth.set(month, (goalsByMonth.get(month) ?? 0) + got.goals);
      goalRoom -= got.goals;
      got.extra = remaining; // left after every step: it stays in checking
    }
    const to = destinations(d);
    if (!d && !movesPlannedElsewhere(e)) {
      const landedIn = landedIds.has(e.id) ? landedItems.find((i) => i.key === e.paymentKey)?.receipt?.accountId : undefined;
      if (landedIn && landedIn !== operatingAccount(p)?.id) {
        // The money landed outside checking (savings): its moves leave that account, not
        // checking. Only the part that touches checking shows in the forecast.
        const tomorrowISO = addDays(p.today, 1);
        for (const [kind, cents, dest] of [["buffer", got.buffer, to.buffer], ["retirement", got.retirement, to.retirement], ["goals", got.goals, to.goals]] as const) {
          if (cents <= 0 || !dest || dest === landedIn) continue;
          const ev = pendingMoveEvent(p, { key: e.paymentKey!, kind, amountCents: cents, fromAccountId: landedIn, toAccountId: dest }, tomorrowISO);
          if (ev) moves.push({ ...ev, id: `plan-${kind}-${e.id}` });
        }
      } else {
        moves.push(...movesFor(e, to, got.buffer, got.retirement, got.goals));
      }
      // Tax moved down the order and the payment ran out first: the forecast set aside the
      // usual % in each case, so put back what this split didn't set aside (it stays in
      // checking). Worked out per case like the forecast's set-aside, never more than went in.
      const setAside = (c: "low" | "base" | "high") => Math.round((e.amount[c] * p.tax!.setAsidePct) / 100 / 1000) * 1000;
      const back = (c: "low" | "base" | "high") => Math.max(0, setAside(c) - got.tax);
      if (back("base") > 0 || back("low") > 0 || back("high") > 0) {
        const m = move(e, "tax-short", `Less set aside for tax (your order) → ${accountName(p, operatingAccount(p)?.id) ?? "checking"}`, 0, p.tax!.reserveAccountId, true);
        moves.push({ ...m, amount: { low: back("low"), base: back("base"), high: back("high") } });
      }
    }
    const s = { e, d, amount, tax: got.tax, buffer: got.buffer, retirement: got.retirement, toGoals: got.goals, to, lowDate: r.lowDate, shortfall };
    const keep = got.bills;
    const extra = got.extra;
    const checkingId = operatingAccount(p)?.id;
    const taxTo = s.d ? legOf(s.d, "tax")?.toAccountId ?? p.tax!.reserveAccountId : p.tax!.reserveAccountId;

    const legs: SplitLeg[] = [
      { kind: "tax" as const, label: "Tax set-aside", account: accountName(p, taxTo), toAccountId: taxTo, amountCents: s.tax },
      { kind: "keep" as const, label: "Bills & everyday spending", account: accountName(p, checkingId), toAccountId: checkingId, amountCents: keep },
      // The buffer step only runs while Cash Runway is under its target: into an emergency fund, that's refilling it.
      { kind: "buffer" as const, label: p.accounts.find((a) => a.id === s.to.buffer)?.purpose === "emergency" ? "Refill emergency fund" : "Top up your buffer", account: accountName(p, s.to.buffer), toAccountId: s.to.buffer, amountCents: s.buffer },
      { kind: "retirement" as const, label: "Retirement", account: accountName(p, s.to.retirement), toAccountId: s.to.retirement, amountCents: s.retirement },
      { kind: "goals" as const, label: goalLabel, account: accountName(p, s.to.goals), toAccountId: s.to.goals, amountCents: s.toGoals },
      { kind: "spend" as const, label: "Extra", account: accountName(p, checkingId), toAccountId: checkingId, amountCents: extra },
    ].filter((l) => l.amountCents > 0);

    const wanted = Boolean(bufferAccount) || goals.length > 0;
    const note = s.shortfall
      ? `Bills come after other steps in your order: checking could come up ${usd(s.shortfall.cents)} short around ${fmtDate(s.shortfall.date)} in the low case.`
      : wanted && s.buffer === 0 && s.toGoals === 0 && keep > 0
        ? `Savings and goals wait: checking needs this money around ${fmtDate(s.lowDate)} in the low case.`
        : ret && s.retirement === 0 && keep > 0
          ? "Retirement waits this time: checking needs the rest after this payment."
          : extra === 0 && keep > 0
            ? "No extra this time: checking needs the rest for the weeks ahead (low case)."
            : undefined;
    const receipt = landedIds.has(s.e.id) ? landedItems.find((i) => i.key === s.e.paymentKey)?.receipt : undefined;
    return { event: s.e, amountCents: s.amount, legs, note: s.d ? undefined : note, key: s.e.paymentKey, accepted: s.d, receipt, shortfall: s.d ? undefined : s.shortfall };
  });

  return { splits, events: moves, lookahead: lastLow > addDays(p.today, 28) ? lastLow : addDays(p.today, 28), rules };
}

// ---------------------------------------------------------------------------
// 2b. Goal funding: where each goal's money actually comes from.

export interface GoalFunding {
  savedCents: number;
  monthlyCents: number;
  /** payday = Payday Plan moves, transfer = a recurring transfer, you = the amount you entered. */
  source: "payday" | "transfer" | "you" | "none";
}

export function goalFunding(p: Profile): Map<string, GoalFunding> {
  const moves = paydayPlan(p).events;
  const months = (HORIZON_WEEKS * 7) / 30.44;
  const out = new Map<string, GoalFunding>();
  for (const g of p.goals) {
    if (!g.accountId) {
      out.set(g.id, { savedCents: g.savedCents, monthlyCents: g.monthlyContributionCents, source: g.monthlyContributionCents > 0 ? "you" : "none" });
      continue;
    }
    const fromTransfers = p.recurringBills.filter((b) => b.toAccountId === g.accountId).reduce((s, b) => s - billPerMonth(b), 0);
    const fromPlan = Math.round(moves.filter((e) => e.toAccountId === g.accountId).reduce((s, e) => s - e.amount.base, 0) / months);
    // An account that backs several goals splits its inflow evenly between them.
    const share = p.goals.filter((x) => x.accountId === g.accountId).length;
    const monthly = Math.round((fromTransfers + fromPlan) / share);
    out.set(g.id, {
      savedCents: linkedSaved(p, g),
      monthlyCents: monthly,
      source: monthly === 0 ? "none" : fromPlan >= fromTransfers ? "payday" : "transfer",
    });
  }
  return out;
}

/** Goals with saved and monthly amounts from the money that actually feeds them. */
export function fundedGoals(p: Profile): Goal[] {
  const f = goalFunding(p);
  return p.goals.map((g) => ({ ...g, savedCents: f.get(g.id)!.savedCents, monthlyContributionCents: f.get(g.id)!.monthlyCents }));
}

// ---------------------------------------------------------------------------
// 3. Retirement.

export interface RetirementPlan {
  kind: "self_employed" | "employer" | "none";
  // self-employed
  sepLimitCents: number;
  soloLimitCents: number;
  ytdCents: number;
  roomCents: number;
  /** Rough tax saved per $1,000 contributed, using the tax set-aside rate. */
  taxSavedPer1000Cents: number;
  deadline?: string;
  // employer plan
  contributionPct?: number;
  matchUpToPct?: number;
  freeMatchMissedCents?: number; // per year
  raiseToPct?: number;
  costPerPaycheckCents?: number; // after tax, rough
  matchGainedPerYearCents?: number;
}

/**
 * What you've put into retirement this calendar year (your part, not an employer match),
 * worked out rather than typed in: the plan provider's contribution history if there is
 * one, else money that landed in the retirement account this year (bank data), else the
 * amount saved at setup.
 */
export function contributedThisYear(p: Profile): number {
  const r = p.retirement;
  if (!r || r.plan === "none") return 0;
  const year = p.today.slice(0, 4);
  const feb = `${year}-02-01`;
  const thisYear = (d: string) => d.slice(0, 4) === year && d <= p.today;
  // Your own contributions, dated: the provider's history (not the match), else money you
  // moved into the retirement account (transfers in; dividends and interest aren't yours).
  const entries: { date: string; cents: number }[] = r.contributions?.length
    ? r.contributions.filter((c) => c.source === "you").map((c) => ({ date: c.date, cents: c.amountCents }))
    : r.accountId
      ? p.transactions.filter((t) => t.accountId === r.accountId && t.isInternalTransfer && t.amountCents > 0).map((t) => ({ date: t.postedDate, cents: t.amountCents }))
      : [];
  const sum = entries.filter((e) => thisYear(e.date)).reduce((s, e) => s + e.cents, 0);
  // A history that doesn't reach back to January (a recent connection, "the last 12 weeks")
  // never shows less than the year-to-date amount already known.
  const coversYear = entries.some((e) => e.date < feb);
  const known = entries.length === 0 ? r.ytdContributedCents : coversYear ? sum : Math.max(sum, r.ytdContributedCents);
  // Retirement moves ticked on typed-in accounts: the tick moved the balance, and no
  // transaction or contribution record will show it.
  const ticked = (p.paydays ?? []).reduce((s, d) => {
    const at = d.done.retirement;
    if (!at || !thisYear(at)) return s;
    const step = checklist(p, d).steps.find((x) => x.kind === "retirement");
    return step?.status === "done" ? s + step.amountCents : s;
  }, 0);
  return known + ticked;
}

export function retirementPlan(p: Profile): RetirementPlan {
  const r = p.retirement;
  const none: RetirementPlan = { kind: "none", sepLimitCents: 0, soloLimitCents: 0, ytdCents: 0, roomCents: 0, taxSavedPer1000Cents: 0 };
  if (!r || r.plan === "none") return none;
  const ytd = contributedThisYear(p);

  if (r.plan === "sep_ira" || r.plan === "solo_401k") {
    const profit = r.estNetProfitCents ?? 0;
    // Self-employed "25% of compensation" works out to about 20% of net profit
    // once self-employment tax is taken off.
    const employerShare = Math.round(profit * 0.2);
    const sep = Math.min(employerShare, LIMITS_2026.sepOrSoloTotal);
    const solo = Math.min(Math.min(LIMITS_2026.employee401k, profit) + employerShare, LIMITS_2026.sepOrSoloTotal);
    const limit = r.plan === "sep_ira" ? sep : solo;
    return {
      kind: "self_employed",
      sepLimitCents: sep,
      soloLimitCents: solo,
      ytdCents: ytd,
      roomCents: Math.max(0, limit - ytd),
      taxSavedPer1000Cents: Math.round((100_000 * (p.tax?.setAsidePct ?? 25)) / 100),
      deadline: "2027-04-15",
    };
  }

  // Employer plan: get the full match first.
  const salary = r.salaryCents ?? 0;
  const c = r.contributionPct ?? 0;
  const upTo = r.matchUpToPct ?? 0;
  const rate = (r.matchRatePct ?? 0) / 100;
  const missedPct = Math.max(0, upTo - c);
  const freeMatchMissed = Math.round(salary * (missedPct / 100) * rate);
  // Pre-tax contributions cost less than they look: assume ~30% combined marginal tax.
  const costPerPaycheck = Math.round(((salary * (missedPct / 100)) / 26) * 0.7);
  return {
    ...none,
    kind: "employer",
    ytdCents: ytd,
    contributionPct: c,
    matchUpToPct: upTo,
    freeMatchMissedCents: freeMatchMissed,
    raiseToPct: missedPct > 0 ? upTo : undefined,
    costPerPaycheckCents: missedPct > 0 ? costPerPaycheck : 0,
    matchGainedPerYearCents: freeMatchMissed,
  };
}

// ---------------------------------------------------------------------------
// 3b. Retirement outlook: where today's saving rate leads, plus this year's
//     contributions by quarter against a 15%-of-income pace, and what would keep pace.
//
// Rules of thumb (explained in the card's hover info), all in today's dollars:
// - Save 15% of pre-tax income, employer match included.
// - In retirement you'll want about 80% of today's pre-tax income each year.
// - Social Security covers about 40% of today's income, starting at 67.
// - Savings can pay out about 4% a year, so you need 25x the yearly gap.
// - Retiring before 67 means savings also cover the Social Security share until 67.
// - Returns after inflation: 3% low, 5% expected, 7% high.

export const OUTLOOK_RULES = {
  savePct: 15,
  replacePct: 80,
  socialSecurityPct: 40,
  socialSecurityAge: 67,
  withdrawPct: 4,
  returnPct: { low: 3, base: 5, high: 7 },
  earliestAge: 50,
  lastAge: 75,
} as const;

export interface RetirementQuarter {
  label: string; // "Q3"
  start: string;
  end: string;
  youCents: number;
  employerCents: number;
  /** False for the quarter still in progress. */
  complete: boolean;
}

/** What would bring contributions up to the 15% pace. */
export type KeepPace =
  | {
      kind: "self_employed";
      currentSharePct: number; // of each after-tax payment, today
      sharePct: number; // of each after-tax payment, to reach 15% of pre-tax income
      /** More you could still put in for this tax year to reach 15% of the year's income. */
      catchUpCents: number;
      deadline: string;
      taxSavedPer1000Cents: number;
      planLimitCents: number;
      /** Solo 401(k) limit, when it's higher than the SEP's at this income. */
      soloLimitCents?: number;
    }
  | {
      kind: "employer";
      currentPct: number;
      /** Raise to this to get the full match (absent when you already do). */
      matchPct?: number;
      matchGainedPerYearCents: number;
      costPerPaycheckCents: number;
      /** Your contribution that, with the match, reaches 15% of pay. */
      pacePct: number;
    };

export interface OutlookPoint {
  age: number;
  /** Projected balance if you keep saving at today's rate until this age. */
  low: number;
  base: number;
  high: number;
  /** What you'd need saved to retire at this age. */
  needCents: number;
}

export interface RetirementOutlook {
  quarters: RetirementQuarter[]; // this year, from the first quarter with a contribution to the current one
  /** Average of the complete quarters above (0 if none yet). */
  avgQuarterCents: number;
  /** 15% of a quarter's income. */
  paceQuarterCents: number;
  keepPace: KeepPace;
  annualIncomeCents: number;
  annualContributionCents: number;
  balanceCents: number;
  age: number;
  retirementAge: number;
  path: OutlookPoint[]; // one per year of age, today's age to lastAge
  atRetirement: OutlookPoint;
  /** Expected case: projected balance as a share of what you'd need, at retirement age. */
  readinessPct: number;
  /** First age (from earliestAge) where the expected case reaches the need; null if not by lastAge. */
  readyAge: number | null;
  /** The same outlook if you saved the rule's 15% of income instead (null when you already do). */
  atRule: { annualContributionCents: number; readinessPct: number; readyAge: number | null } | null;
}

function projectPath(balance: number, yearly: number, income: number, age: number): OutlookPoint[] {
  const R = OUTLOOK_RULES;
  const path: OutlookPoint[] = [];
  let low = balance;
  let base = balance;
  let high = balance;
  for (let a = age; a <= Math.max(age, R.lastAge); a++) {
    path.push({ age: a, low, base, high, needCents: retirementNeed(income, a) });
    // Grow a year, then add a year of contributions.
    low = Math.round((low * (100 + R.returnPct.low)) / 100) + yearly;
    base = Math.round((base * (100 + R.returnPct.base)) / 100) + yearly;
    high = Math.round((high * (100 + R.returnPct.high)) / 100) + yearly;
  }
  return path;
}

function readiness(path: OutlookPoint[], retirementAge: number) {
  const at = path.find((pt) => pt.age === retirementAge)!;
  const ready = path.find((pt) => pt.age >= OUTLOOK_RULES.earliestAge && pt.base >= pt.needCents);
  return { at, readinessPct: at.needCents > 0 ? Math.round((at.base * 100) / at.needCents) : 100, readyAge: ready ? ready.age : null };
}

/** What you'd need saved to retire at `age`, given yearly pre-tax income. */
export function retirementNeed(incomeCents: number, age: number): number {
  const R = OUTLOOK_RULES;
  const target = (incomeCents * R.replacePct) / 100;
  const ss = Math.min(target, (incomeCents * R.socialSecurityPct) / 100);
  const gapYears = Math.max(0, R.socialSecurityAge - age);
  return Math.round((target - ss) * (100 / R.withdrawPct) + ss * gapYears);
}

export function retirementOutlook(p: Profile): RetirementOutlook | null {
  const r = p.retirement;
  if (!r || r.plan === "none" || !p.birthYear) return null;
  const R = OUTLOOK_RULES;
  const selfEmployed = r.plan === "sep_ira" || r.plan === "solo_401k";

  const income = selfEmployed ? (r.estNetProfitCents ?? 0) : (r.salaryCents ?? 0);
  let yearly: number;
  if (selfEmployed) {
    // The Payday Plan's share of each after-tax payment, over a year.
    const afterTax = (income * (100 - (p.tax?.setAsidePct ?? 25))) / 100;
    yearly = Math.round((afterTax * resolveRules(p).retirementPct) / 100);
  } else {
    const c = r.contributionPct ?? 0;
    const match = (Math.min(c, r.matchUpToPct ?? 0) * (r.matchRatePct ?? 0)) / 100;
    yearly = Math.round((income * (c + match)) / 100);
  }

  // This year's quarters, up to the current one.
  const contributions = r.contributions ?? [];
  const year = p.today.slice(0, 4);
  const currentQ = Math.floor((Number(p.today.slice(5, 7)) - 1) / 3);
  let quarters: RetirementQuarter[] = Array.from({ length: currentQ + 1 }, (_, q) => {
    const start = `${year}-${String(q * 3 + 1).padStart(2, "0")}-01`;
    const end = addDays(q === 3 ? `${Number(year) + 1}-01-01` : `${year}-${String(q * 3 + 4).padStart(2, "0")}-01`, -1);
    const inQ = contributions.filter((c) => c.date >= start && c.date <= end);
    const sum = (src: "you" | "employer") => inQ.filter((c) => c.source === src).reduce((s, c) => s + c.amountCents, 0);
    return { label: `Q${q + 1}`, start, end, youCents: sum("you"), employerCents: sum("employer"), complete: end < p.today };
  });
  const first = quarters.findIndex((q) => q.youCents + q.employerCents > 0);
  quarters = quarters.slice(first === -1 ? currentQ : first);
  const done = quarters.filter((q) => q.complete);
  const avgQuarter = done.length ? Math.round(done.reduce((s, q) => s + q.youCents + q.employerCents, 0) / done.length) : 0;
  const paceQuarter = Math.round((income * R.savePct) / 100 / 4);

  // What would keep pace.
  const plan = retirementPlan(p);
  let keepPace: KeepPace;
  if (selfEmployed) {
    const setAside = p.tax?.setAsidePct ?? 25;
    keepPace = {
      kind: "self_employed",
      currentSharePct: resolveRules(p).retirementPct,
      sharePct: Math.ceil((R.savePct * 100) / (100 - setAside)),
      catchUpCents: Math.max(0, Math.min(plan.roomCents, Math.round((income * R.savePct) / 100) - plan.ytdCents)),
      deadline: plan.deadline!,
      taxSavedPer1000Cents: plan.taxSavedPer1000Cents,
      planLimitCents: r.plan === "sep_ira" ? plan.sepLimitCents : plan.soloLimitCents,
      soloLimitCents: r.plan === "sep_ira" && plan.soloLimitCents > plan.sepLimitCents ? plan.soloLimitCents : undefined,
    };
  } else {
    const upTo = r.matchUpToPct ?? 0;
    const rate = (r.matchRatePct ?? 0) / 100;
    keepPace = {
      kind: "employer",
      currentPct: r.contributionPct ?? 0,
      matchPct: plan.raiseToPct,
      matchGainedPerYearCents: plan.matchGainedPerYearCents ?? 0,
      costPerPaycheckCents: plan.costPerPaycheckCents ?? 0,
      // You + match = 15%: past the match cap, each extra 1% counts once.
      pacePct: upTo * (1 + rate) >= R.savePct ? Math.ceil(R.savePct / (1 + rate)) : Math.ceil(R.savePct - upTo * rate),
    };
  }

  // Long-term path, and the same path at the rule's 15%.
  const balance = p.accounts.find((a) => a.id === r.accountId)?.balanceCents ?? 0;
  const age = Number(p.today.slice(0, 4)) - p.birthYear;
  const retirementAge = Math.min(R.lastAge, Math.max(age, r.retirementAge ?? R.socialSecurityAge));
  const path = projectPath(balance, yearly, income, age);
  const now = readiness(path, retirementAge);
  const ruleYearly = Math.round((income * R.savePct) / 100);
  const rule = ruleYearly > yearly ? readiness(projectPath(balance, ruleYearly, income, age), retirementAge) : null;

  return {
    quarters,
    avgQuarterCents: avgQuarter,
    paceQuarterCents: paceQuarter,
    keepPace,
    annualIncomeCents: income,
    annualContributionCents: yearly,
    balanceCents: balance,
    age,
    retirementAge,
    path,
    atRetirement: now.at,
    readinessPct: now.readinessPct,
    readyAge: now.readyAge,
    atRule: rule ? { annualContributionCents: ruleYearly, readinessPct: rule.readinessPct, readyAge: rule.readyAge } : null,
  };
}

// ---------------------------------------------------------------------------
// 4. Student refund plan: does the next refund last until the one after, and
//    will borrowed money sit idle (costing interest) when it arrives?

export interface RefundPlan {
  refundCents: number;
  refundDate: string;
  nextRefundDate: string;
  weeks: number;
  /** Checking balance just before the refund (negative = savings covered the gap). */
  checkingBeforeCents: number;
  billsCents: number; // recurring bills between the two refunds
  spendingCents: number; // everyday spending between the two refunds
  plannedCents: number; // one-off plans between the two refunds (negative)
  otherIncomeCents: number;
  /** Per week, from this refund alone, after bills and plans. */
  allowanceWeeklyCents: number;
  /** Checking + savings expected at the next refund. */
  cashAtNextRefundCents: number;
  cushionCents: number;
  /** Loan money likely to sit idle at the next refund (0 if none). */
  idleCents: number;
  borrowLessCents: number;
  interestSavedPerYearCents: number;
  federalReturnableCents: number;
  returnByDate: string;
}

export function refundPlan(p: Profile, f: Forecast = forecast(p)): RefundPlan | null {
  const sl = p.studentLoans;
  const refundStream = p.incomeStreams.find((s) => s.kind === "loan_refund");
  const next = refundStream?.payments.filter((x) => x.expectedDate > p.today).sort((a, b) => (a.expectedDate < b.expectedDate ? -1 : 1))[0];
  if (!sl || !next) return null;

  const d = next.expectedDate;
  const d2 = sl.followingRefundDate;
  const weeks = Math.max(1, daysBetween(d, d2) / 7);
  const week = f.weeks.find((w) => w.start <= d && d <= w.end);
  const checkingBefore = week ? week.base : f.startBalance;

  const billsPerWeek = -p.recurringBills.filter((b) => !b.toAccountId).reduce((s, b) => s + billPerMonth(b), 0) * (12 / 52);
  const bills = Math.round(billsPerWeek * weeks);
  const spending = Math.round(p.spending.weeklyMeanCents * weeks);
  const planned = p.plannedEvents.filter((e) => e.dueDate >= d && e.dueDate < d2 && e.amountCents < 0).reduce((s, e) => s + e.amountCents, 0);
  const otherIncome = p.incomeStreams
    .filter((s) => s.kind !== "loan_refund")
    .flatMap((s) => s.payments.map((x) => ({ x, conf: x.confidence ?? s.confidence })))
    .filter(({ x }) => x.expectedDate >= d && x.expectedDate < d2)
    .reduce((s, { x }) => s + x.amountCents, 0);

  const refund = next.amountCents;
  const allowance = Math.max(0, Math.floor((refund + Math.min(0, checkingBefore) - bills + planned + otherIncome) / weeks));
  const cashAtNext = f.reserveToday + checkingBefore + refund - bills - spending + planned + otherIncome;
  const cushion = Math.round((billsPerWeek + p.spending.weeklyMeanCents) * 4); // about a month of costs
  const idle = Math.max(0, cashAtNext - cushion);
  const borrowLess = idle >= 50_000 ? Math.floor(idle / 10_000) * 10_000 : 0;

  return {
    refundCents: refund,
    refundDate: d,
    nextRefundDate: d2,
    weeks: Math.round(weeks * 10) / 10,
    checkingBeforeCents: checkingBefore,
    billsCents: bills,
    spendingCents: spending,
    plannedCents: planned,
    otherIncomeCents: otherIncome,
    allowanceWeeklyCents: roundDown(allowance),
    cashAtNextRefundCents: cashAtNext,
    cushionCents: cushion,
    idleCents: idle,
    borrowLessCents: borrowLess,
    interestSavedPerYearCents: Math.round((borrowLess * sl.privateRatePct) / 100),
    federalReturnableCents: Math.min(borrowLess, sl.federalPerTermCents),
    returnByDate: addDays(sl.nextDisbursementDate, 120),
  };
}

export { HORIZON_WEEKS };
