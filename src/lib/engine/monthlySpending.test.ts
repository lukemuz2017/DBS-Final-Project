// The "Monthly spending" card: bills, debt payments and other expenses per month.
import { describe, expect, it } from "vitest";
import { steady } from "../demo/steady";
import type { Profile, RecurringBill } from "../types";
import { monthlySpending } from "./spending";

const bill = (b: Partial<RecurringBill> & Pick<RecurringBill, "id" | "category" | "cadence" | "amountCents">): RecurringBill => ({
  name: b.id, amountSpreadCents: 0, essential: true, dayOfMonth: 1, ...b,
});

const base: Profile = { ...steady, recurringBills: [], spending: { weeklyMeanCents: 12_000, weeklySdCents: 0 } };

describe("monthly spending", () => {
  it("turns each cadence into a monthly amount and splits out debt", () => {
    const p: Profile = {
      ...base,
      recurringBills: [
        bill({ id: "rent", category: "housing", cadence: "monthly", amountCents: -200_000 }),
        bill({ id: "power", category: "utilities", cadence: "bimonthly", amountCents: -11_000 }),
        bill({ id: "class", category: "subscriptions", cadence: "weekly", amountCents: -1_200 }),
        bill({ id: "car", category: "debt", cadence: "biweekly", amountCents: -18_000 }),
      ],
    };
    const m = monthlySpending(p);
    expect(m.billsCents).toBe(200_000 + 5_500 + 5_200); // 1,200 × 52 / 12
    expect(m.debtCents).toBe(39_000); // 18,000 × 26 / 12
    expect(m.otherCents).toBe(52_000); // 12,000 × 52 / 12
    expect(m.totalCents).toBe(m.billsCents + m.debtCents + m.otherCents);
    expect(m.items[0].id).toBe("rent");
  });

  it("leaves out transfers to savings and card payments when the card is an account", () => {
    const p: Profile = {
      ...base,
      recurringBills: [
        bill({ id: "save", category: "transfer", cadence: "biweekly", amountCents: -20_000, toAccountId: "o-sav" }),
        bill({ id: "cardpay", category: "card_payment", cadence: "monthly", amountCents: -50_000 }),
        bill({ id: "rent", category: "housing", cadence: "monthly", amountCents: -100_000 }),
      ],
    };
    const m = monthlySpending(p);
    expect(m.items.map((i) => i.id)).toEqual(["rent"]);
    expect(m.billsCents + m.debtCents).toBe(100_000);
  });

  it("Sam: about $2,505 of bills, $925 of debt payments", () => {
    const m = monthlySpending(steady);
    expect(m.billsCents).toBe(250_500);
    expect(m.debtCents).toBe(92_500);
  });
});

describe("monthly cash flow", () => {
  it("Sam: 12 weeks of income and one-offs as an average month", async () => {
    const { monthlyCashFlow } = await import("./spending");
    const m = monthlyCashFlow(steady);
    // Six $2,350 paychecks + the $600 editing job in the next 84 days; no tax set-aside (withheld).
    expect(m.taxSetAsideCents).toBe(0);
    expect(m.incomeCents).toBe(Math.round((1_470_000 * 365.25) / 12 / 84));
    // Gifts, flight, DMV: $1,295 in 84 days.
    expect(m.oneOffCents).toBe(Math.round((-129_500 * 365.25) / 12 / 84));
    expect(m.surplusCents).toBe(m.incomeCents - m.spending.totalCents + m.oneOffCents);
  });

  it("takes the tax set-aside off untaxed income", async () => {
    const { monthlyCashFlow } = await import("./spending");
    const { freelance } = await import("../demo/freelance");
    const withTax = monthlyCashFlow(freelance);
    const noTax = monthlyCashFlow({ ...freelance, tax: undefined });
    expect(withTax.taxSetAsideCents).toBeGreaterThan(0);
    expect(Math.abs(noTax.incomeCents - withTax.incomeCents - withTax.taxSetAsideCents)).toBeLessThanOrEqual(1);
  });
});
