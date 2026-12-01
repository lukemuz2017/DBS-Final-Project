// "Contributed this year" is worked out, not typed in: contribution history first, then
// deposits into the retirement account this year, then the amount saved at setup.
import { describe, expect, it } from "vitest";
import { freelance } from "../demo/freelance";
import { steady } from "../demo/steady";
import type { Profile } from "../types";
import { contributedThisYear, retirementPlan } from "./plan";

describe("contributed this year", () => {
  it("adds up this year's own contributions (not the employer match)", () => {
    expect(contributedThisYear(steady)).toBe(81_000); // 9 paychecks × $90
    expect(contributedThisYear(freelance)).toBe(300_000);
  });

  it("leaves out last year's and future-dated contributions", () => {
    const p: Profile = {
      ...steady,
      retirement: {
        ...steady.retirement!,
        contributions: [
          { date: "2025-12-19", amountCents: 50_000, source: "you" },
          { date: "2026-03-01", amountCents: 10_000, source: "you" },
          { date: "2026-03-01", amountCents: 5_000, source: "employer" },
          { date: "2026-12-01", amountCents: 70_000, source: "you" },
        ],
      },
    };
    expect(contributedThisYear(p)).toBe(10_000);
  });

  it("without history, counts money that landed in the retirement account this year", () => {
    const p: Profile = {
      ...freelance,
      retirement: { ...freelance.retirement!, contributions: undefined, ytdContributedCents: 999_999 },
      transactions: [
        { id: "a", accountId: "f-sep", postedDate: "2026-02-01", amountCents: 40_000, merchant: "Transfer in", category: "Transfer", isInternalTransfer: true },
        { id: "b", accountId: "f-sep", postedDate: "2025-11-01", amountCents: 80_000, merchant: "Transfer in", category: "Transfer", isInternalTransfer: true },
        { id: "c", accountId: "f-chk", postedDate: "2026-02-01", amountCents: -40_000, merchant: "Transfer out", category: "Transfer", isInternalTransfer: true },
      ],
    };
    expect(contributedThisYear(p)).toBe(40_000);
    expect(retirementPlan(p).ytdCents).toBe(40_000);
  });

  it("falls back to the setup amount when there's nothing else", () => {
    const p: Profile = { ...freelance, retirement: { ...freelance.retirement!, contributions: undefined, ytdContributedCents: 12_300 }, transactions: [] };
    expect(contributedThisYear(p)).toBe(12_300);
  });
});
