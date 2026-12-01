import { describe, expect, it } from "vitest";
import type { Profile, Transaction } from "../types";
import { forecast, nextDueDate } from "./forecast";
import { everydaySpending } from "./spending";

function base(overrides: Partial<Profile> = {}): Profile {
  return {
    slug: "steady",
    name: "Test",
    initials: "T",
    role: "",
    city: "",
    neighborhood: "",
    blurb: "",
    profileType: "steady",
    today: "2026-11-13",
    runwayTargetWeeks: 17,
    rangeConfidence: 80,
    accounts: [
      { id: "chk", institution: "Bank", name: "Checking", mask: "", type: "checking", tier: "operating", balanceCents: 500_000, balanceAsOf: "2026-11-13T00:00:00Z" },
      { id: "card", institution: "Amex", name: "Gold", mask: "", type: "credit_card", tier: "excluded", balanceCents: -88_000, balanceAsOf: "2026-11-13T00:00:00Z", paymentDueDay: 22 },
    ],
    incomeStreams: [],
    recurringBills: [],
    plannedEvents: [],
    spending: { weeklyMeanCents: 0, weeklySdCents: 0 },
    goals: [],
    transactions: [],
    ...overrides,
  };
}

describe("credit cards", () => {
  it("turns what you owe today into one payment out of checking on the due date", () => {
    const f = forecast(base());
    const pay = f.events.find((e) => e.sourceId === "card")!;
    expect(pay).toMatchObject({ kind: "planned", date: { base: "2026-11-22" } });
    expect(pay.amount.base).toBe(-88_000);
    expect(f.weeks[11].endBase).toBe(500_000 - 88_000);
  });

  it("doesn't pay off a card you carry a balance on (that's debt, paid down by a monthly bill)", () => {
    const p = base({ accounts: base().accounts.map((a) => (a.id === "card" ? { ...a, paysInFull: false } : a)) });
    expect(forecast(p).events.some((e) => e.sourceId === "card")).toBe(false);
  });

  it("skips old-style card payment bills once a card is set up, so nothing is counted twice", () => {
    const p = base({ recurringBills: [{ id: "cp", name: "Amex payment", category: "card_payment", cadence: "monthly", dayOfMonth: 22, amountCents: -75_000, amountSpreadCents: 0, essential: true }] });
    expect(forecast(p).events.filter((e) => e.sourceId === "cp")).toHaveLength(0);
    // Without a card account it's still a bill.
    expect(forecast({ ...p, accounts: [p.accounts[0]] }).events.filter((e) => e.sourceId === "cp").length).toBeGreaterThan(0);
  });

  it("finds the next due date, this month or next", () => {
    expect(nextDueDate("2026-11-13", 22)).toBe("2026-11-22");
    expect(nextDueDate("2026-11-13", 5)).toBe("2026-12-05");
    expect(nextDueDate("2026-01-30", 31)).toBe("2026-01-31");
    expect(nextDueDate("2026-02-10", 31)).toBe("2026-02-28");
    expect(nextDueDate("2026-11-13")).toBe("2026-12-04");
  });
});

describe("everyday spending from transactions", () => {
  const tx = (id: string, accountId: string, postedDate: string, amountCents: number, extra: Partial<Transaction> = {}): Transaction => ({ id, accountId, postedDate, amountCents, merchant: id, category: "", ...extra });

  it("counts card and debit purchases once, never the card payment, bills or income", () => {
    const p = base({
      transactions: [
        tx("groceries-card", "card", "2026-11-10", -6_000),
        tx("coffee-debit", "chk", "2026-11-11", -500),
        tx("card-payment", "chk", "2026-11-12", -6_000, { isInternalTransfer: true }), // pays for the groceries: not spending again
        tx("rent", "chk", "2026-11-01", -200_000, { recurringBillId: "rent" }), // forecast as a bill
        tx("paycheck", "chk", "2026-11-06", 250_000),
        tx("refund", "card", "2026-11-08", 1_500), // no $15 purchase in the window to take back: not counted
        tx("too-old", "card", "2026-09-01", -9_999),
      ],
    });
    // $60 + $5 = $65 in 8 weeks; the paycheck on checking is income, not a refund.
    const s = everydaySpending(p, 8);
    expect(s.counted).toBe(2);
    expect(s.weeklyMeanCents).toBe(Math.round(6_500 / 8));
  });
});

describe("cards in Cash Runway, counted once", () => {
  const tx = (id: string, accountId: string, postedDate: string, amountCents: number, extra: Partial<Transaction> = {}): Transaction => ({ id, accountId, postedDate, amountCents, merchant: id, category: "", ...extra });
  const withSpend = (o: Partial<Profile> = {}) => base({ spending: { weeklyMeanCents: 50_000, weeklySdCents: 0 }, ...o });
  // The card's balance was read on Nov 10; checking's is current (Nov 13).
  const staleCard = base().accounts.map((a) => (a.id === "card" ? { ...a, balanceAsOf: "2026-11-10T00:00:00Z" } : a));
  const payEvent = (p: Profile) => forecast(p).events.find((e) => e.sourceId === "card");

  it("subtracts what you owe on a card paid in full from Cash Runway", () => {
    const f = forecast(withSpend());
    expect(f.cardsOwedToday).toBe(88_000);
    expect(f.runway.liquid).toBe(500_000 - 88_000);
    expect(f.runway.weeks).toBeCloseTo(412_000 / 50_000);
  });

  it("counts the balance once: Cash Runway and the due-date payment use the same amount", () => {
    const f = forecast(withSpend());
    expect(-payEvent(withSpend())!.amount.base).toBe(f.cardsOwedToday);
  });

  it("doesn't subtract a card you carry a balance on (that's debt, paid by a monthly bill)", () => {
    const p = withSpend({ accounts: base().accounts.map((a) => (a.id === "card" ? { ...a, paysInFull: false } : a)) });
    expect(forecast(p).cardsOwedToday).toBe(0);
    expect(forecast(p).runway.liquid).toBe(500_000);
  });

  it("takes off a payment the card posted after its balance was read (checking already paid it)", () => {
    const p = withSpend({
      accounts: staleCard,
      transactions: [
        tx("pay-out", "chk", "2026-11-12", -88_000, { merchant: "AMEX EPAYMENT", isInternalTransfer: true }),
        tx("pay-in", "card", "2026-11-12", 88_000, { merchant: "Payment thank you", isInternalTransfer: true }),
      ],
    });
    const f = forecast(p);
    expect(f.cardsOwedToday).toBe(0);
    expect(f.runway.liquid).toBe(500_000);
    expect(payEvent(p)).toBeUndefined();
  });

  it("takes off a payment out of checking the card hasn't posted yet", () => {
    const p = withSpend({ accounts: staleCard, transactions: [tx("pay-out", "chk", "2026-11-12", -88_000, { merchant: "Amex payment" })] });
    expect(forecast(p).cardsOwedToday).toBe(0);
    expect(payEvent(p)).toBeUndefined();
  });

  it("leaves a payment alone that the card's balance already shows", () => {
    const p = withSpend({
      transactions: [
        tx("pay-out", "chk", "2026-11-12", -50_000, { merchant: "Amex payment", isInternalTransfer: true }),
        tx("pay-in", "card", "2026-11-12", 50_000, { merchant: "Payment thank you", isInternalTransfer: true }),
      ],
    });
    // Balance read Nov 13, after the payment: -$880 is what's left.
    expect(forecast(p).cardsOwedToday).toBe(88_000);
  });

  it("pays only the rest after a partial payment", () => {
    const p = withSpend({ accounts: staleCard, transactions: [tx("pay-out", "chk", "2026-11-12", -30_000, { merchant: "Amex payment" })] });
    expect(forecast(p).cardsOwedToday).toBe(58_000);
    expect(payEvent(p)!.amount.base).toBe(-58_000);
  });

  it("never pays a card below zero owed, however much went out", () => {
    const p = withSpend({ accounts: staleCard, transactions: [tx("pay-out", "chk", "2026-11-12", -120_000, { merchant: "Amex payment" })] });
    expect(forecast(p).cardsOwedToday).toBe(0);
  });

  it("ignores a move to savings, even one described as a card payment", () => {
    const accounts = [...staleCard, { id: "sav", institution: "Ally", name: "Savings", mask: "", type: "savings" as const, tier: "reserve" as const, balanceCents: 88_000, balanceAsOf: "2026-11-13T00:00:00Z" }];
    const p = withSpend({
      accounts,
      transactions: [tx("out", "chk", "2026-11-12", -88_000, { merchant: "Credit card payment fund" }), tx("in", "sav", "2026-11-12", 88_000, { merchant: "Transfer" })],
    });
    expect(forecast(p).cardsOwedToday).toBe(88_000);
  });

  it("only pins generic wording on a card when there's one card", () => {
    const two = [...staleCard, { id: "card2", institution: "Chase", name: "Freedom", mask: "", type: "credit_card" as const, tier: "excluded" as const, balanceCents: -40_000, balanceAsOf: "2026-11-10T00:00:00Z", paymentDueDay: 25 }];
    const generic = [tx("out", "chk", "2026-11-12", -40_000, { merchant: "Credit card autopay" })];
    expect(forecast(withSpend({ accounts: two, transactions: generic })).cardsOwedToday).toBe(128_000);
    // Naming the bank pins it.
    const named = [tx("out", "chk", "2026-11-12", -40_000, { merchant: "CHASE CREDIT CRD AUTOPAY" })];
    expect(forecast(withSpend({ accounts: two, transactions: named })).cardsOwedToday).toBe(88_000);
    // One card: generic wording is enough.
    expect(forecast(withSpend({ accounts: staleCard, transactions: generic })).cardsOwedToday).toBe(48_000);
  });

  it("never takes a recurring bill as a card payment, even one worded like it", () => {
    const accounts = staleCard.map((a) => (a.id === "card" ? { ...a, institution: "Chase" } : a));
    const bill = { id: "mtg", name: "Home", category: "housing" as const, cadence: "monthly" as const, dayOfMonth: 12, amountCents: -200_000, amountSpreadCents: 0, essential: true };
    const p = withSpend({ accounts, recurringBills: [bill], transactions: [tx("mtg", "chk", "2026-11-12", -200_000, { merchant: "CHASE PAYMENT", recurringBillId: "mtg" })] });
    expect(forecast(p).cardsOwedToday).toBe(88_000);
    // An old-style "card payment" bill is a card payment.
    const legacy = { ...bill, id: "cp", category: "card_payment" as const, amountCents: -88_000 };
    const q = withSpend({ accounts, recurringBills: [legacy], transactions: [tx("cp", "chk", "2026-11-12", -88_000, { merchant: "CHASE PAYMENT", recurringBillId: "cp" })] });
    expect(forecast(q).cardsOwedToday).toBe(0);
  });

  it("doesn't take a mortgage, loan, ATM or Zelle line at the card's bank as a card payment", () => {
    const accounts = staleCard.map((a) => (a.id === "card" ? { ...a, institution: "Chase" } : a));
    for (const merchant of ["CHASE MORTGAGE PMT", "CHASE AUTO LOAN PAYMENT", "CHASE ATM WITHDRAWAL", "Zelle payment via Chase"]) {
      const p = withSpend({ accounts, transactions: [tx("x", "chk", "2026-11-12", -50_000, { merchant })] });
      expect(forecast(p).cardsOwedToday, merchant).toBe(88_000);
    }
  });

  it("a payment the card posted that typed-in checking doesn't show yet is still owed from checking", () => {
    // Checking typed in Nov 10 (no bank feed); the card (read Nov 13) shows a $300 payment on Nov 12.
    const accounts = base().accounts.map((a) => (a.id === "chk" ? { ...a, balanceAsOf: "2026-11-10T18:00:00Z" } : a.id === "card" ? { ...a, balanceCents: -58_000 } : a));
    const p = withSpend({ accounts, transactions: [tx("in", "card", "2026-11-12", 30_000, { merchant: "Payment thank you" })] });
    expect(forecast(p).cardsOwedToday).toBe(88_000);
    // A refund isn't a payment from checking.
    const r = withSpend({ accounts, transactions: [tx("in", "card", "2026-11-12", 30_000, { merchant: "Amazon refund" })] });
    expect(forecast(r).cardsOwedToday).toBe(58_000);
  });
});

describe("Cash today", () => {
  it("is checking and savings, minus tax savings and what's owed on cards paid in full", () => {
    const accounts = [
      ...base().accounts,
      { id: "sav", institution: "Ally", name: "Savings", mask: "", type: "savings" as const, tier: "reserve" as const, balanceCents: 300_000, balanceAsOf: "2026-11-13T00:00:00Z" },
      { id: "tax", institution: "Marcus", name: "Tax", mask: "", type: "savings" as const, tier: "reserve" as const, balanceCents: 480_000, balanceAsOf: "2026-11-13T00:00:00Z" },
    ];
    const p = base({ accounts, tax: { setAsidePct: 30, receivedThisPeriodCents: 0, periodLabel: "", periodEnd: "2026-12-31", dueDate: "2027-01-15", reserveAccountId: "tax", note: "" } });
    expect(forecast(p).cashToday).toBe(500_000 + 300_000 - 88_000);
  });
});
