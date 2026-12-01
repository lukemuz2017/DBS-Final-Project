import { describe, expect, it } from "vitest";
import { ALL_DEMO_PROFILES } from "../demo";
import type { Profile } from "../types";
import { forecast } from "./forecast";
import { accountGaps } from "./gaps";
import { paydayPlan, safePay, windfallSplits } from "./plan";
import { splitSurprise } from "../paydays";
import { incomeDefaults, payTaxesOf, resolveRules, withTaxTracking } from "./rules";

function base(overrides: Partial<Profile> = {}): Profile {
  return {
    slug: "freelance",
    name: "Test Person",
    initials: "TP",
    role: "Tester",
    city: "Testville",
    neighborhood: "Downtown",
    blurb: "",
    profileType: "freelance",
    today: "2026-11-13",
    runwayTargetWeeks: 104,
    rangeConfidence: 80,
    accounts: [
      { id: "chk", institution: "Bank", name: "Checking", mask: "0001", type: "checking", tier: "operating", balanceCents: 1_000_000, balanceAsOf: "2026-11-13T00:00:00Z" },
      { id: "tax", institution: "Bank", name: "Tax savings", mask: "0002", type: "savings", tier: "reserve", balanceCents: 200_000, balanceAsOf: "2026-11-13T00:00:00Z" },
      { id: "emg", institution: "Bank", name: "Emergency", mask: "0003", type: "savings", tier: "reserve", purpose: "emergency", balanceCents: 300_000, balanceAsOf: "2026-11-13T00:00:00Z" },
      { id: "sep", institution: "Broker", name: "SEP IRA", mask: "0004", type: "investment", tier: "long_term", balanceCents: 1_000_000, balanceAsOf: "2026-11-13T00:00:00Z" },
    ],
    incomeStreams: [
      { id: "client", name: "Client", kind: "freelance_client", cadence: "irregular", confidence: "likely", amountSpreadCents: 0, taxWithheld: false, payments: [{ expectedDate: "2026-11-23", amountCents: 200_000 }], summary: "" },
    ],
    recurringBills: [],
    plannedEvents: [],
    spending: { weeklyMeanCents: 20_000, weeklySdCents: 0 },
    tax: { setAsidePct: 30, receivedThisPeriodCents: 0, periodLabel: "", periodEnd: "2026-12-31", dueDate: "2027-04-15", reserveAccountId: "tax", note: "" },
    retirement: { plan: "sep_ira", accountId: "sep", ytdContributedCents: 0, estNetProfitCents: 5_000_000 },
    goals: [],
    transactions: [],
    ...overrides,
  };
}

const roomy = { runwayWeeks: 20, lowestLow: 100_000, lowestLowDate: "2026-12-01" };

describe("money rules", () => {
  it("defaults to Balanced: 25% buffer, 10% retirement, a one-week cushion, low case", () => {
    expect(resolveRules(base())).toMatchObject({ style: "balanced", applied: "balanced", bufferPct: 25, retirementPct: 10, goalPace: 1, cushionWeeks: 1, payBasis: "low", pushPaused: false });
  });

  it("each style changes the shares", () => {
    expect(resolveRules(base({ rules: { savingsStyle: "safe" } }))).toMatchObject({ bufferPct: 35, retirementPct: 5, goalPace: 1 });
    expect(resolveRules(base({ rules: { savingsStyle: "push" } }), roomy)).toMatchObject({ bufferPct: 15, retirementPct: 20, goalPace: 1.5 });
  });

  it("pauses Push hard when Cash Runway is under 4 weeks or the low case dips below $0", () => {
    const push = base({ rules: { savingsStyle: "push" } });
    expect(resolveRules(push, { ...roomy, runwayWeeks: 3.5 })).toMatchObject({ applied: "balanced", pushPaused: true, pausedBy: { reason: "runway" } });
    expect(resolveRules(push, { ...roomy, lowestLow: -1, lowestLowDate: "2027-01-08" })).toMatchObject({ applied: "balanced", pushPaused: true, pausedBy: { reason: "dip", date: "2027-01-08" } });
    expect(resolveRules(push, roomy).pushPaused).toBe(false);
  });

  it("an explicit retirement share wins over the style", () => {
    const p = base({ rules: { savingsStyle: "push" }, retirement: { plan: "sep_ira", accountId: "sep", ytdContributedCents: 0, estNetProfitCents: 5_000_000, windfallPct: 12 } });
    expect(resolveRules(p, roomy).retirementPct).toBe(12);
  });

  it("plans Pay yourself on the expected case only when every income is Certain", () => {
    const stream = (confidence: "certain" | "likely") => ({ id: confidence, name: confidence, kind: "salary" as const, cadence: "biweekly" as const, confidence, amountSpreadCents: 0, taxWithheld: true, payments: [{ expectedDate: "2026-11-20", amountCents: 200_000 }], summary: "" });
    const steady = base({ incomeStreams: [stream("certain")] });
    expect(resolveRules(steady).payBasis).toBe("base");
    expect(safePay(steady).basis).toBe("base");
    expect(resolveRules(base({ incomeStreams: [stream("certain"), stream("likely")] })).payBasis).toBe("low");
    // One Likely payment in a Certain stream is enough to plan on the low case.
    const mixed = stream("certain");
    mixed.payments = [{ ...mixed.payments[0], confidence: "likely" } as (typeof mixed.payments)[number]];
    expect(resolveRules(base({ incomeStreams: [mixed] })).payBasis).toBe("low");
    expect(resolveRules(base({ incomeStreams: [] })).payBasis).toBe("low");
  });

  it("sets the checking cushion from the weeks chosen (at least $500)", () => {
    // Weekly burn = $400 of spending: 1 week = $400 -> $500 floor; 2 weeks = $800.
    const p = base({ spending: { weeklyMeanCents: 40_000, weeklySdCents: 0 } });
    expect(forecast(p).cushion).toBe(50_000);
    expect(forecast({ ...p, rules: { cushionWeeks: 2 } }).cushion).toBe(80_000);
  });

  it("feeds the style into the Payday Plan", () => {
    const leg = (p: Profile, k: string) => windfallSplits(p)[0].legs.find((l) => l.kind === k)?.amountCents ?? 0;
    // $2,000 payment, $1,400 after the 30% tax set-aside.
    expect(leg(base(), "buffer")).toBe(35_000); // 25%
    expect(leg(base(), "retirement")).toBe(14_000); // 10%
    const push = base({ rules: { savingsStyle: "push" } });
    expect(paydayPlan(push).rules.pushPaused).toBe(false);
    expect(leg(push, "buffer")).toBe(21_000); // 15%
    expect(leg(push, "retirement")).toBe(28_000); // 20%
  });

  it("falls back to Balanced shares, and says so, when Push hard is paused", () => {
    // A $12,000 bill in January sends the low case below $0.
    const tight = base({ rules: { savingsStyle: "push" }, plannedEvents: [{ id: "x", name: "Big bill", kind: "other", amountCents: -1_200_000, dueDate: "2027-01-10" }] });
    const plan = paydayPlan(tight);
    expect(plan.rules).toMatchObject({ pushPaused: true, applied: "balanced", bufferPct: 25 });
  });

  it("a minimum weekly spending left in an old saved plan no longer pauses Push hard", () => {
    // The setting was removed (Dec 1): Push hard pauses only for a short Cash Runway or a
    // low-case dip below $0 (tested above). Jordan's plan still carries a $250 minimum; Push
    // hard stays on and plans the same as with none.
    const jordan = ALL_DEMO_PROFILES.find((x) => x.slug === "freelance")!;
    const push = { ...jordan, rules: { ...jordan.rules, savingsStyle: "push" as const, minWeeklySpendCents: 25_000 } };
    const noMin = { ...push, rules: { ...push.rules, minWeeklySpendCents: 0 } };
    expect(paydayPlan(push).rules).toMatchObject({ pushPaused: false, applied: "push" });
    expect(paydayPlan(push).events).toEqual(paydayPlan(noMin).events);
    expect(safePay(push).weeklyCents).toBe(safePay(noMin).weeklyCents);
  });

  it("new income starts Likely, late by what Clients usually pay says", () => {
    // Freelancers pay their own tax on new income; a steady earner whose pay is all taxed has it withheld.
    expect(incomeDefaults(base({ rules: { clientsPay: "3_plus_weeks_late" } }))).toEqual({ confidence: "likely", lateDays: 21, taxWithheld: false });
    expect(incomeDefaults(base({ profileType: "steady", tax: undefined, incomeStreams: [], rules: { clientsPay: "on_time" } }))).toEqual({ confidence: "likely", lateDays: 0, taxWithheld: true });
    // A steady earner who already tracks estimated tax (a side job): new income starts untaxed.
    expect(incomeDefaults(base({ profileType: "steady" })).taxWithheld).toBe(false);
    // An old saved answer to the removed question is ignored.
    expect(incomeDefaults(base({ payTaxes: "withheld" })).taxWithheld).toBe(false);
  });
});

describe("taxes: each income source says (no question)", () => {
  const stream = (id: string, taxWithheld: boolean) => ({ id, name: id, kind: "freelance_client" as const, cadence: "irregular" as const, confidence: "likely" as const, amountSpreadCents: 0, taxWithheld, payments: [], summary: "" });

  it("reads whose job the tax is from the income sources", () => {
    expect(payTaxesOf(base({ incomeStreams: [stream("a", true), stream("b", true)] }))).toBe("withheld");
    expect(payTaxesOf(base({ incomeStreams: [stream("a", false)] }))).toBe("self");
    expect(payTaxesOf(base({ incomeStreams: [stream("a", true), stream("b", false)] }))).toBe("mixed");
    // No income yet: by job type. An old saved answer doesn't override the sources.
    expect(payTaxesOf(base({ incomeStreams: [] }))).toBe("self");
    expect(payTaxesOf(base({ profileType: "steady", incomeStreams: [] }))).toBe("withheld");
    expect(payTaxesOf(base({ payTaxes: "self", incomeStreams: [stream("a", true)] }))).toBe("withheld");
  });

  it("turns estimated-tax tracking on with the first untaxed income, and never off by itself", () => {
    const steady = base({ profileType: "steady", tax: undefined, incomeStreams: [stream("pay", true)] });
    expect(withTaxTracking(steady).tax).toBeUndefined();
    const side = withTaxTracking({ ...steady, incomeStreams: [...steady.incomeStreams, stream("side", false)] });
    expect(side.tax).toMatchObject({ setAsidePct: 30, receivedThisPeriodCents: 0 });
    // The side job ends: tax can still be owed on what came in, so tracking stays.
    const ended = withTaxTracking({ ...side, incomeStreams: steady.incomeStreams, tax: { ...side.tax!, receivedThisPeriodCents: 90_000 } });
    expect(ended.tax?.receivedThisPeriodCents).toBe(90_000);
    // Already tracking: the user's settings are kept.
    const mine = base({ tax: { ...side.tax!, setAsidePct: 22 }, incomeStreams: [stream("c", false)] });
    expect(withTaxTracking(mine).tax?.setAsidePct).toBe(22);
  });

  it("Split it: a steady earner's surprise deposit is taxed; a freelancer's starts tax tracking", () => {
    const deposit = { id: "t1", accountId: "chk", postedDate: "2026-11-10", amountCents: 120_000, merchant: "Zelle: DJ gig", category: "Transfer in" };
    const steady = splitSurprise(base({ profileType: "steady", tax: undefined, incomeStreams: [] }), deposit);
    expect(steady.incomeStreams[0].taxWithheld).toBe(true);
    expect(steady.tax).toBeUndefined();
    const freelancer = splitSurprise(base({ tax: undefined, incomeStreams: [] }), deposit);
    expect(freelancer.incomeStreams[0].taxWithheld).toBe(false);
    expect(freelancer.tax).toBeDefined();
  });
});

describe("account gaps", () => {
  it("suggests tax savings, an emergency fund and a retirement account to a freelancer with only checking", () => {
    const p = base({ accounts: [base().accounts[0]], tax: undefined, retirement: undefined });
    expect(accountGaps(p).map((g) => g.id)).toEqual(["tax-savings", "emergency-savings", "retirement-self", "emergency-goal"]);
  });

  it("stops suggesting what the user dismissed", () => {
    const p = base({ accounts: [base().accounts[0]], tax: undefined, retirement: undefined, rules: { dismissedGaps: ["retirement-self", "emergency-goal"] } });
    expect(accountGaps(p).map((g) => g.id)).toEqual(["tax-savings", "emergency-savings"]);
  });

  it("has nothing to suggest to Jordan; Sam gets tax savings (his editing job is untaxed) and the full match", () => {
    const by = (slug: string) => ALL_DEMO_PROFILES.find((p) => p.slug === slug)!;
    expect(accountGaps(by("freelance"))).toEqual([]);
    expect(accountGaps(by("steady")).map((g) => g.id)).toEqual(["tax-savings", "employer-match"]);
  });
});
