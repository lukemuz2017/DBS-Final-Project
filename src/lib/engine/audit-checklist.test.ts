// Money-auditor findings (Nov 27): the Checklist (skipping a move, "I made them all").
// Every test here failed on the code it was written against. Each states the expected
// behaviour and why.

import { describe, expect, it } from "vitest";
import { acceptSplit, gotPaid, skipStep, tickAll } from "../paydays";
import type { Account, PaydayLegKind, Profile, Transaction } from "../types";
import { checklist, decisionFor, pendingMoves } from "./actuals";
import { forecastWithPlan, windfallSplits } from "./plan";

// Three $2,000 client payments (Nov 13 = today, Nov 27, Dec 5); an emergency fund, a trip
// fund and a SEP IRA with little room left, so buffer, goals and retirement all bind.
function base(over: Partial<Profile> = {}): Profile {
  return {
    slug: "freelance", name: "T", initials: "T", role: "", city: "", neighborhood: "", blurb: "",
    profileType: "freelance",
    today: "2026-11-13",
    runwayTargetWeeks: 66,
    rangeConfidence: 80,
    accounts: [
      { id: "chk", institution: "Bank", name: "Checking", mask: "1", type: "checking", tier: "operating", balanceCents: 1_000_000, balanceAsOf: "2026-11-13T12:00:00Z" },
      { id: "tax", institution: "Bank", name: "Tax savings", mask: "2", type: "savings", tier: "reserve", balanceCents: 200_000, balanceAsOf: "2026-11-13T12:00:00Z" },
      { id: "ef", institution: "Bank", name: "Emergency", mask: "4", type: "savings", tier: "reserve", purpose: "emergency", balanceCents: 0, balanceAsOf: "2026-11-13T12:00:00Z" },
      { id: "trip", institution: "Bank", name: "Trip fund", mask: "3", type: "savings", tier: "reserve", purpose: "goals", balanceCents: 50_000, balanceAsOf: "2026-11-13T12:00:00Z" },
      { id: "ira", institution: "Bank", name: "SEP IRA", mask: "5", type: "investment", tier: "excluded", balanceCents: 0, balanceAsOf: "2026-11-13T12:00:00Z" } as Account,
    ],
    incomeStreams: [{ id: "client", name: "Client", kind: "freelance_client", cadence: "irregular", confidence: "certain", amountSpreadCents: 0, taxWithheld: false, payments: [{ expectedDate: "2026-11-13", amountCents: 200_000 }, { expectedDate: "2026-11-27", amountCents: 200_000 }, { expectedDate: "2026-12-05", amountCents: 200_000 }], summary: "" }],
    recurringBills: [],
    plannedEvents: [],
    spending: { weeklyMeanCents: 20_000, weeklySdCents: 0 },
    goals: [],
    transactions: [],
    tax: { setAsidePct: 30, receivedThisPeriodCents: 0, periodLabel: "", periodEnd: "2026-12-31", dueDate: "2027-01-15", reserveAccountId: "tax", note: "" },
    ...over,
  };
}
const legsOf = (p: Profile, key: string) => Object.fromEntries((windfallSplits(p).find((w) => w.key === key)?.legs ?? []).map((l) => [l.kind, l.amountCents]));
const total = (p: Profile) => p.accounts.reduce((s, a) => s + a.balanceCents, 0);

/** The first payment's split accepted as suggested, landed today. */
function landed(p0: Profile) {
  const w = windfallSplits(p0)[0];
  return { p: gotPaid(acceptSplit(p0, w), w, w.amountCents, p0.today, "Client"), key: w.key! };
}

/**
 * Skipping a move must be the same, for every later payment, as accepting the split with
 * that leg left in checking ("keep"): either way the money never left checking. Builds both.
 */
function skippedVsKept(p0: Profile, kind: PaydayLegKind) {
  const { p, key } = landed(p0);
  const d = decisionFor(p, key)!;
  const amt = d.legs.find((l) => l.kind === kind)?.amountCents ?? 0;
  expect(amt).toBeGreaterThan(0);
  const skipped = skipStep(p, key, kind, true);
  const w = windfallSplits(p).find((x) => x.key === key)!;
  const keepLegs = d.legs.map((l) => (l.kind === kind ? { ...l, amountCents: 0 } : l.kind === "keep" ? { ...l, amountCents: l.amountCents + amt } : l));
  if (!keepLegs.some((l) => l.kind === "keep")) keepLegs.push({ kind: "keep", amountCents: amt, toAccountId: "chk" });
  const kept = acceptSplit(p, w, { legs: keepLegs, adjusted: true });
  // Same balances, same pending moves: only the plan's bookkeeping can differ.
  expect(skipped.accounts).toEqual(kept.accounts);
  expect(pendingMoves(skipped).map((m) => [m.kind, m.amountCents])).toEqual(pendingMoves(kept).map((m) => [m.kind, m.amountCents]));
  return { skipped, kept, later: windfallSplits(p0).slice(1).map((x) => x.key!) };
}

describe("audit: a skipped move frees what it reserved for later payments", () => {
  // plan.ts reserves accepted splits first from `d.legs` (bufferGap, retirementRoom,
  // goalsByMonth via checklist().goalsCents), ignoring `d.skipped`. A skipped move never
  // happened, so it must not use up the buffer gap, retirement room or the month's goal
  // pace: later payments should be offered exactly what they'd get had the leg been kept
  // in checking. Today the skipped money is treated as saved and later payments save less.

  it("skipped buffer move: later payments still top up the buffer", () => {
    const { skipped, kept, later } = skippedVsKept(base(), "buffer");
    for (const k of later) expect(legsOf(skipped, k).buffer ?? 0, k).toBe(legsOf(kept, k).buffer ?? 0);
  });

  it("skipped retirement move: later payments still get the retirement room it held", () => {
    const p0 = base({ retirement: { plan: "sep_ira", accountId: "ira", ytdContributedCents: 0, estNetProfitCents: 100_000 } });
    const { skipped, kept, later } = skippedVsKept(p0, "retirement");
    for (const k of later) expect(legsOf(skipped, k).retirement ?? 0, k).toBe(legsOf(kept, k).retirement ?? 0);
  });

  it("skipped goals move: it doesn't count toward this month's goal pace", () => {
    const p0 = base({
      runwayTargetWeeks: 4,
      accounts: base().accounts.map((a) => (a.id === "trip" ? { ...a, balanceCents: 100_000 } : a)),
      goals: [{ id: "g", name: "Trip", kind: "travel", targetCents: 300_000, targetDate: "2027-01-31", savedCents: 0, monthlyContributionCents: 0, accountId: "trip" }],
    });
    const { skipped, kept, later } = skippedVsKept(p0, "goals");
    // Nov 27 is in the same month as the skipped move: it should pick up the goal pace.
    for (const k of later) expect(legsOf(skipped, k).goals ?? 0, k).toBe(legsOf(kept, k).goals ?? 0);
  });
});

describe("audit: a skipped step doesn't claim another payment's bank transfer", () => {
  // Two $2,000 payments land Nov 10 and Nov 12 on a synced account; both splits set aside
  // $600 for tax. The user skips the first payment's tax move and makes the second's: one
  // $600 transfer on Nov 12. Expected: that transfer is the second payment's (the only one
  // still to do), so no tax move is pending. Today the skipped step (oldest first) claims
  // it as "seen", the second stays "todo", and the forecast takes another $600 out of
  // checking tomorrow: the same transfer counted twice.
  it("a transfer the bank shows goes to the step still to do, not the skipped one", () => {
    const sync = (a: Account): Account => ({ ...a, connectionId: "c1" });
    const tx = (id: string, accountId: string, postedDate: string, amountCents: number, extra: Partial<Transaction> = {}): Transaction => ({ id, accountId, postedDate, amountCents, merchant: id, category: "", ...extra });
    const p0 = base({
      runwayTargetWeeks: 4,
      accounts: base().accounts.map(sync),
      incomeStreams: [{ id: "client", name: "Client", kind: "freelance_client", cadence: "irregular", confidence: "certain", amountSpreadCents: 0, taxWithheld: false, payments: [{ expectedDate: "2026-11-10", amountCents: 200_000 }, { expectedDate: "2026-11-12", amountCents: 200_000 }], summary: "" }],
      transactions: [tx("dep-a", "chk", "2026-11-10", 200_000, { merchant: "Client" }), tx("dep-b", "chk", "2026-11-12", 200_000, { merchant: "Client" })],
    });
    const [a, b] = windfallSplits(p0);
    expect(a.receipt && b.receipt).toBeTruthy();
    let p = acceptSplit(acceptSplit(p0, a), b);
    expect(checklist(p, decisionFor(p, a.key!)!).steps.find((s) => s.kind === "tax")!.amountCents).toBe(60_000);
    expect(checklist(p, decisionFor(p, b.key!)!).steps.find((s) => s.kind === "tax")!.amountCents).toBe(60_000);
    p = skipStep(p, a.key!, "tax", true);
    p = {
      ...p,
      transactions: [
        ...p.transactions,
        tx("out", "chk", "2026-11-12", -60_000, { isInternalTransfer: true }),
        tx("in", "tax", "2026-11-12", 60_000, { isInternalTransfer: true }),
      ],
    };
    expect(pendingMoves(p).filter((m) => m.kind === "tax")).toEqual([]);
  });
});

describe("audit: I made them all on a paused checklist", () => {
  // A different amount landed ($500 instead of $2,000): the checklist is paused until the
  // split is re-accepted (design-decisions: "A different amount pauses the checklist until
  // re-accepted"). The stale reminder's "I made them all" calls tickAll, which ticks the
  // old split's moves and, on typed-in accounts, moves the old amounts out of checking:
  // more than landed. Expected: tickAll does nothing while the checklist is paused.
  it("doesn't move the old split's amounts when a different amount landed", () => {
    const p0 = base({ runwayTargetWeeks: 4, goals: [{ id: "g", name: "Trip", kind: "travel", targetCents: 300_000, targetDate: "2027-01-31", savedCents: 0, monthlyContributionCents: 0, accountId: "trip" }] });
    const w = windfallSplits(p0)[0];
    const p = gotPaid(acceptSplit(p0, w), w, 50_000, p0.today, "Client");
    const list = checklist(p, decisionFor(p, w.key!)!);
    expect(list.paused).toBeDefined();
    const out = list.steps.reduce((s, x) => s + x.amountCents, 0);
    expect(out).toBeGreaterThan(50_000);
    const q = tickAll(p, w.key!);
    expect(total(q)).toBe(total(p));
    expect(q.accounts).toEqual(p.accounts);
  });
});

describe("audit: skipping before the money lands", () => {
  // skipStep accepts a step of a split whose money hasn't landed (status "todo"). Before it
  // lands, the forecast and goal room still use the accepted legs (acceptedUpcoming), so
  // the skip is ignored; the day it lands it silently takes effect. "The money stays where
  // it landed" only means something once it has: refuse the skip until then (the UI only
  // offers it after landing; the engine should agree).
  it("is refused, or the forecast honours it", () => {
    const p0 = base({ runwayTargetWeeks: 4, goals: [{ id: "g", name: "Trip", kind: "travel", targetCents: 300_000, targetDate: "2027-01-31", savedCents: 0, monthlyContributionCents: 0, accountId: "trip" }] });
    // The first upcoming payment with a goals move (Nov 27 has none: Nov 13 uses November's pace).
    const w = windfallSplits(p0).find((x) => !x.receipt && x.event.date.base > p0.today && x.legs.some((l) => l.kind === "goals"))!;
    expect(w.receipt).toBeUndefined();
    const accepted = acceptSplit(p0, w);
    expect(decisionFor(accepted, w.key!)!.legs.some((l) => l.kind === "goals")).toBe(true);
    const q = skipStep(accepted, w.key!, "goals", true);
    const ends = (x: Profile) => forecastWithPlan(x).weeks.map((wk) => wk.endBase);
    expect(q === accepted || JSON.stringify(ends(q)) !== JSON.stringify(ends(accepted))).toBe(true);
  });
});
