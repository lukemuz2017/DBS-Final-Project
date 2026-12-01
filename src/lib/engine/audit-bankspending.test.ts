import { describe, expect, it } from "vitest";
import { addDays } from "../format";
import type { Profile, RecurringBill, Transaction } from "../types";
import { billPayments, everydaySpending, withBankSpending } from "./spending";

// Money-auditor round (Dec 1): everyday spending worked out from bank data
// (bankSpending / withBankSpending / billPayments). Each test states what should happen.

const TODAY = "2026-12-01";

function base(overrides: Partial<Profile> = {}): Profile {
  return {
    slug: "me", name: "Test", initials: "T", role: "", city: "", neighborhood: "", blurb: "",
    profileType: "freelance", today: TODAY, runwayTargetWeeks: 17, rangeConfidence: 80,
    accounts: [
      { id: "chk", institution: "Bank", name: "Checking", mask: "", type: "checking", tier: "operating", balanceCents: 500_000, balanceAsOf: `${TODAY}T00:00:00Z`, connectionId: "c1" },
      { id: "card", institution: "Amex", name: "Gold", mask: "", type: "credit_card", tier: "excluded", balanceCents: 0, balanceAsOf: `${TODAY}T00:00:00Z`, paysInFull: true, connectionId: "c2" },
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

/** `cents` of purchases on `accountId` every week for `weeks` weeks, the newest yesterday. */
const weekly = (prefix: string, accountId: string, weeks: number, cents: number) =>
  Array.from({ length: weeks }, (_, i) => tx(`${prefix}${i}`, accountId, addDays(TODAY, -1 - 7 * i), -cents));

describe("audit: bill recognition in bank data", () => {
  it("a weekly bill is recognized once per week, not every bill-sized purchase near its day", () => {
    // Sitter $60 every Tuesday. In the week of Nov 17 she's paid on Tuesday, and there are
    // also $62 (Mon) and $58 (Wed) grocery runs. Only one of the three is the bill; the
    // other two are everyday spending. The "once per cycle" guard is `cycle - 8`, which is
    // -1 for weekly bills, so it never applies and all three are swallowed as the bill:
    // $120 of real spending disappears from the forecast.
    const sitter: RecurringBill = { id: "sitter", name: "Sitter", category: "health", cadence: "weekly", amountCents: -6_000, amountSpreadCents: 0, firstDate: "2026-11-03", essential: false };
    const p = base({
      recurringBills: [sitter],
      transactions: [tx("groc-mon", "card", "2026-11-16", -6_200), tx("sitter", "chk", "2026-11-17", -6_000), tx("groc-wed", "card", "2026-11-18", -5_800)],
    });
    expect(billPayments(p).size).toBe(1);
  });

  it("a bimonthly bill isn't matched in its off month (which would leave the real payment double-counted)", () => {
    // Water bill every two months on the 10th (Sep, Nov, Jan). A $290 purchase on Oct 9 is
    // not the bill (none is due in October), but it matches by day of month and, with
    // September outside the loaded window, it's taken as the bill. Then the real Nov 10
    // payment is blocked as "same cycle" and counts as everyday spending while the forecast
    // also schedules the bill: counted twice.
    const water: RecurringBill = { id: "water", name: "Water", category: "utilities", cadence: "bimonthly", amountCents: -30_000, amountSpreadCents: 0, dayOfMonth: 10, firstDate: "2026-09-10", essential: true };
    const p = base({
      recurringBills: [water],
      transactions: [tx("oct-buy", "chk", "2026-10-09", -29_000), tx("nov-bill", "chk", "2026-11-10", -30_000)],
    });
    expect([...billPayments(p)]).toEqual(["nov-bill"]);
  });

  it("a recurring transfer to an unconnected savings account isn't everyday spending", () => {
    // $500 to savings on the 1st, entered as a recurring transfer (toAccountId): the forecast
    // already takes it out of checking. The savings account is hand-entered, so the bank row
    // can't be paired and isn't marked internal. billPayments skips "transfer" bills, so the
    // row lands in everyday spending too: the same $500 counted twice (and a transfer
    // counted as spending).
    const save: RecurringBill = { id: "save", name: "To savings", category: "transfer", cadence: "monthly", amountCents: -50_000, amountSpreadCents: 0, dayOfMonth: 1, toAccountId: "ally", essential: false };
    const p = base({
      accounts: [
        ...base().accounts,
        { id: "ally", institution: "Ally", name: "Savings", mask: "", type: "savings", tier: "reserve", balanceCents: 900_000, balanceAsOf: `${TODAY}T00:00:00Z` },
      ],
      recurringBills: [save],
      transactions: [...weekly("g", "card", 8, 10_000), tx("xfer", "chk", "2026-11-01", -50_000, { merchant: "Online transfer to Ally", category: "Transfer out" })],
    });
    expect(everydaySpending(p, 8).weeklyMeanCents).toBe(10_000);
  });
});

describe("audit: what counts as everyday spending", () => {
  it("a card refund reduces spending, as it does in the historical Monthly cash flow", () => {
    // $800 jacket bought and returned. Net spending is just the $100/week of groceries.
    // everydaySpending skips every positive row, so the jacket counts as $100/week for the
    // whole forecast; historicalCashFlow nets the refund, so the two views disagree.
    const p = base({
      transactions: [...weekly("g", "card", 8, 10_000), tx("jacket", "card", "2026-11-20", -80_000), tx("refund", "card", "2026-11-24", 80_000, { category: "Shopping" })],
    });
    expect(everydaySpending(p, 8).weeklyMeanCents).toBe(10_000);
  });

  it("a one-off the user already planned isn't spread over every future week", () => {
    // The user entered a $2,400 laptop as a one-off plan on Nov 20 and bought it that day.
    // Counting it in the weekly average forecasts another $300 every week ($3,600 over the
    // 12 weeks) for a purchase that won't recur. Like bills, a bank row that is a planned
    // one-off should stay out of everyday spending.
    const p = base({
      plannedEvents: [{ id: "laptop", name: "Laptop", kind: "purchase", amountCents: -240_000, dueDate: "2026-11-20" }],
      transactions: [...weekly("g", "card", 8, 10_000), tx("laptop", "card", "2026-11-20", -240_000)],
    });
    expect(everydaySpending(p, 8).weeklyMeanCents).toBe(10_000);
  });
});

describe("audit: enough history on every account spent from", () => {
  it("a hand-entered card's purchases aren't lost when only checking is connected", () => {
    // Checking is connected (8 weeks: $50/week of debit purchases and a $400 card payment
    // every 4 weeks, marked internal as Plaid's CREDIT_CARD_PAYMENT). The card is entered by
    // hand, so its $100/week of purchases never appear. Real spending is $150/week (the
    // typed amount), but the bank figure replaces it with $50/week: $1,200 over the 12
    // weeks the forecast never subtracts. With a spend account lacking bank data, keep the
    // typed amount (or count what's paid to the card).
    const accounts = base().accounts.map((a) => (a.id === "card" ? { ...a, connectionId: undefined } : a));
    const p = base({
      accounts,
      transactions: [
        ...weekly("d", "chk", 8, 5_000),
        tx("pay1", "chk", "2026-11-25", -40_000, { isInternalTransfer: true, category: "Card payment" }),
        tx("pay2", "chk", "2026-10-28", -40_000, { isInternalTransfer: true, category: "Card payment" }),
      ],
    });
    expect(withBankSpending(p).spending.weeklyMeanCents).toBe(15_000);
  });

  it("a card connected two weeks ago isn't averaged over checking's eight weeks", () => {
    // Checking has 8 weeks of $50/week; the card (connected later) has only its last 2 weeks
    // of $100/week. bankSpending picks the window from the earliest row on ANY spend account,
    // so the card's $200 is spread over 8 weeks ($25/week) and the result is $75/week
    // instead of $150. Each account should only count over the weeks it has data (or the
    // typed amount should stay until every account has 4 weeks).
    const p = base({ transactions: [...weekly("d", "chk", 9, 5_000), ...weekly("c", "card", 2, 10_000)] });
    expect(withBankSpending(p).spending.weeklyMeanCents).toBe(15_000);
  });
});
