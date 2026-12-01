// Money audit: Monthly cash flow (projected + historical) and retirement contributed-this-year.
// Each "FINDING" test fails on the code it was written against and states the expected
// behaviour. "GUARD" tests pass and pin behaviour that held up under attack.

import { describe, expect, it } from "vitest";
import { ALL_DEMO_PROFILES } from "../demo";
import { freelance } from "../demo/freelance";
import { steady } from "../demo/steady";
import { addDays } from "../format";
import { gotPaid, tickStep } from "../paydays";
import type { Profile, Transaction } from "../types";
import { HORIZON_WEEKS } from "./forecast";
import { contributedThisYear, retirementPlan, windfallSplits } from "./plan";
import { historicalCashFlow, monthlyCashFlow } from "./spending";

let n = 0;
const tx = (accountId: string, postedDate: string, amountCents: number, category = "Other", extra: Partial<Transaction> = {}): Transaction => ({
  id: `ac${n++}`, accountId, postedDate, amountCents, merchant: category, category, ...extra,
});
const MONTH = (cents: number, days = 182) => Math.round((cents * 365.25) / 12 / days);
const PROJ_DAYS = HORIZON_WEEKS * 7;
const jordanPlaid = ALL_DEMO_PROFILES.find((p) => p.slug === freelance.slug)!;

describe("audit: projected monthly cash flow", () => {
  // FINDING (high). The card statement owed today on a card paid in full is money already
  // spent: Cash today and Cash Runway already subtract it (design decision Nov 27), and the
  // purchases behind it are part of the everyday-spending average. monthlyCashFlow picks up
  // the forecast's due-date card payment (kind "planned") as a "One-off plan", so Jordan's
  // average month carries his $880 Amex balance a second time (about $320/mo of extra
  // "spending" and a deficit that much deeper). One-off plans should be the user's planned
  // events only.
  it("FINDING: the card balance owed is not counted again as a one-off plan (Jordan)", () => {
    const p = jordanPlaid;
    const end = addDays(p.today, PROJ_DAYS);
    const planned = p.plannedEvents.filter((e) => e.kind !== "tax_payment" && e.dueDate > p.today && e.dueDate <= end).reduce((s, e) => s + e.amountCents, 0);
    const m = monthlyCashFlow(p);
    expect(m.oneOffCents).toBe(Math.round((planned * 365.25) / 12 / PROJ_DAYS));
  });

  // FINDING (low). A planned "income_one_off" (a bonus, a one-time job) is money in, but it
  // lands in oneOffCents, and the card shows Spending = bills − one-offs: the Income tile
  // leaves it out and the Spending tile drops by it (it can go below the bills, or negative)
  // with a negative "One-off plans" row. The surplus is right; the direction isn't. Expected:
  // a positive one-off income counts as income, and one-offs (money out) stay spending.
  it("FINDING: a one-off income counts as income, not as negative spending", () => {
    const due = addDays(steady.today, 20);
    const base = monthlyCashFlow(steady);
    const p: Profile = { ...steady, plannedEvents: [...steady.plannedEvents, { id: "bonus", name: "Year-end bonus", kind: "income_one_off", amountCents: 300_000, dueDate: due }] };
    const m = monthlyCashFlow(p);
    expect(m.oneOffCents).toBe(base.oneOffCents);
    // ±1 cent: the income total and this one-off are rounded separately.
    expect(Math.abs(m.incomeCents - base.incomeCents - Math.round((300_000 * 365.25) / 12 / PROJ_DAYS))).toBeLessThanOrEqual(1);
  });

  // GUARD. A payment that already landed is in the balance; it must leave projected income
  // (and its tax set-aside), not be averaged in again.
  it("GUARD: a received payment leaves projected income", () => {
    const w = windfallSplits(freelance).find((x) => x.key && !x.receipt)!;
    const before = monthlyCashFlow(freelance);
    const landed = gotPaid(freelance, w, w.amountCents, freelance.today, w.event.sourceName ?? w.event.label);
    const after = monthlyCashFlow(landed);
    const gross = before.incomeCents + before.taxSetAsideCents - (after.incomeCents + after.taxSetAsideCents);
    expect(Math.abs(gross - Math.round((w.amountCents * 365.25) / 12 / PROJ_DAYS))).toBeLessThanOrEqual(2);
  });

  // GUARD. The estimated-tax payment (a tax_payment plan or the computed estimate) is not
  // subtracted on top of the set-aside it is paid from.
  it("GUARD: a tax payment isn't a one-off on top of the tax set-aside", () => {
    const p: Profile = { ...freelance, plannedEvents: [...freelance.plannedEvents, { id: "q4", name: "Q4 estimated tax", kind: "tax_payment", amountCents: -400_000, dueDate: "2027-01-15" }] };
    expect(monthlyCashFlow(p).oneOffCents).toBe(monthlyCashFlow(freelance).oneOffCents);
    expect(monthlyCashFlow(p).taxSetAsideCents).toBe(monthlyCashFlow(freelance).taxSetAsideCents);
  });
});

describe("audit: historical monthly cash flow", () => {
  const jordanWith = (transactions: Transaction[]): Profile => ({ ...freelance, transactions });
  const samWith = (transactions: Transaction[]): Profile => ({ ...steady, transactions });

  // FINDING (medium). The Payday Plan's own path: each client payment's tax share moves to
  // tax savings (an internal transfer, rightly not spending) and the estimated tax is paid
  // FROM tax savings (design: tax savings pays estimated tax first). historicalCashFlow only
  // reads operating accounts and cards, so that tax payment is never seen: income is shown
  // before tax and the surplus is overstated by the whole tax bill. The same payment from
  // checking is taken off income. Expected: tax paid from the tax savings account counts too.
  it("FINDING: estimated tax paid from tax savings comes off income", () => {
    const p = jordanWith([
      tx("f-chk", "2026-05-16", 900_000, "Client payment"),
      tx("f-chk", "2026-05-21", -270_000, "Transfer", { isInternalTransfer: true }),
      tx("f-tax", "2026-05-21", 270_000, "Transfer in", { isInternalTransfer: true }),
      tx("f-tax", "2026-06-15", -270_000, "Government & taxes"),
    ]);
    const h = historicalCashFlow(p)!;
    expect(h.taxPaidCents).toBe(MONTH(270_000));
    expect(h.incomeCents).toBe(MONTH(630_000));
  });

  // FINDING (medium). "Not income" (ignoreDeposit: a refund, a reimbursement, money from a
  // friend) is the user telling Runway a deposit isn't income. historicalCashFlow still
  // counts it as income. Expected: ignored deposits are left out of income.
  it("FINDING: a deposit marked Not income isn't income", () => {
    const friend = tx("o-chk", "2026-10-02", 80_000, "Transfer in", { merchant: "Zelle: roommate" });
    const p: Profile = { ...samWith([tx("o-chk", "2026-05-16", 500_000, "Income"), friend]), ignoredDeposits: [friend.id] };
    expect(historicalCashFlow(p)!.incomeCents).toBe(MONTH(500_000));
  });

  // FINDING (medium). Sam's Capital One carries a balance (paysInFull: false). Each payment is
  // purchases + paydown; the projected view counts the paydown as a "Debt payment" ($250/mo
  // bill) and historical counts loan payments (car, Nelnet) as spending, but the card payment
  // is dropped whole as an internal transfer, so the paydown leaves checking and is counted
  // nowhere: historical spending is about $220/mo low for Sam. Expected: on a card that
  // carries a balance, what's paid beyond the purchases counts as a debt payment.
  it("FINDING: paydown on a card carrying a balance counts as spending", () => {
    const p = samWith([
      tx("o-chk", "2026-05-16", 500_000, "Income"),
      tx("o-card", "2026-06-03", -40_000, "Shopping"),
      tx("o-chk", "2026-06-26", -65_000, "Card payment", { isInternalTransfer: true }),
      tx("o-card", "2026-06-26", 65_000, "Card payment", { isInternalTransfer: true }),
    ]);
    expect(historicalCashFlow(p)!.spendingCents).toBe(MONTH(65_000));
  });

  // FINDING (low). /tax/i on the category treats Plaid's whole "Government & taxes" label
  // (GOVERNMENT_AND_NON_PROFIT: charity donations, DMV fees, passport fees) as estimated tax
  // paid. Sam pays no estimated tax (taxes withheld), yet a $100 donation shows as
  // "Estimated tax paid" and comes off income instead of being spending.
  it("FINDING: a charity donation isn't estimated tax paid", () => {
    const p = samWith([tx("o-chk", "2026-05-16", 500_000, "Income"), tx("o-chk", "2026-07-10", -10_000, "Government & taxes", { merchant: "American Red Cross" })]);
    const h = historicalCashFlow(p)!;
    expect(h.taxPaidCents).toBe(0);
    expect(h.spendingCents).toBe(MONTH(10_000));
  });

  // FINDING (low). A refund to a debit purchase (Plaid keeps the merchant's category) is
  // counted as income, while the same refund on a card reduces spending. Income is inflated
  // and the two views of the same refund disagree.
  it("FINDING: a refund on checking reduces spending, like one on a card", () => {
    const p = samWith([tx("o-chk", "2026-05-16", 500_000, "Income"), tx("o-chk", "2026-06-03", -30_000, "Shopping"), tx("o-chk", "2026-06-10", 10_000, "Shopping")]);
    const h = historicalCashFlow(p)!;
    expect(h.incomeCents).toBe(MONTH(500_000));
    expect(h.spendingCents).toBe(MONTH(20_000));
  });

  // The Spending breakdown lists each month's total; its bottom line is their average.
  // (Was: per-category rows rounded separately didn't add up to the total.)
  it("GUARD: the monthly spending rows are what's averaged (Jordan)", () => {
    const h = historicalCashFlow(jordanPlaid)!;
    expect(MONTH(h.spendingByMonth.reduce((s, m) => s + m.cents, 0))).toBe(h.spendingCents);
  });

  // GUARD. Every persona: transfers to savings and card payments never become spending, and
  // savings/tax-savings deposits never become income (only operating deposits).
  it.each(ALL_DEMO_PROFILES.map((p) => [p.slug, p] as const))("GUARD: %s historical income is operating deposits only", (_s, p) => {
    const h = historicalCashFlow(p);
    if (!h) return;
    const op = new Set(p.accounts.filter((a) => a.tier === "operating").map((a) => a.id));
    const start = addDays(p.today, -182);
    const deposits = p.transactions.filter((t) => op.has(t.accountId) && t.amountCents > 0 && !t.isInternalTransfer && t.postedDate > start && t.postedDate <= p.today).reduce((s, t) => s + t.amountCents, 0);
    expect(h.incomeByMonth.reduce((s, m) => s + m.cents, 0)).toBe(deposits);
  });
});

describe("audit: retirement contributed this year", () => {
  // FINDING (medium). The provider's contribution history is "at least the last 12 weeks"
  // (types.ts), not the whole year. When it starts after Jan 1, contributedThisYear sums it
  // and throws away the year-to-date amount saved at setup: Jordan's $3,000 becomes the
  // last 12 weeks only, and retirementPlan() shows thousands more room / catch-up than
  // there is. Expected: never less than what's known for the year.
  it("FINDING: a contribution history that starts after Jan 1 doesn't lose earlier contributions", () => {
    const r = freelance.retirement!;
    const recent = r.contributions!.filter((c) => c.date > addDays(freelance.today, -84));
    const p: Profile = { ...freelance, retirement: { ...r, contributions: recent } };
    expect(contributedThisYear(p)).toBeGreaterThanOrEqual(r.ytdContributedCents);
    expect(retirementPlan(p).roomCents).toBe(retirementPlan(freelance).roomCents);
  });

  // FINDING (medium). Same with bank data: a retirement account connected in October has
  // October deposits only, and those replace the year-to-date amount.
  it("FINDING: bank deposits from a new connection don't replace the year so far", () => {
    const r = freelance.retirement!;
    const p: Profile = {
      ...freelance,
      retirement: { ...r, contributions: undefined },
      transactions: [...freelance.transactions, tx("f-sep", "2026-10-20", 12_500, "Transfer in", { isInternalTransfer: true })],
    };
    expect(contributedThisYear(p)).toBeGreaterThanOrEqual(r.ytdContributedCents);
  });

  // FINDING (medium). Every positive transaction on the retirement account counts as "you":
  // dividends and interest (and, on a 401(k), the employer match) are not your contributions.
  // They shrink the room under the limit and the catch-up. Expected: only money you put in.
  it("FINDING: dividends on the retirement account aren't contributions", () => {
    const r = freelance.retirement!;
    const p: Profile = {
      ...freelance,
      retirement: { ...r, contributions: undefined },
      transactions: [
        ...freelance.transactions,
        tx("f-sep", "2026-01-05", 25_000, "Transfer in", { isInternalTransfer: true }), // history reaches back to January
        tx("f-sep", "2026-06-30", 4_200, "Income", { merchant: "Dividend: FXAIX" }),
      ],
    };
    expect(contributedThisYear(p)).toBe(25_000);
  });

  // FINDING (medium). Runway recognizes a Payday Plan move by bank data OR a tick. Ticking the
  // retirement move (typed-in accounts) moves the money into the SEP IRA's balance, but
  // contributedThisYear never sees it (no transaction, no contribution), so the year's total
  // and the room left don't change. Expected: a ticked retirement move this year counts.
  it("FINDING: a ticked retirement move counts toward this year", () => {
    const r = freelance.retirement!;
    const p0: Profile = { ...freelance, retirement: { ...r, contributions: undefined } };
    const w = windfallSplits(p0).find((x) => x.key && !x.receipt && x.legs.some((l) => l.kind === "retirement" && l.amountCents > 0));
    expect(w, "a split with a retirement move").toBeTruthy();
    const leg = w!.legs.find((l) => l.kind === "retirement")!;
    const landed = gotPaid(p0, w!, w!.amountCents, p0.today, w!.event.sourceName ?? w!.event.label);
    const ticked = tickStep(landed, w!.key!, "retirement", true);
    expect(ticked.accounts.find((a) => a.id === r.accountId)!.balanceCents).toBe(p0.accounts.find((a) => a.id === r.accountId)!.balanceCents + leg.amountCents);
    expect(contributedThisYear(ticked)).toBe(r.ytdContributedCents + leg.amountCents);
  });

  // GUARD. The employer's match in the contribution history isn't counted as yours.
  it("GUARD: employer match in the history isn't yours (Sam)", () => {
    const you = steady.retirement!.contributions!.filter((c) => c.source === "you").reduce((s, c) => s + c.amountCents, 0);
    expect(contributedThisYear(steady)).toBe(you);
  });
});
