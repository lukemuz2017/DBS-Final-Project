// Everyday spending from transactions (for bank sync): the weekly average the forecast
// uses for "Other expenses". Pure and deterministic.
//
// Counted once, however it was paid:
//   + purchases from checking (debit, cash) and from credit cards;
//   - less refunds on a card.
// Never counted:
//   - card payments and other transfers between your own accounts (isInternalTransfer),
//     so a card purchase isn't counted again when the card bill is paid;
//   - recurring bills and transfers (rent, phone, to savings) and one-off plans: the
//     forecast schedules those separately (bank rows are recognized by amount and date);
//   - estimated tax payments;
//   - deposits to checking (income; a debit refund can't be told apart from it).

import { addDays } from "../format";
import { forecast, HORIZON_WEEKS, upcoming } from "./forecast";
import type { Profile, RecurringBill, Transaction } from "../types";

const spendAccountsOf = (p: Profile) => p.accounts.filter((a) => a.tier === "operating" || a.type === "credit_card");

/**
 * The everyday-spending rows after `from` (exclusive) up to today: purchases on checking
 * and cards, plus card refunds that take one of those purchases back. Bills, transfers,
 * one-off plans and estimated tax are left out (forecast on their own).
 */
function everydayRows(p: Profile, from: string): Transaction[] {
  const spendAccounts = new Set(spendAccountsOf(p).map((a) => a.id));
  const cards = new Set(p.accounts.filter((a) => a.type === "credit_card").map((a) => a.id));
  const scheduled = scheduledPayments(p);
  const inWindow = p.transactions
    .filter((t) => t.postedDate > from && t.postedDate <= p.today && !t.isInternalTransfer && !t.recurringBillId && spendAccounts.has(t.accountId))
    .sort((a, b) => a.postedDate.localeCompare(b.postedDate) || a.id.localeCompare(b.id));
  const purchases = inWindow.filter((t) => t.amountCents < 0 && !scheduled.has(t.id) && !isTaxPayment(t));
  // A refund on a card takes back a purchase counted here: same card, inside the window, on
  // or before the refund, about the same amount (each purchase once). A refund of a one-off
  // or of something bought before the window isn't counted, or it would cut real spending.
  const refunded = new Set<string>();
  const refunds = inWindow.filter((t) => {
    if (t.amountCents <= 0 || !cards.has(t.accountId)) return false;
    const match = purchases.find((u) => !refunded.has(u.id) && u.accountId === t.accountId && u.postedDate <= t.postedDate && near(-u.amountCents, t.amountCents));
    if (!match) return false;
    refunded.add(match.id);
    return true;
  });
  return [...purchases, ...refunds];
}

export function everydaySpending(p: Profile, weeks = 8): { weeklyMeanCents: number; weeklySdCents: number; counted: number } {
  const totals = new Array<number>(weeks).fill(0);
  let counted = 0;
  for (const t of everydayRows(p, addDays(p.today, -7 * weeks))) {
    // Week 0 is the most recent seven days.
    const daysAgo = Math.round((Date.parse(p.today) - Date.parse(t.postedDate)) / 86_400_000);
    totals[Math.min(weeks - 1, Math.floor(daysAgo / 7))] += -t.amountCents;
    if (t.amountCents < 0) counted++;
  }
  const mean = Math.max(0, totals.reduce((s, x) => s + x, 0) / weeks);
  const sd = Math.sqrt(totals.reduce((s, x) => s + (x - mean) ** 2, 0) / weeks);
  return { weeklyMeanCents: Math.round(mean), weeklySdCents: Math.round(sd), counted };
}

/** Monday of the week `date` falls in (weeks run Monday to Sunday). */
export function weekStart(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(date, -((dow + 6) % 7));
}

/**
 * Everyday spending so far this week (Monday through today), counted exactly like the
 * weekly average: the "Safe to spend" card's progress. Never below $0 (a week of refunds).
 */
export function spentThisWeek(p: Profile): { cents: number; from: string } {
  const from = weekStart(p.today);
  const cents = everydayRows(p, addDays(from, -1)).reduce((s, t) => s - t.amountCents, 0);
  return { cents: Math.max(0, cents), from };
}


/** Bank history needed before it replaces the typed-in weekly spending. */
export const MIN_SPENDING_WEEKS = 4;
const MAX_SPENDING_WEEKS = 8;

/**
 * Everyday spending from bank data: the weekly average over up to the last eight weeks.
 * Only when every checking account and card is connected (a hand-entered card's purchases
 * would be missing) and each one with any activity has at least four weeks of it; the
 * window is the shortest of them, so an account connected later isn't averaged over weeks
 * it has no data for. Null otherwise (the typed-in amount stays).
 */
export function bankSpending(p: Profile): { weeklyMeanCents: number; weeklySdCents: number; weeks: number } | null {
  const accounts = spendAccountsOf(p);
  if (accounts.length === 0 || accounts.some((a) => !a.connectionId)) return null;
  const earliest = new Map<string, string>();
  for (const t of p.transactions) {
    if (t.postedDate > p.today) continue;
    const e = earliest.get(t.accountId);
    if (e === undefined || t.postedDate < e) earliest.set(t.accountId, t.postedDate);
  }
  let weeks = MAX_SPENDING_WEEKS;
  let any = false;
  for (const a of accounts) {
    const e = earliest.get(a.id);
    if (e === undefined) continue; // no activity yet (an unused card)
    any = true;
    // Days covered, counting the earliest day itself.
    const days = Math.round((Date.parse(p.today) - Date.parse(e)) / 86_400_000) + 1;
    weeks = Math.min(weeks, Math.floor(days / 7));
  }
  if (!any || weeks < MIN_SPENDING_WEEKS) return null;
  const s = everydaySpending(p, weeks);
  return { weeklyMeanCents: s.weeklyMeanCents, weeklySdCents: s.weeklySdCents, weeks };
}

/** The profile with bank-based everyday spending when there's enough history; otherwise unchanged. */
export function withBankSpending(p: Profile): Profile {
  const s = bankSpending(p);
  if (!s) return p;
  return { ...p, spending: { weeklyMeanCents: s.weeklyMeanCents, weeklySdCents: s.weeklySdCents }, spendingFromBank: { weeks: s.weeks } };
}

const DAY_MS = 86_400_000;
const dayNum = (d: string) => Math.round(Date.parse(d) / DAY_MS);
const monthIndex = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;

/** The bill's due day nearest `date` (as a day number) and how far `date` is from it; null if the bill has no schedule. */
function nearestDue(b: RecurringBill, date: string): { due: number; off: number } | null {
  const day = dayNum(date);
  if ((b.cadence === "monthly" || b.cadence === "bimonthly") && b.dayOfMonth) {
    // Due dates in the month before, this month and the month after. A bimonthly bill is
    // due every other month, counted from its first date (any month without one).
    const anchor = b.cadence === "bimonthly" && b.firstDate ? monthIndex(b.firstDate) : null;
    const here = monthIndex(date);
    let best: { due: number; off: number } | null = null;
    for (const mi of [here - 1, here, here + 1]) {
      if (anchor !== null && (((mi - anchor) % 2) + 2) % 2 !== 0) continue;
      const y = Math.floor(mi / 12);
      const m = mi - y * 12; // 0-based
      const len = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const due = Date.UTC(y, m, Math.min(b.dayOfMonth, len)) / DAY_MS;
      const off = Math.abs(day - due);
      if (best === null || off < best.off) best = { due, off };
    }
    return best;
  }
  if ((b.cadence === "weekly" || b.cadence === "biweekly") && b.firstDate) {
    const period = b.cadence === "weekly" ? 7 : 14;
    const r = (((day - dayNum(b.firstDate)) % period) + period) % period;
    return r <= period - r ? { due: day - r, off: r } : { due: day + (period - r), off: period - r };
  }
  return null;
}

/** Days a payment may be early or late; weekly bills get less slack or every day would match. */
const SLACK_DAYS: Record<RecurringBill["cadence"], number> = { weekly: 1, biweekly: 2, monthly: 4, bimonthly: 4 };
/** Within the usual range, and at least 10% or $5 either way. */
const near = (cents: number, want: number, spread = 0) => Math.abs(cents - want) <= Math.max(spread, Math.round(want * 0.1), 500);

/**
 * Bank transactions that look like a recurring bill or transfer being paid: near the bill's
 * amount and within a few days of a due day, one row per due day (the closest in amount,
 * then date). Bank rows never say which bill they are, and the forecast schedules bills
 * separately, so these stay out of everyday spending.
 * - A recurring transfer to a connected account is paid by an internal transfer (already
 *   left out), so it never matches a purchase.
 * - Transfers and debt payments (loans, card paydown) come out of checking: they only match
 *   checking rows, never a card purchase.
 */
export function billPayments(p: Profile): Set<string> {
  const connected = new Set(p.accounts.filter((a) => a.connectionId).map((a) => a.id));
  const operating = new Set(p.accounts.filter((a) => a.tier === "operating").map((a) => a.id));
  const bills = p.recurringBills
    .filter((b) => b.amountCents < 0 && b.category !== "card_payment")
    .filter((b) => !(b.category === "transfer" && b.toAccountId && connected.has(b.toAccountId)))
    // Biggest first, so a large bill isn't beaten to its row by a small one.
    .sort((a, b) => a.amountCents - b.amountCents || a.id.localeCompare(b.id));
  const out = new Set<string>();
  const rows = candidatesOf(p);
  for (const b of bills) {
    const fromChecking = b.category === "transfer" || b.category === "debt";
    const want = -b.amountCents;
    // Best row for each due day.
    const best = new Map<number, { t: Transaction; score: [number, number] }>();
    for (const t of rows) {
      if (out.has(t.id) || (fromChecking && !operating.has(t.accountId))) continue;
      if (!near(-t.amountCents, want, b.amountSpreadCents)) continue;
      const d = nearestDue(b, t.postedDate);
      if (!d || d.off > SLACK_DAYS[b.cadence]) continue;
      const score: [number, number] = [Math.abs(-t.amountCents - want), d.off];
      const cur = best.get(d.due);
      if (!cur || score[0] < cur.score[0] || (score[0] === cur.score[0] && score[1] < cur.score[1])) best.set(d.due, { t, score });
    }
    for (const { t } of best.values()) out.add(t.id);
  }
  return out;
}

/** Money out of checking or a card that isn't a transfer, oldest first. */
function candidatesOf(p: Profile): Transaction[] {
  const spendAccounts = new Set(spendAccountsOf(p).map((a) => a.id));
  return p.transactions
    .filter((t) => t.amountCents < 0 && !t.isInternalTransfer && !t.recurringBillId && spendAccounts.has(t.accountId))
    .sort((a, b) => a.postedDate.localeCompare(b.postedDate) || a.id.localeCompare(b.id));
}

/** Bank rows that are a recurring bill, or a one-off plan already paid (within a week of its date, once each). */
function scheduledPayments(p: Profile): Set<string> {
  const out = billPayments(p);
  const events = p.plannedEvents.filter((e) => e.amountCents < 0);
  if (events.length === 0) return out;
  const used = new Set<string>();
  for (const t of candidatesOf(p)) {
    if (out.has(t.id)) continue;
    const e = events.find((x) => !used.has(x.id) && near(-t.amountCents, -x.amountCents) && Math.abs(dayNum(t.postedDate) - dayNum(x.dueDate)) <= 7);
    if (!e) continue;
    used.add(e.id);
    out.add(t.id);
  }
  return out;
}

/** Bills, debt payments and everyday spending as monthly amounts, from the same inputs the forecast uses. */
export interface MonthlySpending {
  /** Recurring bills that aren't debt payments (rent, utilities, insurance, subscriptions...). */
  billsCents: number;
  /** Loan and card paydown payments. */
  debtCents: number;
  /** Everything else you buy ("Other expenses"), from the weekly average. */
  otherCents: number;
  totalCents: number;
  /** Each bill's monthly amount, largest first. */
  items: { id: string; name: string; monthlyCents: number; debt: boolean }[];
}

/** How many times a cadence happens per month, as a fraction (12 months = 52 weeks). */
const PER_MONTH: Record<"weekly" | "biweekly" | "monthly" | "bimonthly", [number, number]> = {
  weekly: [52, 12],
  biweekly: [26, 12],
  monthly: [1, 1],
  bimonthly: [1, 2],
};

export function monthlySpending(p: Profile): MonthlySpending {
  const hasCard = p.accounts.some((a) => a.type === "credit_card");
  const items = p.recurringBills
    // Transfers to your own savings aren't spending; old card-payment bills are skipped
    // when a card account exists (its purchases are already in everyday spending).
    .filter((b) => b.category !== "transfer" && !(b.category === "card_payment" && hasCard) && b.amountCents < 0)
    .map((b) => {
      const [n, d] = PER_MONTH[b.cadence];
      return { id: b.id, name: b.name, monthlyCents: Math.round((-b.amountCents * n) / d), debt: b.category === "debt" };
    })
    .sort((a, b) => b.monthlyCents - a.monthlyCents);
  const billsCents = items.filter((i) => !i.debt).reduce((s, i) => s + i.monthlyCents, 0);
  const debtCents = items.filter((i) => i.debt).reduce((s, i) => s + i.monthlyCents, 0);
  const otherCents = Math.round((p.spending.weeklyMeanCents * 52) / 12);
  return { billsCents, debtCents, otherCents, totalCents: billsCents + debtCents + otherCents, items };
}

/** Average month over the next 12 weeks (expected case): income in, spending out, and what's left. */
export interface MonthlyCashFlow {
  /** Expected income per month, after the tax set-aside on untaxed income. */
  incomeCents: number;
  /** Of which, set aside for estimated tax (already taken off incomeCents). */
  taxSetAsideCents: number;
  /** Expected income per month by source, before the tax set-aside, largest first. */
  incomeBySource: { id: string; name: string; monthlyCents: number }[];
  spending: MonthlySpending;
  /** One-off plans in the next 12 weeks, per month (negative = money out). */
  oneOffCents: number;
  /** incomeCents − spending + one-offs. Negative is a deficit. */
  surplusCents: number;
}

const DAYS_PER_MONTH = 365.25 / 12;

export function monthlyCashFlow(p: Profile): MonthlyCashFlow {
  const days = HORIZON_WEEKS * 7;
  const events = upcoming(forecast(p), days);
  const perMonth = (cents: number) => Math.round((cents * DAYS_PER_MONTH) / days);
  // Untaxed income only has tax set aside when estimated-tax tracking is on.
  const untaxed = new Set(p.tax ? p.incomeStreams.filter((s) => !s.taxWithheld).map((s) => s.id) : []);
  let income = 0;
  let tax = 0;
  let oneOff = 0;
  const bySource = new Map<string, number>();
  // What's owed on a card paid in full is a "planned" payment in the forecast, but it's
  // money already spent (Cash today takes it off; the purchases are in everyday spending).
  const accountIds = new Set(p.accounts.map((a) => a.id));
  const plans = new Map(p.plannedEvents.map((e) => [e.id, e]));
  for (const e of events) {
    // A one-off plan that brings money in (a bonus, a one-time job) is income.
    const oneOffIncome = e.kind === "planned" && e.amount.base > 0 && plans.has(e.sourceId);
    if (e.kind === "income" || oneOffIncome) {
      income += e.amount.base;
      bySource.set(e.sourceId, (bySource.get(e.sourceId) ?? 0) + e.amount.base);
      if (untaxed.has(e.sourceId)) tax += Math.round((e.amount.base * p.tax!.setAsidePct) / 100);
    } else if (e.kind === "planned" && !accountIds.has(e.sourceId)) oneOff += e.amount.base;
  }
  const spending = monthlySpending(p);
  const incomeCents = perMonth(income - tax);
  const oneOffCents = perMonth(oneOff);
  const incomeBySource = [...bySource].map(([id, cents]) => ({ id, name: p.incomeStreams.find((s) => s.id === id)?.name ?? plans.get(id)?.name ?? "Income", monthlyCents: perMonth(cents) })).sort((a, b) => b.monthlyCents - a.monthlyCents);
  return { incomeCents, taxSetAsideCents: perMonth(tax), incomeBySource, spending, oneOffCents, surplusCents: incomeCents - spending.totalCents + oneOffCents };
}

/** What actually came in and went out, from bank transactions, as an average month. */
export interface HistoricalCashFlow {
  /** How many months of history this covers (up to 6; less for a new connection). */
  months: number;
  from: string;
  /** Deposits per month, after estimated tax actually paid. */
  incomeCents: number;
  /** Estimated tax paid per month (taken off incomeCents, not counted as spending). */
  taxPaidCents: number;
  /** Total deposits in each calendar month (not averaged), oldest first. */
  incomeByMonth: { month: string; cents: number; partial: boolean }[];
  /** Spending per month, net of refunds. */
  spendingCents: number;
  /** Total spending in each calendar month (not averaged), oldest first. */
  spendingByMonth: { month: string; cents: number; partial: boolean }[];
  surplusCents: number;
}

/** An estimated-tax payment: a tax category and a tax payee (not a donation or DMV fee filed under "Government & taxes"). */
const isTaxPayment = (t: Transaction) => /tax/i.test(t.category) && /\birs\b|internal revenue|revenue|tax|\bdtf\b|treasury|franchise|comptroller/i.test(t.merchant);

/** Deposits that are income (paychecks, client payments, side jobs), not refunds of a purchase. */
const INCOME_CATEGORY = /income|paycheck|payroll|deposit|royalt|client|gig|transfer in|interest|dividend/i;

/** What a transaction is, for the Monthly cash flow card and the Recent activity filter (one rule for both). */
export type TransactionKind = "income" | "spending" | "tax" | "transfer" | "other";

/**
 * - transfer: between your own accounts (card payments included), or a deposit you marked "Not income".
 * - tax: estimated tax paid, from any account (tax savings included).
 * - income: a deposit to checking that's income (not a refund).
 * - spending: purchases on checking or a card, and refunds that reduce them.
 * - other: anything else on savings or investment accounts (interest, dividends).
 */
export function classifyTransaction(p: Profile, t: Transaction): TransactionKind {
  if (t.isInternalTransfer || p.ignoredDeposits?.includes(t.id)) return "transfer";
  if (t.amountCents < 0 && isTaxPayment(t)) return "tax";
  const a = p.accounts.find((x) => x.id === t.accountId);
  const operating = a?.tier === "operating";
  if (!operating && a?.type !== "credit_card") return "other";
  if (t.amountCents > 0 && operating && (t.incomeStreamId || INCOME_CATEGORY.test(t.category))) return "income";
  return "spending";
}

/**
 * The last `days` of transactions (default about six months) on checking and cards.
 * Counted once: transfers between your own accounts and card payments are left out, a
 * card purchase counts when it's made. On a card that carries a balance, what's paid
 * beyond the purchases is a debt payment. Estimated tax paid (from any account, tax
 * savings included) comes off income. Returns null with under four weeks of history.
 */
export function historicalCashFlow(p: Profile, days = 182): HistoricalCashFlow | null {
  const operating = new Set(p.accounts.filter((a) => a.tier === "operating").map((a) => a.id));
  const cards = new Set(p.accounts.filter((a) => a.type === "credit_card").map((a) => a.id));
  const carriesBalance = new Set(p.accounts.filter((a) => a.type === "credit_card" && a.paysInFull === false).map((a) => a.id));
  const ignored = new Set(p.ignoredDeposits ?? []);
  const windowStart = addDays(p.today, -days);
  const inWindow = p.transactions.filter((t) => t.postedDate > windowStart && t.postedDate <= p.today && !ignored.has(t.id));
  const txns = inWindow.filter((t) => !t.isInternalTransfer && (operating.has(t.accountId) || cards.has(t.accountId)));
  if (txns.length === 0) return null;
  const earliest = txns.reduce((m, t) => (t.postedDate < m ? t.postedDate : m), p.today);
  const from = addDays(earliest, -1) > windowStart ? addDays(earliest, -1) : windowStart;
  const span = Math.round((Date.parse(p.today) - Date.parse(from)) / 86_400_000);
  if (span < 28) return null;
  const perMonth = (cents: number) => Math.round((cents * DAYS_PER_MONTH) / span);

  let income = 0;
  let spent = 0;
  const byMonth = new Map<string, number>();
  const spendMonth = new Map<string, number>();
  const addSpend = (date: string, cents: number) => {
    spent += cents;
    spendMonth.set(date.slice(0, 7), (spendMonth.get(date.slice(0, 7)) ?? 0) + cents);
  };
  let tax = 0;
  for (const t of inWindow) {
    const kind = classifyTransaction(p, t);
    if (kind === "income") {
      income += t.amountCents;
      byMonth.set(t.postedDate.slice(0, 7), (byMonth.get(t.postedDate.slice(0, 7)) ?? 0) + t.amountCents);
    } else if (kind === "spending") addSpend(t.postedDate, -t.amountCents); // refunds reduce it
    else if (kind === "tax") tax -= t.amountCents;
  }
  // A card carrying a balance: payments beyond the purchases pay down the debt.
  for (const id of carriesBalance) {
    // Each month gets what was paid beyond that month's purchases (they add up to the total).
    const net = new Map<string, number>();
    let total = 0;
    for (const t of inWindow) {
      if (t.accountId !== id) continue;
      const c = t.isInternalTransfer ? (t.amountCents > 0 ? t.amountCents : 0) : t.amountCents;
      net.set(t.postedDate, (net.get(t.postedDate) ?? 0) + c);
      total += c;
    }
    if (total > 0) for (const [date, c] of net) addSpend(date, c);
  }
  const firstMonth = addDays(from, 1).slice(0, 7);
  const months = (m: Map<string, number>) =>
    [...m].sort(([a], [b]) => a.localeCompare(b)).map(([month, cents]) => ({ month, cents, partial: (month === firstMonth && addDays(from, 1).slice(8) !== "01") || month === p.today.slice(0, 7) }));
  const incomeCents = perMonth(income - tax);
  const spendingCents = perMonth(spent);
  return { months: Math.round((span / DAYS_PER_MONTH) * 10) / 10, from: addDays(from, 1), incomeCents, taxPaidCents: perMonth(tax), incomeByMonth: months(byMonth), spendingCents, spendingByMonth: months(spendMonth), surplusCents: incomeCents - spendingCents };
}
