// Money audit, round 4 (Dec 1): "Are taxes taken out of your pay?" removed; each income
// source's taxWithheld decides (payTaxesOf / withTaxTracking in rules.ts).
import { describe, expect, it } from "vitest";
import { ALL_DEMO_PROFILES } from "../demo";
import { splitSurprise } from "../paydays";
import type { Profile, Transaction } from "../types";
import { forecast } from "./forecast";
import { payTaxesOf } from "./rules";

describe("audit round 4: tax follows the income sources", () => {
  it("a steady earner who already tracks tax on untaxed side income: a split surprise deposit is untaxed", () => {
    // Expected: when the profile has untaxed income and estimated-tax tracking on (payTaxesOf
    // is "mixed"), "Split it" on a surprise deposit should default to no tax withheld, so the
    // tax share is set aside. Before the change this user answered "Some of each" and the
    // deposit was untaxed. Now incomeDefaults() only looks at profileType, so a steady
    // earner's side-gig deposit is marked withheld and no tax is set aside on it: under-saving
    // for a real estimated-tax bill (the cautious default is to set it aside).
    const steady = ALL_DEMO_PROFILES.find((p) => p.profileType === "steady")!;
    const withTracking: Profile = {
      ...steady,
      tax: { setAsidePct: 25, receivedThisPeriodCents: 0, periodLabel: "Q4", periodEnd: "2026-12-31", dueDate: "2027-01-15", note: "" },
    };
    expect(payTaxesOf(withTracking)).toBe("mixed");
    const deposit: Transaction = { id: "t-gig", accountId: steady.accounts[0].id, postedDate: steady.today, amountCents: 80_000, merchant: "Zelle: editing job", category: "Transfer in" };
    const after = splitSurprise(withTracking, deposit);
    const added = after.incomeStreams.find((s) => s.id === `oneoff-${deposit.id}`)!;
    expect(added.taxWithheld).toBe(false);
  });

  it("every persona with untaxed income tracks estimated tax", () => {
    // Expected: with the question gone, "any income with no tax withheld" is what turns on
    // estimated-tax tracking (withTaxTracking). But it only runs when an income source is
    // saved or a surprise is split; nothing reconciles a profile as it loads. The steady
    // persona (and any saved plan whose old answer was "withheld" but has an untaxed source)
    // has untaxed side income ($600 editing job, Dec 15), payTaxesOf says "mixed", Money rules
    // shows the tax fields as on, yet p.tax is undefined: no set-aside, no estimated-tax
    // payment in the forecast, no Payday Plan tax step. Opening Money rules and pressing Save
    // would silently add tracking and change the forecast.
    for (const p of ALL_DEMO_PROFILES) {
      if (!p.incomeStreams.some((s) => !s.taxWithheld)) continue;
      expect({ slug: p.slug, tracking: Boolean(p.tax) }).toEqual({ slug: p.slug, tracking: true });
      expect(forecast(p).events.some((e) => e.kind === "tax")).toBe(true);
    }
  });
});
