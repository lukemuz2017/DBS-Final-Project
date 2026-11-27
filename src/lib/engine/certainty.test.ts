// Certain income is the exact amount on the exact date in every case. Only Likely income
// is hedged by its amount range and its earliest/latest dates.

import { describe, expect, it } from "vitest";
import type { Confidence, Profile } from "../types";
import { forecast } from "./forecast";

function withIncome(confidence: Confidence): Profile {
  return {
    slug: "freelance", name: "T", initials: "T", role: "", city: "", neighborhood: "", blurb: "",
    profileType: "freelance",
    today: "2026-11-13",
    runwayTargetWeeks: 17,
    rangeConfidence: 80,
    accounts: [{ id: "chk", institution: "Bank", name: "Checking", mask: "", type: "checking", tier: "operating", balanceCents: 100_000, balanceAsOf: "2026-11-13T00:00:00Z" }],
    incomeStreams: [{
      id: "c", name: "Client", kind: "freelance_client", cadence: "irregular", confidence, amountSpreadCents: 15_000, taxWithheld: true,
      payments: [{ expectedDate: "2026-11-20", earliestDate: "2026-11-18", latestDate: "2026-12-04", amountCents: 90_000 }], summary: "",
    }],
    recurringBills: [],
    plannedEvents: [],
    spending: { weeklyMeanCents: 0, weeklySdCents: 0 },
    goals: [],
    transactions: [],
  };
}
const pay = (p: Profile) => forecast(p).events.find((e) => e.sourceId === "c")!;

describe("income certainty", () => {
  it("counts a Certain payment at its exact amount and date in every case, whatever range was entered", () => {
    const e = pay(withIncome("certain"));
    expect(e.amount).toEqual({ low: 90_000, base: 90_000, high: 90_000 });
    expect(e.date).toEqual({ low: "2026-11-20", base: "2026-11-20", high: "2026-11-20" });
    expect(e.included).toEqual({ low: true, base: true, high: true });
  });

  it("hedges a Likely payment: latest and lowest in the low case, earliest and highest in the high case", () => {
    const e = pay(withIncome("likely"));
    expect(e.amount).toEqual({ low: 75_000, base: 90_000, high: 105_000 });
    expect(e.date).toEqual({ low: "2026-12-04", base: "2026-11-20", high: "2026-11-18" });
  });

  it("a Certain payment in a Likely stream is exact; a Likely one in a Certain stream is hedged", () => {
    const p = withIncome("likely");
    p.incomeStreams[0].payments[0].confidence = "certain";
    expect(pay(p).amount.low).toBe(90_000);
    const q = withIncome("certain");
    q.incomeStreams[0].payments[0].confidence = "likely";
    expect(pay(q).amount.low).toBe(75_000);
  });
});

describe("retired: Not counted yet", () => {
  it("reads plans saved with it as Likely", async () => {
    const { validatePlanData } = await import("../store/planData");
    const p = withIncome("likely");
    const saved = JSON.parse(JSON.stringify({ incomeStreams: [{ ...p.incomeStreams[0], confidence: "uncertain", payments: [{ ...p.incomeStreams[0].payments[0], confidence: "uncertain" }] }], accounts: [], recurringBills: [], plannedEvents: [], goals: [] }));
    const data = validatePlanData(saved);
    expect(data.incomeStreams[0].confidence).toBe("likely");
    expect(data.incomeStreams[0].payments[0].confidence).toBe("likely");
  });
});
