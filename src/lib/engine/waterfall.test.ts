// "Where each payment goes": the user's order decides who is filled first when a payment
// can't cover every step's cap; each step's cap decides how much it can take.

import { describe, expect, it } from "vitest";
import type { Profile, StepId } from "../types";
import { forecast } from "./forecast";
import { forecastWithPlan, paydayPlan, windfallSplits } from "./plan";
import { isCustomSplit, normalizeOrder, resolveRules, STEP_IDS, STYLES } from "./rules";

// A $2,000 client payment on Nov 23. $10,000 in checking: room for every step.
function base(over: Partial<Profile> = {}): Profile {
  return {
    slug: "freelance", name: "T", initials: "T", role: "", city: "", neighborhood: "", blurb: "",
    profileType: "freelance",
    today: "2026-11-13",
    runwayTargetWeeks: 104,
    rangeConfidence: 80,
    accounts: [
      { id: "chk", institution: "Bank", name: "Checking", mask: "1", type: "checking", tier: "operating", balanceCents: 1_000_000, balanceAsOf: "2026-11-13T00:00:00Z" },
      { id: "tax", institution: "Bank", name: "Tax savings", mask: "2", type: "savings", tier: "reserve", balanceCents: 200_000, balanceAsOf: "2026-11-13T00:00:00Z" },
      { id: "emg", institution: "Bank", name: "Emergency", mask: "3", type: "savings", tier: "reserve", purpose: "emergency", balanceCents: 300_000, balanceAsOf: "2026-11-13T00:00:00Z" },
      { id: "sep", institution: "Broker", name: "SEP IRA", mask: "4", type: "investment", tier: "long_term", balanceCents: 1_000_000, balanceAsOf: "2026-11-13T00:00:00Z" },
    ],
    incomeStreams: [{ id: "client", name: "Client", kind: "freelance_client", cadence: "irregular", confidence: "likely", amountSpreadCents: 0, taxWithheld: false, payments: [{ expectedDate: "2026-11-23", amountCents: 200_000 }], summary: "" }],
    recurringBills: [],
    plannedEvents: [],
    spending: { weeklyMeanCents: 20_000, weeklySdCents: 0 },
    goals: [],
    transactions: [],
    tax: { setAsidePct: 30, receivedThisPeriodCents: 0, periodLabel: "", periodEnd: "2026-12-31", dueDate: "2027-04-15", reserveAccountId: "tax", note: "" },
    retirement: { plan: "sep_ira", accountId: "sep", ytdContributedCents: 0, estNetProfitCents: 5_000_000 },
    ...over,
  };
}
const legs = (p: Profile) => Object.fromEntries(windfallSplits(p)[0].legs.map((l) => [l.kind, l.amountCents])) as Record<string, number>;
const sum = (p: Profile) => windfallSplits(p)[0].legs.reduce((s, l) => s + l.amountCents, 0);
const withOrder = (p: Profile, order: StepId[], extra: Partial<NonNullable<Profile["splitPolicy"]>> = {}): Profile => ({ ...p, splitPolicy: { ...p.splitPolicy, order, ...extra } });

describe("presets and your own order", () => {
  it("every style starts from the recommended order; yours is cleaned up and saved", () => {
    for (const s of Object.values(STYLES)) expect(s.order).toEqual(STEP_IDS);
    expect(normalizeOrder(["retirement", "tax", "nope" as StepId, "tax"])).toEqual(["retirement", "tax", "bills", "buffer", "goals"]);
    expect(resolveRules(withOrder(base(), ["tax", "bills", "retirement", "buffer", "goals"])).order).toEqual(["tax", "bills", "retirement", "buffer", "goals"]);
  });

  it("knows when you've customized it", () => {
    expect(isCustomSplit(base())).toBe(false);
    expect(isCustomSplit(withOrder(base(), STEP_IDS))).toBe(false);
    expect(isCustomSplit(withOrder(base(), ["tax", "bills", "retirement", "buffer", "goals"]))).toBe(true);
    expect(isCustomSplit({ ...base(), splitPolicy: { retirementPct: 5 } })).toBe(true);
  });

  it("your caps win over the style's (retirement % of each payment)", () => {
    const p = { ...base(), splitPolicy: { retirementPct: 5 } };
    expect(legs(p).retirement).toBe(7_000); // 5% of the $1,400 after tax
    expect(legs(base()).retirement).toBe(14_000); // Balanced: 10%
  });
});

describe("the waterfall", () => {
  it("with plenty of money, the order changes nothing", () => {
    const a = legs(base());
    const b = legs(withOrder(base(), ["tax", "bills", "retirement", "goals", "buffer"]));
    expect({ ...b, keep: undefined, spend: undefined }).toEqual({ ...a, keep: undefined, spend: undefined });
  });

  it("when a payment can't cover every cap, whoever is higher gets filled first", () => {
    // Big caps: 80% each to the buffer and retirement can't both fit in $1,400.
    const big = { ...base(), splitPolicy: { bufferPct: 80, retirementPct: 80 } };
    expect(legs(big)).toMatchObject({ tax: 60_000, buffer: 112_000, retirement: 28_000 });
    expect(legs(withOrder(big, ["tax", "bills", "retirement", "buffer", "goals"]))).toMatchObject({ tax: 60_000, retirement: 112_000, buffer: 28_000 });
    expect(sum(big)).toBe(200_000);
  });

  it("Bills first: savings only use what checking can spare in the low case", () => {
    // $1,000 in checking and $400/week of spending: checking needs this payment.
    const tight = base({ accounts: base().accounts.map((a) => (a.id === "chk" ? { ...a, balanceCents: 100_000 } : a)), spending: { weeklyMeanCents: 40_000, weeklySdCents: 5_000 } });
    const w = windfallSplits(tight)[0];
    expect(w.legs.map((l) => l.kind)).toEqual(["tax", "keep"]);
    expect(w.shortfall).toBeUndefined();
    // Bills moved to the bottom: the savings steps take their caps first, and the split
    // says how short checking could come up, and when.
    const risky = withOrder(tight, ["tax", "buffer", "retirement", "goals", "bills"]);
    const r = windfallSplits(risky)[0];
    expect(r.legs.find((l) => l.kind === "buffer")!.amountCents).toBeGreaterThan(0);
    expect(r.shortfall!.cents).toBeGreaterThan(0);
    expect(r.note).toMatch(/could come up \$[\d,]+ short/);
    expect(r.legs.reduce((s, l) => s + l.amountCents, 0)).toBe(200_000);
  });

  it("Tax moved down: if the payment runs out first, less is set aside, and the forecast agrees", () => {
    const big = { ...base(), splitPolicy: { bufferPct: 100, order: ["buffer", "tax", "bills", "retirement", "goals"] as StepId[] } };
    const l = legs(big);
    expect(l.buffer).toBe(140_000); // 100% of $1,400 after tax
    expect(l.tax).toBe(60_000); // still fits: $2,000 − $1,400
    const greedy = { ...big, splitPolicy: { ...big.splitPolicy, bufferPct: 120 } }; // asks for $1,680
    expect(legs(greedy).tax).toBe(32_000);
    // The forecast moved the usual $600 to tax savings; the plan puts back the $280 not set aside.
    const back = paydayPlan(greedy).events.find((e) => e.id.startsWith("plan-tax-short"))!;
    expect(back.amount.base).toBe(28_000);
    // With a due date inside the 12 weeks, the tax card counts $280 less coming from this payment.
    const due = { ...greedy, tax: { ...greedy.tax!, dueDate: "2027-01-15" } };
    expect(forecastWithPlan(due).tax!.plannedSetAside).toBe(forecast(due).tax!.plannedSetAside - 28_000);
  });

  it("what's left after every step is the Extra: it stays in checking, nothing is assumed spent", () => {
    const w = windfallSplits(base())[0];
    const extra = w.legs.find((l) => l.kind === "spend")!;
    expect(extra).toMatchObject({ label: "Extra", toAccountId: "chk" });
    // Tax, buffer, retirement and goals as before; what checking needs is "keep"; the rest is Extra.
    const moved = w.legs.filter((l) => l.kind !== "keep" && l.kind !== "spend").reduce((s, l) => s + l.amountCents, 0);
    expect(extra.amountCents + (legs(base()).keep ?? 0)).toBe(200_000 - moved);
    // The plan never moves or spends the Extra: no event for it.
    expect(paydayPlan(base()).events.some((e) => e.id.startsWith("plan-spend"))).toBe(false);
  });

  it("an old saved order with \"spend\" in it loads as the five steps, and an old spend cap is ignored", () => {
    const old = { ...base(), splitPolicy: { order: ["tax", "spend", "bills", "buffer", "retirement", "goals"], spendPct: 20 } } as unknown as Profile;
    expect(resolveRules(old).order).toEqual(STEP_IDS);
    expect(isCustomSplit(old)).toBe(false);
    expect(legs(old)).toEqual(legs(base()));
  });

  it("Push hard, paused, keeps your order", () => {
    const tight = { ...base({ rules: { savingsStyle: "push" }, plannedEvents: [{ id: "x", name: "Big bill", kind: "other", amountCents: -1_200_000, dueDate: "2027-01-10" }] }), splitPolicy: { order: ["tax", "bills", "retirement", "buffer", "goals"] as StepId[] } };
    const r = paydayPlan(tight).rules;
    expect(r).toMatchObject({ pushPaused: true, applied: "balanced" });
    expect(r.order).toEqual(["tax", "bills", "retirement", "buffer", "goals"]);
  });
});
