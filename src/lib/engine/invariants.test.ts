// Money invariants: rules that must hold for every profile, not just one fixture.
// They check that money is never counted twice or lost between views:
// - a move between your own counted accounts changes "Checking + savings" by nothing;
// - every Payday Plan move shows up in checking exactly once;
// - tax savings is never spendable cash;
// - card purchases count once, card payments and transfers never.
// They run over every persona (parked ones too) in every savings style. When bank
// data arrives, add the Plaid sandbox fixtures to PROFILES and they must still pass.

import { describe, expect, it } from "vitest";
import { ALL_DEMO_PROFILES } from "../demo";
import { addDays } from "../format";
import type { Profile, SavingsStyle, Transaction } from "../types";
import { forecast, type CashEvent, type Forecast } from "./forecast";
import { forecastWithPlan, paydayPlan } from "./plan";
import { everydaySpending } from "./spending";

const STYLES: SavingsStyle[] = ["safe", "balanced", "push"];
const PROFILES: { name: string; p: Profile }[] = ALL_DEMO_PROFILES.flatMap((p) =>
  STYLES.map((s) => ({ name: `${p.slug} / ${s}`, p: { ...p, rules: { ...p.rules, savingsStyle: s } } as Profile })),
);

/** Base-case total of `events` that land after today and on or before `end`. */
function sumThrough(events: CashEvent[], end: string, today: string, amount: (e: CashEvent) => number = (e) => e.amount.base) {
  return events.filter((e) => e.included.base && e.date.base > today && e.date.base <= end).reduce((s, e) => s + amount(e), 0);
}

const coverToday = (f: Forecast) => f.runway.liquid - f.operatingToday;
/** A transfer into savings that "Checking + savings" counts (anything but tax savings). */
const intoCountedSavings = (p: Profile) => (e: CashEvent) => Boolean(e.toReserve && e.toAccountId !== p.tax?.reserveAccountId);

describe.each(PROFILES)("money invariants: $name", ({ p }) => {
  const checking = forecast(p);
  const cash = forecast(p, { scope: "cash" });
  const checkingPlan = forecastWithPlan(p);
  const cashPlan = forecastWithPlan(p, { scope: "cash" });
  const planMoves = paydayPlan(p).events;

  it("takes every Payday Plan move out of checking exactly once", () => {
    for (const [i, w] of checkingPlan.weeks.entries()) {
      expect(w.endBase - checking.weeks[i].endBase).toBe(sumThrough(planMoves, w.end, p.today));
    }
  });

  it("leaves Checking + savings unchanged by moves into savings; only retirement moves leave it", () => {
    const leavesCash = planMoves.filter((e) => !intoCountedSavings(p)(e));
    for (const [i, w] of cashPlan.weeks.entries()) {
      expect(w.endBase - cash.weeks[i].endBase).toBe(sumThrough(leavesCash, w.end, p.today));
    }
  });

  it("makes Checking + savings equal checking plus savings, week by week (nothing lost or doubled)", () => {
    for (const [f, g] of [[checking, cash], [checkingPlan, cashPlan]] as const) {
      const toSavings = f.events.filter(intoCountedSavings(p));
      for (const [i, w] of g.weeks.entries()) {
        const savingsThen = coverToday(f) + sumThrough(toSavings, w.end, p.today, (e) => -e.amount.base);
        expect(w.endBase).toBe(f.weeks[i].endBase + savingsThen);
      }
    }
  });

  it("never counts tax savings as runway", () => {
    const taxId = p.tax?.reserveAccountId;
    const notTax = p.accounts.filter((a) => a.tier === "reserve" && a.id !== taxId).reduce((s, a) => s + a.balanceCents, 0);
    expect(checking.runway.liquid).toBe(checking.operatingToday + notTax);
    if (taxId) {
      const richer = { ...p, accounts: p.accounts.map((a) => (a.id === taxId ? { ...a, balanceCents: a.balanceCents + 1_000_000 } : a)) };
      expect(forecast(richer).runway.liquid).toBe(checking.runway.liquid);
    }
  });

  it("schedules each card at most once, and never alongside an old card-payment bill", () => {
    const cards = p.accounts.filter((a) => a.type === "credit_card");
    for (const c of cards) {
      const pays = checkingPlan.events.filter((e) => e.sourceId === c.id);
      expect(pays.length).toBeLessThanOrEqual(c.paysInFull === false || c.balanceCents >= 0 ? 0 : 1);
    }
    if (cards.length > 0) {
      const cardBills = new Set(p.recurringBills.filter((b) => b.category === "card_payment").map((b) => b.id));
      expect(checkingPlan.events.filter((e) => cardBills.has(e.sourceId))).toEqual([]);
    }
  });

  it("keeps every amount and balance in whole cents", () => {
    for (const f of [checking, cash, checkingPlan, cashPlan]) {
      for (const e of f.events) for (const c of ["low", "base", "high"] as const) expect(Number.isInteger(e.amount[c])).toBe(true);
      for (const w of f.weeks) for (const v of [w.low, w.base, w.high, w.endBase]) expect(Number.isInteger(v)).toBe(true);
    }
  });

  it("gives the same answer for the same inputs", () => {
    const again = forecastWithPlan(structuredClone(p));
    expect(again.weeks).toEqual(checkingPlan.weeks);
    expect(again.events).toEqual(checkingPlan.events);
  });
});

describe.each(ALL_DEMO_PROFILES.map((p) => ({ name: p.slug, p })))("spending from transactions: $name", ({ p }) => {
  const checkingId = p.accounts.find((a) => a.tier === "operating")!.id;
  const savingsId = p.accounts.find((a) => a.type === "savings")?.id ?? "savings-x";
  const day = addDays(p.today, -3);
  const tx = (id: string, accountId: string, amountCents: number, extra: Partial<Transaction> = {}): Transaction => ({
    id, accountId, postedDate: day, amountCents, merchant: "Test", category: "test", ...extra,
  });
  const before = everydaySpending(p);
  const withTx = (...t: Transaction[]) => everydaySpending({ ...p, transactions: [...p.transactions, ...t] });

  it("ignores a transfer between your own accounts (both sides)", () => {
    const pair = [tx("t-out", checkingId, -50_000, { isInternalTransfer: true }), tx("t-in", savingsId, 50_000, { isInternalTransfer: true })];
    expect(withTx(...pair)).toEqual(before);
    // Sanity: the same money out, unflagged, would have counted as spending.
    expect(withTx(tx("t-out", checkingId, -50_000)).weeklyMeanCents).toBeGreaterThan(before.weeklyMeanCents);
  });

  it("counts a card purchase once, and the card payment that pays it off never", () => {
    const card = { id: "inv-card", institution: "Test", name: "Card", mask: "", type: "credit_card" as const, tier: "excluded" as const, balanceCents: 0, balanceAsOf: `${p.today}T00:00:00Z`, paysInFull: true };
    const q = { ...p, accounts: [...p.accounts, card] };
    const base = everydaySpending(q);
    const purchase = tx("buy", card.id, -80_000);
    const payment = [tx("pay-out", checkingId, -80_000, { isInternalTransfer: true }), tx("pay-in", card.id, 80_000, { isInternalTransfer: true })];
    const both = everydaySpending({ ...q, transactions: [...q.transactions, purchase, ...payment] });
    const purchaseOnly = everydaySpending({ ...q, transactions: [...q.transactions, purchase] });
    expect(both).toEqual(purchaseOnly);
    expect(both.counted).toBe(base.counted + 1);
  });

  it("leaves recurring bills to the forecast instead of counting them as spending", () => {
    expect(withTx(tx("rent", checkingId, -250_000, { recurringBillId: "rent" }))).toEqual(before);
  });
});

describe("planned vs. actual moves (Plaid)", () => {
  it.todo("a Payday Plan move that shows up as a real transfer replaces the planned move: the forecast is unchanged, not doubled");
  it.todo("a client payment that shows up in bank data replaces its expected payment instead of adding to it");
  it.todo("a card payment seen in bank data replaces the scheduled card payment");
});
