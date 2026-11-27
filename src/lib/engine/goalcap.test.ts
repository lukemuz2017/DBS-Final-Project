// Accepted splits never put more toward goals than the goals still need. The extra stays
// in checking ("Bills & everyday spending"), and the split still adds up to the payment.

import { describe, expect, it } from "vitest";
import { acceptSplit } from "../paydays";
import type { PaydayDecision, Profile } from "../types";
import { goalRoomLeft, paydayPlan, windfallSplits } from "./plan";

// Two $2,000 client payments (Nov 23, Dec 5). The trip fund has $2,800 of $3,000: it needs $200.
function base(over: Partial<Profile> = {}): Profile {
  return {
    slug: "freelance", name: "T", initials: "T", role: "", city: "", neighborhood: "", blurb: "",
    profileType: "freelance",
    today: "2026-11-13",
    runwayTargetWeeks: 4,
    rangeConfidence: 80,
    accounts: [
      { id: "chk", institution: "Bank", name: "Checking", mask: "1", type: "checking", tier: "operating", balanceCents: 1_000_000, balanceAsOf: "2026-11-13T00:00:00Z" },
      { id: "tax", institution: "Bank", name: "Tax savings", mask: "2", type: "savings", tier: "reserve", balanceCents: 200_000, balanceAsOf: "2026-11-13T00:00:00Z" },
      { id: "trip", institution: "Bank", name: "Trip fund", mask: "3", type: "savings", tier: "reserve", purpose: "goals", balanceCents: 280_000, balanceAsOf: "2026-11-13T00:00:00Z" },
    ],
    incomeStreams: [{ id: "client", name: "Client", kind: "freelance_client", cadence: "irregular", confidence: "likely", amountSpreadCents: 0, taxWithheld: false, payments: [{ expectedDate: "2026-11-23", amountCents: 200_000 }, { expectedDate: "2026-12-05", amountCents: 200_000 }], summary: "" }],
    recurringBills: [],
    plannedEvents: [],
    spending: { weeklyMeanCents: 20_000, weeklySdCents: 0 },
    goals: [{ id: "g", name: "Trip", kind: "travel", targetCents: 300_000, targetDate: "2027-01-31", savedCents: 0, monthlyContributionCents: 0, accountId: "trip" }],
    transactions: [],
    tax: { setAsidePct: 30, receivedThisPeriodCents: 0, periodLabel: "", periodEnd: "2026-12-31", dueDate: "2027-04-15", reserveAccountId: "tax", note: "" },
    ...over,
  };
}
const leg = (legs: { kind: string; amountCents: number }[], k: string) => legs.find((l) => l.kind === k)?.amountCents ?? 0;
const total = (legs: { amountCents: number }[]) => legs.reduce((s, l) => s + l.amountCents, 0);
/** Accept split i adjusted so goals get `goals`: the change comes out of "Extra to spend" (all of it is spend in this fixture). */
function acceptWithGoals(p: Profile, i: number, goals: number): Profile {
  const w = windfallSplits(p)[i];
  const delta = goals - leg(w.legs, "goals");
  if (leg(w.legs, "spend") < delta) throw new Error("fixture: not enough spend to move");
  const others = w.legs.filter((l) => l.kind !== "goals").map((l) => (l.kind === "spend" ? { ...l, amountCents: l.amountCents - delta } : l));
  const legs = [...others, { kind: "goals" as const, label: "Trip", amountCents: goals, toAccountId: "trip" }];
  expect(total(legs)).toBe(w.amountCents);
  return acceptSplit(p, w, { legs, adjusted: true });
}
const decision = (p: Profile, key: string) => p.paydays!.find((d) => d.key === key)!;

describe("accepted splits never overfund a goal", () => {
  it("knows what the goal still needs", () => {
    expect(goalRoomLeft(base())).toBe(20_000);
  });

  it("caps an adjusted goals amount at what's left; the extra stays in checking", () => {
    const p = acceptWithGoals(base(), 0, 100_000);
    const key = windfallSplits(base())[0].key!;
    const d = decision(p, key);
    expect(leg(d.legs, "goals")).toBe(20_000);
    expect(total(d.legs)).toBe(200_000);
    const shown = windfallSplits(p).find((w) => w.key === key)!;
    expect(leg(shown.legs, "goals")).toBe(20_000);
    expect(total(shown.legs)).toBe(200_000);
    // Only $200 moves to the trip fund across the whole plan.
    const toTrip = paydayPlan(p).events.filter((e) => e.toAccountId === "trip").reduce((s, e) => s - e.amount.base, 0);
    expect(toTrip).toBe(20_000);
  });

  it("counts other accepted splits: the second one gets only what's still left", () => {
    let p = acceptWithGoals(base(), 1, 15_000); // Dec 5 first: $150
    p = acceptWithGoals(p, 0, 50_000); // Nov 23 asks $500, $50 left
    const [nov, dec] = windfallSplits(base()).map((w) => w.key!);
    expect(leg(decision(p, dec).legs, "goals")).toBe(15_000);
    expect(leg(decision(p, nov).legs, "goals")).toBe(5_000);
    expect(total(decision(p, nov).legs)).toBe(200_000);
  });

  it("re-accepting a split doesn't count its own earlier amount against itself", () => {
    let p = acceptWithGoals(base(), 0, 20_000);
    p = acceptWithGoals(p, 0, 20_000);
    expect(leg(decision(p, windfallSplits(base())[0].key!).legs, "goals")).toBe(20_000);
  });

  it("still caps a stored split that asks for too much (e.g. the goal was reached since)", () => {
    const key = windfallSplits(base())[0].key!;
    const d: PaydayDecision = {
      key, basisCents: 200_000, adjusted: true, acceptedAt: "2026-11-13", done: {},
      legs: [{ kind: "tax", amountCents: 60_000, toAccountId: "tax" }, { kind: "goals", amountCents: 100_000, toAccountId: "trip" }, { kind: "keep", amountCents: 40_000, toAccountId: "chk" }],
    };
    const p = { ...base(), paydays: [d] };
    const shown = windfallSplits(p).find((w) => w.key === key)!;
    expect(leg(shown.legs, "goals")).toBe(20_000);
    expect(leg(shown.legs, "keep")).toBe(120_000);
    expect(total(shown.legs)).toBe(200_000);
    const toTrip = paydayPlan(p).events.filter((e) => e.toAccountId === "trip").reduce((s, e) => s - e.amount.base, 0);
    expect(toTrip).toBe(20_000);
  });

  it("puts nothing toward a goal that's already reached", () => {
    const reached = base({ accounts: base().accounts.map((a) => (a.id === "trip" ? { ...a, balanceCents: 300_000 } : a)) });
    expect(goalRoomLeft(reached)).toBe(0);
    const p = acceptWithGoals(reached, 0, 30_000);
    expect(leg(decision(p, windfallSplits(reached)[0].key!).legs, "goals")).toBe(0);
    expect(total(decision(p, windfallSplits(reached)[0].key!).legs)).toBe(200_000);
  });
});
