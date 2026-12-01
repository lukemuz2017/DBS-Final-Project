import { describe, expect, it } from "vitest";
import { addDays } from "../format";
import type { Profile, RecurringBill, Transaction } from "../types";
import { bankSpending, billPayments, everydaySpending, spentThisWeek, weekStart, withBankSpending } from "./spending";

// Everyday spending from bank data replaces the typed-in amount once there's enough history.
// Bank rows never say which bill they are, so bills are recognized by amount and due day.

const TODAY = "2026-12-01";

function base(overrides: Partial<Profile> = {}): Profile {
  return {
    slug: "me", name: "Test", initials: "T", role: "", city: "", neighborhood: "", blurb: "",
    profileType: "freelance", today: TODAY, runwayTargetWeeks: 17, rangeConfidence: 80,
    accounts: [
      { id: "chk", institution: "Bank", name: "Checking", mask: "", type: "checking", tier: "operating", balanceCents: 500_000, balanceAsOf: `${TODAY}T00:00:00Z`, connectionId: "c1" },
      { id: "card", institution: "Amex", name: "Gold", mask: "", type: "credit_card", tier: "excluded", balanceCents: 0, balanceAsOf: `${TODAY}T00:00:00Z`, paysInFull: true, connectionId: "c1" },
      { id: "sav", institution: "Bank", name: "Savings", mask: "", type: "savings", tier: "reserve", balanceCents: 900_000, balanceAsOf: `${TODAY}T00:00:00Z`, connectionId: "c1" },
    ],
    incomeStreams: [], recurringBills: [], plannedEvents: [],
    spending: { weeklyMeanCents: 15_000, weeklySdCents: 4_500 }, // typed in at setup
    goals: [], transactions: [],
    ...overrides,
  };
}

const tx = (id: string, accountId: string, postedDate: string, amountCents: number, extra: Partial<Transaction> = {}): Transaction => ({
  id, accountId, postedDate, amountCents, merchant: id, category: "", ...extra,
});

const rent: RecurringBill = { id: "rent", name: "Rent", category: "housing", cadence: "monthly", amountCents: -200_000, amountSpreadCents: 0, dayOfMonth: 1, essential: true };
const phone: RecurringBill = { id: "phone", name: "Phone", category: "phone", cadence: "monthly", amountCents: -8_000, amountSpreadCents: 1_000, dayOfMonth: 15, essential: true };

/** $100 of groceries on the card every week for `weeks` weeks, the newest yesterday. */
const weeklyGroceries = (weeks: number) => Array.from({ length: weeks }, (_, i) => tx(`g${i}`, "card", addDays(TODAY, -1 - 7 * i), -10_000));

describe("bill payments in bank data", () => {
  it("recognizes a bill by amount and due day, once per cycle", () => {
    const p = base({
      recurringBills: [rent, phone],
      transactions: [
        tx("rent-nov", "chk", "2026-11-02", -200_000), // a day late
        tx("rent-oct", "chk", "2026-10-01", -200_000),
        tx("phone-nov", "card", "2026-11-14", -8_450), // within its range
        tx("phone-dup", "card", "2026-11-16", -8_800), // same due day, further from the bill: a purchase
        tx("big-buy", "chk", "2026-11-20", -200_000), // rent-sized but nowhere near the 1st
        tx("small", "chk", "2026-11-01", -2_000), // on the 1st but not rent-sized
        tx("to-savings", "chk", "2026-11-01", -200_000, { isInternalTransfer: true }),
      ],
    });
    expect([...billPayments(p)].sort()).toEqual(["phone-nov", "rent-nov", "rent-oct"]);
  });

  it("handles a due day past the end of a short month and weekly bills", () => {
    const eom: RecurringBill = { ...rent, id: "eom", dayOfMonth: 31 };
    const weekly: RecurringBill = { id: "sitter", name: "Sitter", category: "health", cadence: "weekly", amountCents: -6_000, amountSpreadCents: 0, firstDate: "2026-11-03", essential: false };
    const p = base({
      recurringBills: [eom, weekly],
      transactions: [tx("feb", "chk", "2026-11-30", -200_000), tx("w1", "chk", "2026-11-10", -6_000), tx("w2", "chk", "2026-11-17", -6_000), tx("off", "chk", "2026-11-13", -6_000)],
    });
    expect([...billPayments(p)].sort()).toEqual(["feb", "w1", "w2"]);
  });

  it("leaves bills and estimated tax out of everyday spending", () => {
    const groceries = weeklyGroceries(8);
    const p = base({
      recurringBills: [rent],
      transactions: [...groceries, tx("rent-nov", "chk", "2026-11-01", -200_000), tx("irs", "chk", "2026-11-16", -300_000, { merchant: "IRS USATAXPYMT", category: "Government & taxes: tax payment" })],
    });
    expect(everydaySpending(p, 8).weeklyMeanCents).toBe(10_000);
    // Guard: the same rent payment, with no bill to match, would count.
    expect(everydaySpending({ ...p, recurringBills: [] }, 8).weeklyMeanCents).toBe(10_000 + 200_000 / 8);
  });
});

describe("everyday spending from the bank replaces the typed-in amount", () => {
  it("waits for four weeks of history on checking or a card", () => {
    expect(bankSpending(base({ transactions: weeklyGroceries(3) }))).toBeNull();
    expect(withBankSpending(base({ transactions: weeklyGroceries(3) })).spending.weeklyMeanCents).toBe(15_000);
    // Savings history doesn't count toward it.
    expect(bankSpending(base({ transactions: [tx("int", "sav", addDays(TODAY, -60), 500), ...weeklyGroceries(2)] }))).toBeNull();
  });

  it("averages over the weeks there are, up to eight", () => {
    // Four and a bit weeks of history: four weeks of $100, not eight weeks of $50.
    const four = bankSpending(base({ transactions: weeklyGroceries(5) }));
    expect(four).toMatchObject({ weeks: 4, weeklyMeanCents: 10_000 });
    const many = bankSpending(base({ transactions: weeklyGroceries(12) }));
    expect(many).toMatchObject({ weeks: 8, weeklyMeanCents: 10_000 });
  });

  it("uses the bank figure in the forecast and marks where it came from", () => {
    const p = withBankSpending(base({ transactions: weeklyGroceries(9) }));
    expect(p.spending).toEqual({ weeklyMeanCents: 10_000, weeklySdCents: 0 });
    expect(p.spendingFromBank).toEqual({ weeks: 8 });
  });

  it("never counts a card purchase and its card payment twice", () => {
    // Coffee on checking every week too, so checking has its own eight weeks of history.
    const purchases = [...weeklyGroceries(9), ...weeklyGroceries(9).map((t) => ({ ...t, id: `c-${t.id}`, accountId: "chk", amountCents: -1_500 }))];
    const payments = [tx("pay-out", "chk", "2026-11-20", -40_000, { isInternalTransfer: true }), tx("pay-in", "card", "2026-11-20", 40_000, { isInternalTransfer: true })];
    expect(bankSpending(base({ transactions: [...purchases, ...payments] }))).toEqual(bankSpending(base({ transactions: purchases })));
  });
});

describe("spent this week (the Safe to spend card)", () => {
  // TODAY is Tuesday, Dec 1, 2026: the week started Monday, Nov 30.
  it("starts the week on Monday", () => {
    expect(weekStart("2026-12-01")).toBe("2026-11-30");
    expect(weekStart("2026-11-30")).toBe("2026-11-30");
    expect(weekStart("2026-12-06")).toBe("2026-11-30"); // Sunday
    expect(weekStart("2026-11-13")).toBe("2026-11-09"); // the demo's Friday
  });

  it("counts this week's everyday spending the way the weekly average does", () => {
    const p = base({
      recurringBills: [{ id: "rent", name: "Rent", category: "housing", cadence: "monthly", amountCents: -200_000, amountSpreadCents: 0, dayOfMonth: 1, essential: true }],
      transactions: [
        tx("sun", "card", "2026-11-29", -9_000), // last week
        tx("mon", "card", "2026-11-30", -4_000),
        tx("tue", "chk", "2026-12-01", -1_500),
        tx("rent", "chk", "2026-12-01", -200_000), // a bill: forecast on its own
        tx("xfer", "chk", "2026-11-30", -50_000, { isInternalTransfer: true }),
        tx("pay", "chk", "2026-11-30", 120_000, { category: "Income" }), // income, not a refund
        tx("buy", "card", "2026-11-30", -3_000),
        tx("buy-back", "card", "2026-12-01", 3_000), // returned this week
        tx("later", "card", "2026-12-02", -7_000), // after today
      ],
    });
    expect(spentThisWeek(p)).toEqual({ cents: 5_500, from: "2026-11-30" });
  });
});
