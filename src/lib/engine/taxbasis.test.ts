// The tax card's "How it's figured": the parts the forecast reports must be exactly what
// the estimate was made from (received so far + still expected) × the set-aside %.

import { describe, expect, it } from "vitest";
import { ALL_DEMO_PROFILES } from "../demo";
import { ceilHundred } from "../format";
import type { Profile } from "../types";
import { forecast } from "./forecast";

describe("estimated tax basis", () => {
  const withTax = ALL_DEMO_PROFILES.filter((p) => p.tax);

  it.each(withTax.map((p) => ({ name: p.slug, p })))("adds up to the estimate for $name", ({ p }) => {
    const t = forecast(p).tax;
    if (!t) return; // due date outside the 12 weeks
    const b = t.basis!;
    expect(b.pct).toBe(p.tax!.setAsidePct);
    expect(t.amount).toBe(ceilHundred(((b.receivedCents + b.expectedCents) * b.pct) / 100));
    expect(b.receivedCents).toBeGreaterThanOrEqual(p.tax!.receivedThisPeriodCents);
  });

  it("moves with the received amount you enter", () => {
    const p = withTax[0];
    const more: Profile = { ...p, tax: { ...p.tax!, receivedThisPeriodCents: p.tax!.receivedThisPeriodCents + 100_000 } };
    const a = forecast(p).tax!.basis!;
    const b = forecast(more).tax!.basis!;
    expect(b.receivedCents - a.receivedCents).toBe(100_000);
    expect(b.expectedCents).toBe(a.expectedCents);
  });
});
