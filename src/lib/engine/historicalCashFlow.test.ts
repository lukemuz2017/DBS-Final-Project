// Historical monthly cash flow: what actually came in and went out, from transactions.
import { describe, expect, it } from "vitest";
import { steady } from "../demo/steady";
import type { Profile, Transaction } from "../types";
import { historicalCashFlow } from "./spending";

let n = 0;
const tx = (accountId: string, postedDate: string, amountCents: number, category = "Other", extra: Partial<Transaction> = {}): Transaction => ({
  id: `h${n++}`, accountId, postedDate, amountCents, merchant: category, category, ...extra,
});

// Sam's accounts: o-chk (checking), o-sav (savings), o-card (card). 182 days ending Nov 13.
const withTxns = (transactions: Transaction[]): Profile => ({ ...steady, transactions });
const MONTH = (cents: number, days = 182) => Math.round((cents * 365.25) / 12 / days);

describe("historical cash flow", () => {
  it("averages six months of deposits and spending per month", () => {
    const p = withTxns([
      tx("o-chk", "2026-05-16", 600_000, "Paycheck"),
      tx("o-chk", "2026-09-20", 600_000, "Paycheck"),
      tx("o-chk", "2026-06-01", -300_000, "Rent"),
      tx("o-card", "2026-07-04", -50_000, "Shopping"),
    ]);
    const h = historicalCashFlow(p)!;
    expect(h.months).toBe(6);
    expect(h.incomeCents).toBe(MONTH(1_200_000));
    expect(h.spendingCents).toBe(MONTH(350_000));
    expect(h.surplusCents).toBe(h.incomeCents - h.spendingCents);
  });

  it("counts a card purchase once: the card payment and savings transfers aren't spending", () => {
    const p = withTxns([
      tx("o-chk", "2026-05-16", 500_000, "Paycheck"),
      tx("o-card", "2026-06-03", -40_000, "Shopping"),
      tx("o-chk", "2026-06-26", -40_000, "Card payment", { isInternalTransfer: true }),
      tx("o-card", "2026-06-26", 40_000, "Card payment", { isInternalTransfer: true }),
      tx("o-chk", "2026-07-01", -100_000, "Transfer", { isInternalTransfer: true }),
      tx("o-sav", "2026-07-01", 100_000, "Transfer", { isInternalTransfer: true }),
      tx("o-sav", "2026-07-31", 1_200, "Interest"),
    ]);
    const h = historicalCashFlow(p)!;
    expect(h.spendingCents).toBe(MONTH(40_000));
    expect(h.incomeCents).toBe(MONTH(500_000)); // savings interest isn't checking income
  });

  it("takes estimated tax paid off income, not spending; refunds reduce spending", () => {
    const p = withTxns([
      tx("o-chk", "2026-05-16", 900_000, "Client payment"),
      tx("o-chk", "2026-06-15", -200_000, "Government & taxes"),
      tx("o-card", "2026-06-20", -30_000, "Shopping"),
      tx("o-card", "2026-06-25", 10_000, "Shopping"),
    ]);
    const h = historicalCashFlow(p)!;
    expect(h.taxPaidCents).toBe(MONTH(200_000));
    expect(h.incomeCents).toBe(MONTH(700_000));
    expect(h.spendingCents).toBe(MONTH(20_000));
  });

  it("uses what history there is (a new connection) and nothing under four weeks", () => {
    const short = withTxns([tx("o-chk", "2026-10-15", 300_000, "Paycheck"), tx("o-chk", "2026-10-20", -60_000, "Rent")]);
    const h = historicalCashFlow(short)!;
    expect(h.from).toBe("2026-10-15");
    expect(h.incomeCents).toBe(MONTH(300_000, 30));
    expect(historicalCashFlow(withTxns([tx("o-chk", "2026-11-01", 300_000, "Paycheck")]))).toBeNull();
  });
});

describe("historical cash flow: Plaid's payee names", () => {
  it("recognizes estimated tax paid under Plaid's cleaned payee name", () => {
    const p: Profile = { ...steady, transactions: [
      { id: "i1", accountId: "o-chk", postedDate: "2026-05-16", amountCents: 900_000, merchant: "Payroll", category: "Income" },
      { id: "i2", accountId: "o-chk", postedDate: "2026-06-15", amountCents: -280_000, merchant: "Internal Revenue Service", category: "Government & taxes" },
    ] };
    const h = historicalCashFlow(p)!;
    expect(h.taxPaidCents).toBe(Math.round((280_000 * 365.25) / 12 / 182));
    expect(h.spendingCents).toBe(0);
  });
});

describe("Recent activity's Income / Spending filter matches the card", async () => {
  const { ALL_DEMO_PROFILES } = await import("../demo");
  const { classifyTransaction } = await import("./spending");
  const { addDays } = await import("../format");
  const monthly = (p: Profile, kind: "income" | "spending") => {
    const m = new Map<string, number>();
    const start = addDays(p.today, -182);
    for (const t of p.transactions) {
      if (t.postedDate <= start || t.postedDate > p.today || classifyTransaction(p, t) !== kind) continue;
      m.set(t.postedDate.slice(0, 7), (m.get(t.postedDate.slice(0, 7)) ?? 0) + (kind === "income" ? t.amountCents : -t.amountCents));
    }
    return Object.fromEntries(m);
  };
  const byMonth = (rows: { month: string; cents: number }[]) => Object.fromEntries(rows.map((r) => [r.month, r.cents]));

  it.each(ALL_DEMO_PROFILES.filter((p) => historicalCashFlow(p)).map((p) => [p.slug, p] as const))("%s: each month's listed income and spending equal the breakdown's", (_s, p) => {
    const h = historicalCashFlow(p)!;
    expect(monthly(p, "income")).toEqual(byMonth(h.incomeByMonth));
    // A card carrying a balance adds its paydown on top of what's listed (the page says so).
    if (!p.accounts.some((a) => a.type === "credit_card" && a.paysInFull === false)) expect(monthly(p, "spending")).toEqual(byMonth(h.spendingByMonth));
  });
});
