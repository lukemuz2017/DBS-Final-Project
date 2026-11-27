// Regression tests from the money-auditor review of the `plaid` branch (Nov 25, 2026).
// Each one failed on the audited code, proving money counted twice, lost, created or moved
// the wrong way; all six were fixed. Keep them: they guard those exact bugs.

import { describe, expect, it } from "vitest";
import { replaceTyped } from "../bank/duplicates";
import { normalizeAccount } from "../bank/plaid/normalize";
import type { Account, PaydayDecision, Profile, StepId, Transaction } from "../types";
import { paymentKey, pendingMoves } from "./actuals";
import { forecast } from "./forecast";
import { forecastWithPlan, paydayPlan } from "./plan";

const acct = (id: string, type: Account["type"], tier: Account["tier"], balanceCents: number, extra: Partial<Account> = {}): Account => ({
  id, institution: "Bank", name: id, mask: "", type, tier, balanceCents, balanceAsOf: "2026-11-24T00:00:00Z", ...extra,
});
const tx = (id: string, accountId: string, postedDate: string, amountCents: number, merchant: string, extra: Partial<Transaction> = {}): Transaction => ({ id, accountId, postedDate, amountCents, merchant, category: "x", ...extra });

// A freelancer with checking, tax savings, an emergency fund and a SEP IRA. Plenty of room.
function profile(over: Partial<Profile> = {}): Profile {
  return {
    slug: "audit", name: "A", initials: "A", role: "", city: "", neighborhood: "", blurb: "",
    profileType: "freelance",
    today: "2026-11-24",
    runwayTargetWeeks: 104,
    rangeConfidence: 80,
    accounts: [
      acct("chk", "checking", "operating", 1_000_000),
      acct("tax", "savings", "reserve", 100_000),
      acct("emg", "savings", "reserve", 300_000, { purpose: "emergency" }),
      acct("sep", "investment", "long_term", 1_000_000),
    ],
    incomeStreams: [{
      id: "halden", name: "Halden Magazine", kind: "freelance_client", cadence: "irregular", confidence: "certain", amountSpreadCents: 0, taxWithheld: false, summary: "",
      payments: [{ expectedDate: "2026-11-23", amountCents: 200_000 }],
    }],
    recurringBills: [],
    plannedEvents: [],
    spending: { weeklyMeanCents: 20_000, weeklySdCents: 0 },
    goals: [],
    transactions: [],
    tax: { setAsidePct: 30, receivedThisPeriodCents: 0, periodLabel: "Sep 1 – Dec 31, 2026", periodEnd: "2026-12-31", dueDate: "2027-01-15", reserveAccountId: "tax", note: "" },
    retirement: { plan: "sep_ira", accountId: "sep", ytdContributedCents: 0, estNetProfitCents: 5_000_000 },
    ...over,
  };
}
const sumBase = (events: { amount: { base: number } }[]) => events.reduce((s, e) => s + e.amount.base, 0);

describe("money audit (plaid branch)", () => {
  // HIGH. A payment that landed in SAVINGS (the matcher accepts deposits into any cash
  // account) and has no accepted split yet is still split by the Payday Plan as if it had
  // landed in checking: plan.ts pushes buffer/retirement moves *out of checking* for money
  // checking never received. Checking's forecast loses ~$1,400+ that was never there, and
  // the emergency fund is credited a second time (it already holds the deposit).
  // Expected: no Payday Plan move out of checking for a payment that landed elsewhere.
  it("a payment that landed in savings is not split out of checking", () => {
    const p = profile({ transactions: [tx("d1", "emg", "2026-11-23", 200_000, "HALDEN MEDIA")] });
    const key = paymentKey("halden", "2026-11-23");
    const fromChecking = paydayPlan(p).events.filter((e) => e.id.includes(`landed-${key}`) && e.amount.base < 0);
    expect(sumBase(fromChecking)).toBe(0);
  });

  // MED. Two payments that land the same day with the same tax share: one $540 transfer to
  // tax savings is "seen in bank" for BOTH checklists (seenInBank's `used` set is per
  // checklist), so the second set-aside silently drops out of the forecast. Checking is
  // overstated by $540 and tax savings understated by $540.
  // Expected: one bank transfer satisfies one checklist step only.
  it("one bank transfer can't tick off two payments' tax set-asides", () => {
    const tax54 = (key: string): PaydayDecision => ({ key, basisCents: 180_000, adjusted: false, acceptedAt: "2026-11-15", done: {}, legs: [{ kind: "tax", amountCents: 54_000, toAccountId: "tax" }, { kind: "keep", amountCents: 126_000 }] });
    const kA = paymentKey("a", "2026-11-20");
    const kB = paymentKey("b", "2026-11-20");
    const stream = (id: string, name: string) => ({ id, name, kind: "freelance_client" as const, cadence: "irregular" as const, confidence: "certain" as const, amountSpreadCents: 0, taxWithheld: false, summary: "", payments: [{ expectedDate: "2026-11-20", amountCents: 180_000 }] });
    const p = profile({
      incomeStreams: [stream("a", "Acme Studio"), stream("b", "Brightline Films")],
      paydays: [tax54(kA), tax54(kB)],
      transactions: [
        tx("da", "chk", "2026-11-20", 180_000, "ACME STUDIO"),
        tx("db", "chk", "2026-11-20", 180_000, "BRIGHTLINE FILMS"),
        tx("t-out", "chk", "2026-11-21", -54_000, "Transfer to savings", { isInternalTransfer: true }),
        tx("t-in", "tax", "2026-11-21", 54_000, "Transfer from checking", { isInternalTransfer: true }),
      ],
    });
    const taxStillToMove = pendingMoves(p).filter((m) => m.kind === "tax").reduce((s, m) => s + m.amountCents, 0);
    expect(taxStillToMove).toBe(54_000);
  });

  // HIGH. The estimated-tax bill counts payments that landed this period only while they're
  // within the matcher's 60-day lookback (expectedItems). Sep–Dec is a 4-month period, so a
  // September payment silently falls out of the Q4 estimate in November: the tax owed
  // drops by 30% of it with nothing having changed. (receivedThisPeriodCents was typed at
  // setup and doesn't include it.) Expected: the bill for the period is the same on Nov 1
  // and Nov 20.
  it("a payment that landed early in the tax period stays in that period's estimated tax", () => {
    const p = (today: string) =>
      profile({
        today,
        incomeStreams: [{ ...profile().incomeStreams[0], payments: [{ expectedDate: "2026-09-10", amountCents: 500_000 }, { expectedDate: "2026-12-10", amountCents: 200_000 }] }],
        trackingSince: "2026-09-01",
        transactions: [tx("sep", "chk", "2026-09-10", 500_000, "HALDEN MEDIA")],
      });
    expect(forecast(p("2026-11-20")).tax!.amount).toBe(forecast(p("2026-11-01")).tax!.amount);
  });

  // MED. Tax moved down the order and the payment ran out: the plan "puts back" what it
  // didn't set aside as one fixed amount (base case) in every case, but the forecast's
  // set-aside in the low case was only 30% of the LOW amount. With a $500 spread the low
  // case gets back more than was ever set aside: tax savings goes negative for this
  // payment and checking gains money from nowhere.
  // Expected: in every case, net money into tax savings from one payment is >= 0.
  it("putting back an unset-aside tax share never takes more out of tax savings than went in (low case)", () => {
    const p = profile({
      today: "2026-11-13",
      incomeStreams: [{ ...profile().incomeStreams[0], amountSpreadCents: 50_000 }],
      splitPolicy: { bufferPct: 150, order: ["buffer", "tax", "bills", "retirement", "goals", "spend"] as StepId[] },
    });
    const f = forecastWithPlan(p);
    const intoTax = f.events.filter((e) => e.toAccountId === "tax" && e.included.low && (e.id.startsWith("setaside-") || e.id.startsWith("plan-tax-short")));
    const netLow = -intoTax.reduce((s, e) => s + e.amount.low, 0);
    expect(intoTax.some((e) => e.id.startsWith("plan-tax-short"))).toBe(true);
    expect(netLow).toBeGreaterThanOrEqual(0);
  });

  // MED. replaceTyped (typed-in account → connected one) repoints tax, goals, retirement and
  // bills, but not accepted Payday Plan splits. A split whose buffer leg went to the typed
  // emergency fund now points at an account that no longer exists, so its pending move is
  // no longer "into savings" (toReserve false) and the Checking + savings view loses the
  // money outright. Expected: replacing a duplicate with an identical balance changes no
  // forecast number.
  it("replacing a typed-in account with its connected twin doesn't lose a pending Payday Plan move", () => {
    const key = paymentKey("halden", "2026-11-23");
    const decision: PaydayDecision = { key, basisCents: 200_000, adjusted: false, acceptedAt: "2026-11-20", done: {}, legs: [{ kind: "tax", amountCents: 60_000, toAccountId: "tax" }, { kind: "keep", amountCents: 100_000 }, { kind: "buffer", amountCents: 40_000, toAccountId: "emg" }] };
    const before = profile({ paydays: [decision], transactions: [tx("d1", "chk", "2026-11-23", 200_000, "HALDEN MEDIA")] });
    const withTwin = { ...before, accounts: [...before.accounts, acct("emg-plaid", "savings", "reserve", 300_000, { connectionId: "c1" })] };
    const after = replaceTyped(withTwin, { typedId: "emg", syncedId: "emg-plaid" });
    // Same money either way (the twin's balance replaces the typed one).
    expect(forecastWithPlan(after, { scope: "cash" }).weeks.map((w) => w.base)).toEqual(forecastWithPlan(before, { scope: "cash" }).weeks.map((w) => w.base));
  });

  // LOW. Plaid reports a credit card's `current` as positive when you owe and NEGATIVE when
  // the card owes you (an overpayment or refund credit). `-Math.abs` turns a $25 credit
  // into $25 owed, flipping the sign. Expected: a credit balance stays positive.
  it("a credit card with a credit balance (card owes you) keeps a positive balance", () => {
    const a = normalizeAccount(
      { account_id: "cc", name: "Card", mask: "1", type: "credit", subtype: "credit card", balances: { current: -25, available: null, limit: 1000, iso_currency_code: "USD", unofficial_currency_code: null } } as never,
      { institution: "Bank", asOf: "2026-11-24T00:00:00Z" },
    )!;
    expect(a.balanceCents).toBe(2_500);
  });
});
