import { describe, expect, it } from "vitest";
import { addDays } from "../format";
import { ALL_DEMO_PROFILES } from "../demo";
import type { Profile, RecurringBill, Transaction } from "../types";
import { classifyTransaction, everydaySpending, historicalCashFlow } from "./spending";

// Money-auditor round 2 (Dec 1, fair day): the rewritten bank-spending rules in
// spending.ts, and the new gig persona (Sam, slug "gig") with his Plaid snapshot.
// Each test states what should happen and why.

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
    spending: { weeklyMeanCents: 15_000, weeklySdCents: 4_500 },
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

describe("audit round 2: refunds in bank-based everyday spending", () => {
  it("returning a planned one-off doesn't cut everyday spending (its purchase was never counted)", () => {
    // The $2,400 laptop is a one-off plan: its purchase on Nov 20 is recognized and left out
    // of everyday spending. It goes back on Nov 27 and the card refund is netted against
    // everyday spending, so a purchase that was never counted is taken back: the weekly
    // average drops from $100 to $0 and the forecast loses $1,200 of real groceries over
    // 12 weeks. A refund of a purchase left out should be left out too.
    const p = base({
      plannedEvents: [{ id: "laptop", name: "Laptop", kind: "purchase", amountCents: -240_000, dueDate: "2026-11-20" }],
      transactions: [...weekly("g", "card", 8, 10_000), tx("laptop", "card", "2026-11-20", -240_000), tx("laptop-back", "card", "2026-11-27", 240_000, { category: "Shopping" })],
    });
    expect(everydaySpending(p, 8).weeklyMeanCents).toBe(10_000);
  });

  it("a refund for something bought before the averaging window doesn't lower future spending", () => {
    // $800 coat bought Sep 20 (outside the 8-week window, and outside the 60 days the
    // signed-in app even loads), returned Nov 24. The window has the refund but not the
    // purchase, so $100 a week of real groceries nets to $0 and the 12-week forecast is
    // $1,200 too rosy. A refund should only offset purchases inside the window.
    const p = base({
      transactions: [...weekly("g", "card", 8, 10_000), tx("coat", "card", "2026-09-20", -80_000), tx("coat-back", "card", "2026-11-24", 80_000, { category: "Shopping" })],
    });
    expect(everydaySpending(p, 8).weeklyMeanCents).toBe(10_000);
  });
});

describe("audit round 2: bills paid by internal transfer", () => {
  it("a recurring transfer to a connected savings account doesn't swallow a purchase of the same size", () => {
    // $500 to (connected) savings on the 1st: the bank row is paired and marked internal,
    // so it's never a candidate. billPayments still looks for a ~$500 non-transfer row
    // near the 1st and takes the $480 TV bought on Nov 2 as "the transfer": real spending
    // ($60 a week over 8 weeks) disappears. A bill whose payment is an internal transfer
    // (a recurring transfer to a connected account, a card paydown) shouldn't match purchases.
    const save: RecurringBill = { id: "save", name: "To savings", category: "transfer", cadence: "monthly", amountCents: -50_000, amountSpreadCents: 0, dayOfMonth: 1, toAccountId: "sav", essential: false };
    const p = base({
      accounts: [
        ...base().accounts,
        { id: "sav", institution: "Ally", name: "Savings", mask: "", type: "savings", tier: "reserve", balanceCents: 900_000, balanceAsOf: `${TODAY}T00:00:00Z`, connectionId: "c3" },
      ],
      recurringBills: [save],
      transactions: [
        ...weekly("g", "card", 8, 10_000),
        tx("xfer-out", "chk", "2026-11-01", -50_000, { isInternalTransfer: true, category: "Transfer out" }),
        tx("xfer-in", "sav", "2026-11-01", 50_000, { isInternalTransfer: true, category: "Transfer in" }),
        tx("tv", "card", "2026-11-02", -48_000, { category: "Electronics" }),
      ],
    });
    expect(everydaySpending(p, 8).weeklyMeanCents).toBe(16_000);
  });

  it("a card paydown bill doesn't swallow an ordinary purchase near its due day", () => {
    // Card carrying a balance, $75 paydown bill on the 26th (the actual card payment is an
    // internal transfer). A $78 grocery run on Nov 25 is taken as the paydown and dropped.
    const paydown: RecurringBill = { id: "paydown", name: "Card paydown", category: "debt", cadence: "monthly", amountCents: -7_500, amountSpreadCents: 0, dayOfMonth: 26, essential: true };
    const accounts = base().accounts.map((a) => (a.id === "card" ? { ...a, paysInFull: false, balanceCents: -300_000 } : a));
    const p = base({
      accounts,
      recurringBills: [paydown],
      transactions: [
        ...weekly("g", "chk", 8, 10_000),
        tx("cardpay", "chk", "2026-11-26", -25_000, { isInternalTransfer: true, category: "Card payment" }),
        tx("cardpay-in", "card", "2026-11-26", 25_000, { isInternalTransfer: true, category: "Payment" }),
        tx("groceries", "card", "2026-11-25", -7_800, { category: "Groceries" }),
      ],
    });
    // Groceries ($800 + $78) over 8 weeks.
    expect(everydaySpending(p, 8).weeklyMeanCents).toBe(Math.round(87_800 / 8));
  });
});

describe("audit round 2: Sam (gig) demo data", () => {
  const sam = ALL_DEMO_PROFILES.find((p) => p.slug === "gig")!;

  it("card payments land on the card in the Plaid snapshot, not in tax savings", () => {
    // The seed script finds a transfer's other side by institution name: "Capital One
    // payment" matches the first Capital One account in the list, which is 360 Tax savings,
    // not the Quicksilver card. So the snapshot shows ~$1,365 of card payments (and the
    // Oct 20 / Aug 18 emergency-fund transfers) arriving in tax savings and nothing paid
    // on the card. Every card payment out of checking should have its credit on the card.
    const cardPayments = sam.transactions.filter((t) => t.accountId === "g-chk" && t.isInternalTransfer && /capital one payment/i.test(t.merchant));
    expect(cardPayments.length).toBeGreaterThan(0);
    const missing = cardPayments.filter((t) => !sam.transactions.some((u) => u.accountId === "g-card" && u.postedDate === t.postedDate && u.amountCents === -t.amountCents));
    expect(missing.map((t) => t.postedDate)).toEqual([]);
  });

  it("transfers to the emergency fund land in the emergency fund, not tax savings", () => {
    const toSavings = sam.transactions.filter((t) => t.accountId === "g-chk" && t.isInternalTransfer && /360 savings/i.test(t.merchant));
    expect(toSavings.length).toBeGreaterThan(0);
    const missing = toSavings.filter((t) => !sam.transactions.some((u) => u.accountId === "g-sav" && u.postedDate === t.postedDate && u.amountCents === -t.amountCents));
    expect(missing.map((t) => t.postedDate)).toEqual([]);
  });

  it("historical Monthly cash flow counts what Sam paid down on his card", () => {
    // Sam's card carries a balance: checking paid the card $1,365 over the window while he
    // bought $623 on it, so ~$742 went to paying down the debt. The design says that's
    // "Card paydown" spending. Because the payment credits are missing from the card (see
    // above), historicalCashFlow sees only purchases on the card and drops the paydown:
    // ~$124 a month of money out of checking that appears nowhere.
    const h = historicalCashFlow(sam)!;
    const from = h.from;
    const inWin = sam.transactions.filter((t) => t.postedDate >= from && t.postedDate <= sam.today);
    const ordinary = inWin.filter((t) => classifyTransaction(sam, t) === "spending").reduce((s, t) => s - t.amountCents, 0);
    const paidToCard = inWin.filter((t) => t.accountId === "g-chk" && t.isInternalTransfer && /capital one payment/i.test(t.merchant)).reduce((s, t) => s - t.amountCents, 0);
    const bought = inWin.filter((t) => t.accountId === "g-card" && !t.isInternalTransfer).reduce((s, t) => s - t.amountCents, 0);
    const paydown = Math.max(0, paidToCard - bought);
    expect(paydown).toBeGreaterThan(0);
    const spent = h.spendingByMonth.reduce((s, m) => s + m.cents, 0);
    expect(spent).toBe(ordinary + paydown);
  });

  it("untaxed income received this tax period is at least what his bank shows since Sep 1", () => {
    // Tax card: "received this period" is typed as $7,200, but his checking shows $8,265 of
    // DoorDash, Instacart (Maplebear) and Venmo edit deposits since Sep 1. The Jan 15
    // estimate ($2,100) is then about $160 short (15% of $1,065), and the shortfall lands
    // on checking on the due date. The persona's typed figure should match its own history.
    const periodStart = "2026-09-01";
    const deposits = sam.transactions
      .filter((t) => t.postedDate >= periodStart && t.postedDate <= sam.today && classifyTransaction(sam, t) === "income")
      .reduce((s, t) => s + t.amountCents, 0);
    expect(sam.tax!.receivedThisPeriodCents).toBeGreaterThanOrEqual(deposits);
  });
});
