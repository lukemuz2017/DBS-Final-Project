// Everyday spending from transactions (for bank sync): the weekly average the forecast
// uses for "Other expenses". Pure and deterministic.
//
// Counted once, however it was paid:
//   + purchases from checking (debit, cash) and from credit cards.
// Never counted:
//   - card payments and other transfers between your own accounts (isInternalTransfer),
//     so a card purchase isn't counted again when the card bill is paid;
//   - recurring bills (rent, phone): the forecast schedules those separately;
//   - money coming in (refunds and income have positive amounts).

import { addDays } from "../format";
import { forecast, HORIZON_WEEKS, upcoming } from "./forecast";
import type { Profile, Transaction } from "../types";

export function everydaySpending(p: Profile, weeks = 8): { weeklyMeanCents: number; weeklySdCents: number; counted: number } {
  const spendAccounts = new Set(p.accounts.filter((a) => a.tier === "operating" || a.type === "credit_card").map((a) => a.id));
  const from = addDays(p.today, -7 * weeks);
  const totals = new Array<number>(weeks).fill(0);
  let counted = 0;
  for (const t of p.transactions) {
    if (t.postedDate <= from || t.postedDate > p.today) continue;
    if (t.amountCents >= 0 || t.isInternalTransfer || t.recurringBillId || !spendAccounts.has(t.accountId)) continue;
    // Week 0 is the most recent seven days.
    const daysAgo = Math.round((Date.parse(p.today) - Date.parse(t.postedDate)) / 86_400_000);
    totals[Math.min(weeks - 1, Math.floor(daysAgo / 7))] += -t.amountCents;
    counted++;
  }
  const mean = totals.reduce((s, x) => s + x, 0) / weeks;
  const sd = Math.sqrt(totals.reduce((s, x) => s + (x - mean) ** 2, 0) / weeks);
  return { weeklyMeanCents: Math.round(mean), weeklySdCents: Math.round(sd), counted };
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
