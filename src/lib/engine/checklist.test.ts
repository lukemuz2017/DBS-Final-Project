// The Checklist: accepted splits grouped by what's left, "I made all these moves",
// skipping a move, and how firmly to remind. Money must stay conserved throughout, and a
// skipped move must leave the forecast (the money stays in checking).

import { describe, expect, it } from "vitest";
import { acceptSplit, gotPaid, skipAll, skipStep, tickAll, tickStep } from "../paydays";
import type { Profile } from "../types";
import { checklist, checklistGroups, decisionFor, overdueSteps, pendingMoves } from "./actuals";
import { forecast } from "./forecast";
import { forecastWithPlan, goalRoomLeft, windfallSplits } from "./plan";

// $2,000 client payments on Nov 23 and Dec 5; a trip fund that needs $2,000 more.
function base(over: Partial<Profile> = {}): Profile {
  return {
    slug: "freelance", name: "T", initials: "T", role: "", city: "", neighborhood: "", blurb: "",
    profileType: "freelance",
    today: "2026-11-13",
    runwayTargetWeeks: 4,
    rangeConfidence: 80,
    accounts: [
      { id: "chk", institution: "Bank", name: "Checking", mask: "1", type: "checking", tier: "operating", balanceCents: 1_000_000, balanceAsOf: "2026-11-13T12:00:00Z" },
      { id: "tax", institution: "Bank", name: "Tax savings", mask: "2", type: "savings", tier: "reserve", balanceCents: 200_000, balanceAsOf: "2026-11-13T12:00:00Z" },
      { id: "trip", institution: "Bank", name: "Trip fund", mask: "3", type: "savings", tier: "reserve", purpose: "goals", balanceCents: 100_000, balanceAsOf: "2026-11-13T12:00:00Z" },
    ],
    incomeStreams: [{ id: "client", name: "Client", kind: "freelance_client", cadence: "irregular", confidence: "likely", amountSpreadCents: 0, taxWithheld: false, payments: [{ expectedDate: "2026-11-23", amountCents: 200_000 }, { expectedDate: "2026-12-05", amountCents: 200_000 }], summary: "" }],
    recurringBills: [],
    plannedEvents: [],
    spending: { weeklyMeanCents: 20_000, weeklySdCents: 0 },
    goals: [{ id: "g", name: "Trip", kind: "travel", targetCents: 300_000, targetDate: "2027-01-31", savedCents: 0, monthlyContributionCents: 0, accountId: "trip" }],
    transactions: [],
    tax: { setAsidePct: 30, receivedThisPeriodCents: 0, periodLabel: "", periodEnd: "2026-12-31", dueDate: "2027-01-15", reserveAccountId: "tax", note: "" },
    ...over,
  };
}
const bal = (p: Profile, id: string) => p.accounts.find((a) => a.id === id)!.balanceCents;
const total = (p: Profile) => p.accounts.reduce((s, a) => s + a.balanceCents, 0);
/** Accept the first payment's split as suggested, then it lands today. */
function landed(p0 = base()) {
  const w = windfallSplits(p0)[0];
  const p = gotPaid(acceptSplit(p0, w), w, 200_000, p0.today, "Client");
  return { p, key: w.key! };
}

describe("checklist groups", () => {
  it("an accepted payment waits, is ready once it lands, and is done once every move is made", () => {
    const p0 = base();
    const w = windfallSplits(p0)[0];
    const accepted = acceptSplit(p0, w);
    expect(checklistGroups(accepted).waiting.map((e) => e.d.key)).toEqual([w.key]);
    expect(checklistGroups(accepted).ready).toHaveLength(0);

    const { p, key } = landed();
    expect(checklistGroups(p).ready.map((e) => e.d.key)).toEqual([key]);
    expect(checklistGroups(p).waiting).toHaveLength(0);

    const made = tickAll(p, key);
    expect(checklistGroups(made).ready).toHaveLength(0);
    expect(checklistGroups(made).done.map((e) => e.d.key)).toEqual([key]);
  });

  it("drops a finished payment from Done after 30 days", () => {
    const { p, key } = landed();
    const made = tickAll(p, key);
    expect(checklistGroups({ ...made, today: "2026-12-13" }).done).toHaveLength(1);
    expect(checklistGroups({ ...made, today: "2026-12-14" }).done).toHaveLength(0);
  });

  it("never lists the implicit tax-only split of a payment nobody accepted", () => {
    const p0 = base();
    const w = windfallSplits(p0)[0];
    const p = gotPaid(p0, w, 200_000, p0.today, "Client");
    // gotPaid accepts the suggested split, so it's the user's: it's listed once.
    expect(checklistGroups(p).ready).toHaveLength(1);
  });
});

describe("I made all these moves", () => {
  it("ticks every move, moves typed-in balances by exactly the split, and leaves nothing pending", () => {
    const { p, key } = landed();
    const steps = checklist(p, decisionFor(p, key)!).steps;
    expect(steps.length).toBeGreaterThan(1);
    const made = tickAll(p, key);
    expect(checklist(made, decisionFor(made, key)!).steps.every((s) => s.status === "done")).toBe(true);
    expect(pendingMoves(made).filter((m) => m.key === key)).toHaveLength(0);
    // Each account changed by exactly its steps; nothing created or lost.
    const out = steps.reduce((s, x) => s + x.amountCents, 0);
    expect(bal(made, "chk")).toBe(bal(p, "chk") - out);
    for (const s of steps) expect(bal(made, s.toAccountId) - bal(p, s.toAccountId)).toBe(steps.filter((x) => x.toAccountId === s.toAccountId).reduce((t, x) => t + x.amountCents, 0));
    expect(total(made)).toBe(total(p));
  });

  it("is the same as ticking each move, and doesn't touch a skipped one", () => {
    const { p, key } = landed();
    const kinds = checklist(p, decisionFor(p, key)!).steps.map((s) => s.kind);
    const skipped = skipStep(p, key, kinds[0], true);
    const all = tickAll(skipped, key);
    let oneByOne = skipped;
    for (const k of kinds.slice(1)) oneByOne = tickStep(oneByOne, key, k, true);
    expect(all.accounts).toEqual(oneByOne.accounts);
    expect(checklist(all, decisionFor(all, key)!).steps.find((s) => s.kind === kinds[0])!.status).toBe("skipped");
  });
});

describe("skipping a move", () => {
  it("leaves the money in checking: the move drops out of pending moves and the forecast", () => {
    const { p, key } = landed();
    const goals = checklist(p, decisionFor(p, key)!).steps.find((s) => s.kind === "goals")!;
    expect(goals).toBeDefined();
    const before = forecastWithPlan(p).weeks[0].endBase;
    const q = skipStep(p, key, "goals", true);
    expect(pendingMoves(q).some((m) => m.key === key && m.kind === "goals")).toBe(false);
    // Checking keeps what the move would have taken out tomorrow.
    expect(forecastWithPlan(q).weeks[0].endBase).toBe(before + goals.amountCents);
    // Balances don't move: nothing was made.
    expect(q.accounts).toEqual(p.accounts);
  });

  it("un-skipping brings the move back", () => {
    const { p, key } = landed();
    const q = skipStep(skipStep(p, key, "goals", true), key, "goals", false);
    expect(pendingMoves(q)).toEqual(pendingMoves(p));
    expect(forecastWithPlan(q).weeks.map((w) => w.endBase)).toEqual(forecastWithPlan(p).weeks.map((w) => w.endBase));
  });

  it("a skipped goals move frees the goal room it held", () => {
    const { p, key } = landed();
    const goals = checklist(p, decisionFor(p, key)!).steps.find((s) => s.kind === "goals")!;
    expect(goalRoomLeft(skipStep(p, key, "goals", true))).toBe(goalRoomLeft(p) + goals.amountCents);
  });

  it("a skipped tax set-aside leaves tax savings short: the tax bill takes that much more from checking", () => {
    // Tax savings starts empty, so the bill needs this set-aside.
    const { p, key } = landed(base({ accounts: base().accounts.map((a) => (a.id === "tax" ? { ...a, balanceCents: 0 } : a)) }));
    const tax = checklist(p, decisionFor(p, key)!).steps.find((s) => s.kind === "tax")!;
    const q = skipStep(p, key, "tax", true);
    const taxBill = (x: Profile) => forecast(x).events.find((e) => e.kind === "tax")!;
    // The bill is the same; tax savings covers less of it.
    expect(taxBill(q).amount.base).toBe(taxBill(p).amount.base);
    expect((taxBill(p).earmarkedCents ?? 0) - (taxBill(q).earmarkedCents ?? 0)).toBe(tax.amountCents);
  });

  it("can't skip a move already made (untick it first), and skipAll skips every move left", () => {
    const { p, key } = landed();
    const made = tickStep(p, key, "tax", true);
    expect(skipStep(made, key, "tax", true)).toBe(made);
    const rest = skipAll(made, key);
    const steps = checklist(rest, decisionFor(rest, key)!).steps;
    expect(steps.find((s) => s.kind === "tax")!.status).toBe("done");
    expect(steps.filter((s) => s.kind !== "tax").every((s) => s.status === "skipped")).toBe(true);
    expect(checklistGroups(rest).done.map((e) => e.d.key)).toEqual([key]);
  });

  it("can't tick a skipped move without un-skipping it", () => {
    const { p, key } = landed();
    const q = skipStep(p, key, "tax", true);
    expect(tickStep(q, key, "tax", true)).toBe(q);
  });

  it("can't skip a move the bank already shows", () => {
    const { p, key } = landed();
    const tax = checklist(p, decisionFor(p, key)!).steps.find((s) => s.kind === "tax")!;
    const seen: Profile = {
      ...p,
      transactions: [
        { id: "t-out", accountId: "chk", postedDate: p.today, amountCents: -tax.amountCents, merchant: "Transfer to tax savings", category: "", isInternalTransfer: true },
        { id: "t-in", accountId: "tax", postedDate: p.today, amountCents: tax.amountCents, merchant: "Transfer from checking", category: "", isInternalTransfer: true },
        ...p.transactions,
      ],
    };
    expect(checklist(seen, decisionFor(seen, key)!).steps.find((s) => s.kind === "tax")!.status).toBe("seen");
    expect(skipStep(seen, key, "tax", true)).toBe(seen);
  });
});

describe("nudges", () => {
  it("are new, then late after 3 days, then stale after 7", () => {
    const { p } = landed();
    const level = (today: string) => overdueSteps({ ...p, today })[0]?.level;
    expect(level("2026-11-13")).toBe("new");
    expect(level("2026-11-15")).toBe("new");
    expect(level("2026-11-16")).toBe("late");
    expect(level("2026-11-19")).toBe("late");
    expect(level("2026-11-20")).toBe("stale");
  });

  it("stop once every move is made or skipped", () => {
    const { p, key } = landed();
    expect(overdueSteps(tickAll(p, key))).toHaveLength(0);
    expect(overdueSteps(skipAll(p, key))).toHaveLength(0);
  });
});
