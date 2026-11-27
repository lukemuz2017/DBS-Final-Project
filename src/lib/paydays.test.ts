import { describe, expect, it } from "vitest";
import { ALL_DEMO_PROFILES } from "./demo";
import { checklist, decisionFor, incoming, receivedKeys, surprises } from "./engine/actuals";
import { forecast } from "./engine/forecast";
import { forecastWithPlan, windfallSplits } from "./engine/plan";
import { acceptSplit, gotPaid, ignoreDeposit, linkDeposit, simulateDeposit, splitSurprise, tickStep, unacceptSplit } from "./paydays";
import type { Profile } from "./types";

// Jordan (freelance demo): the first split is the holiday mini-sessions payment.
const jordan = ALL_DEMO_PROFILES.find((p) => p.slug === "freelance")!;
const first = (p: Profile) => windfallSplits(p)[0];
const total = (p: Profile) => p.accounts.filter((a) => a.type === "checking" || a.type === "savings").reduce((s, a) => s + a.balanceCents, 0);

describe("accepting a split", () => {
  it("stores the suggested amounts and accounts, and the forecast keeps the same numbers", () => {
    const w = first(jordan);
    const p = acceptSplit(jordan, w);
    const d = decisionFor(p, w.key!)!;
    expect(d.basisCents).toBe(w.amountCents);
    expect(d.legs.reduce((s, l) => s + l.amountCents, 0)).toBe(w.amountCents);
    expect(first(p).accepted).toBeDefined();
    expect(forecastWithPlan(p).weeks.map((x) => x.endBase)).toEqual(forecastWithPlan(jordan).weeks.map((x) => x.endBase));
  });

  it("uses adjusted amounts in the forecast", () => {
    const w = first(jordan);
    const tax = w.legs.find((l) => l.kind === "tax")!;
    const keepBefore = w.legs.find((l) => l.kind === "keep")?.amountCents ?? 0;
    const legs = w.legs.map((l) => (l.kind === "tax" ? { ...l, amountCents: tax.amountCents - 10_000 } : l.kind === "keep" ? { ...l, amountCents: keepBefore + 10_000 } : l));
    const p = acceptSplit(jordan, w, { legs, adjusted: true });
    // $100 less set aside for tax stays in checking from that payment on (before the
    // rest of the Payday Plan decides what to do with it).
    const diff = forecast(p).weeks.at(-1)!.endBase - forecast(jordan).weeks.at(-1)!.endBase;
    expect(diff).toBe(10_000);
    expect(first(p).legs.find((l) => l.kind === "tax")!.amountCents).toBe(tax.amountCents - 10_000);
    expect(first(p).legs.find((l) => l.kind === "keep")!.amountCents).toBe(keepBefore + 10_000);
  });

  it("can be undone until money has moved", () => {
    const w = first(jordan);
    const p = acceptSplit(jordan, w);
    expect(unacceptSplit(p, w.key!).paydays).toEqual([]);
    const paid = gotPaid(p, w, w.amountCents, jordan.today, "Minis");
    expect(unacceptSplit(paid, w.key!)).toBe(paid);
  });
});

describe("I got paid, then the checklist", () => {
  const w = first(jordan);
  const paid = gotPaid(jordan, w, w.amountCents, jordan.today, "Holiday mini-sessions");

  it("records the payment, adds it to checking, and the forecast doesn't count it twice", () => {
    expect(receivedKeys(paid).has(w.key!)).toBe(true);
    expect(total(paid) - total(jordan)).toBe(w.amountCents);
    expect(paid.transactions[0]).toMatchObject({ amountCents: w.amountCents, category: "Income" });
  });

  it("lists a transfer for every part that doesn't stay in checking", () => {
    const steps = checklist(paid, decisionFor(paid, w.key!)!).steps;
    const leaving = w.legs.filter((l) => l.kind !== "keep" && l.kind !== "spend");
    expect(steps.map((s) => s.kind)).toEqual(leaving.map((l) => l.kind));
    expect(steps.every((s) => s.status === "todo")).toBe(true);
  });

  it("moves the money between typed-in accounts when ticked (and back when unticked), conserving the total", () => {
    const step = checklist(paid, decisionFor(paid, w.key!)!).steps[0];
    const ticked = tickStep(paid, w.key!, step.kind, true);
    const bal = (p: Profile, id: string) => p.accounts.find((a) => a.id === id)!.balanceCents;
    expect(bal(ticked, step.fromAccountId) - bal(paid, step.fromAccountId)).toBe(-step.amountCents);
    expect(bal(ticked, step.toAccountId) - bal(paid, step.toAccountId)).toBe(step.amountCents);
    expect(checklist(ticked, decisionFor(ticked, w.key!)!).steps[0].status).toBe("done");
    // Cash only leaves checking + savings if it went to retirement (an investment account).
    const toInvestment = ticked.accounts.find((a) => a.id === step.toAccountId)!.type === "investment";
    expect(total(ticked)).toBe(total(paid) - (toInvestment ? step.amountCents : 0));
    const unticked = tickStep(ticked, w.key!, step.kind, false);
    expect(unticked.accounts).toEqual(paid.accounts);
  });

  it("keeps the dashboard forecast the same when you tick a transfer off", () => {
    const step = checklist(paid, decisionFor(paid, w.key!)!).steps[0];
    const ticked = tickStep(paid, w.key!, step.kind, true);
    expect(forecastWithPlan(ticked).weeks.map((x) => x.endBase)).toEqual(forecastWithPlan(paid).weeks.map((x) => x.endBase));
  });

  it("only notes the tick on a synced account; the bank moves the money", () => {
    const synced: Profile = { ...paid, accounts: paid.accounts.map((a) => (a.tier === "operating" ? { ...a, connectionId: "c1" } : a)) };
    const step = checklist(synced, decisionFor(synced, w.key!)!).steps[0];
    const ticked = tickStep(synced, w.key!, step.kind, true);
    expect(ticked.accounts).toEqual(synced.accounts);
    expect(checklist(ticked, decisionFor(ticked, w.key!)!).steps[0].status).toBe("waiting");
  });

  it("pauses the checklist when a different amount landed, until it's re-accepted", () => {
    const short = gotPaid(jordan, w, w.amountCents - 5_000, jordan.today, "Minis");
    expect(checklist(short, decisionFor(short, w.key!)!).paused).toEqual({ receivedCents: w.amountCents - 5_000, basisCents: w.amountCents });
    const reaccepted = acceptSplit(short, windfallSplits(short).find((x) => x.key === w.key)!);
    expect(checklist(reaccepted, decisionFor(reaccepted, w.key!)!).paused).toBeUndefined();
  });
});

describe("the demo's 'Try it' stories", () => {
  const next = first(jordan);
  const streamName = next.event.sourceName ?? next.event.label;

  it("a client pays as planned: the deposit is matched by itself and lands on the Payday Plan", () => {
    const paid = simulateDeposit(jordan, streamName, next.amountCents);
    expect(receivedKeys(paid).has(next.key!)).toBe(true);
    expect(windfallSplits(paid).find((w) => w.key === next.key)!.receipt).toMatchObject({ amountCents: next.amountCents, source: "bank" });
    expect(surprises(paid)).toEqual([]);
  });

  const surprise = simulateDeposit(jordan, "Venmo: Delgado family (engagement shoot)", 240_000);
  const t = surprise.transactions[0];

  it("money nobody planned for raises an alert", () => {
    expect(surprises(surprise).map((x) => x.id)).toEqual([t.id]);
  });

  it("'Split it' makes it a payment: tax set aside first, counted in the tax estimate, and not counted twice", () => {
    const split = splitSurprise(surprise, t);
    expect(surprises(split)).toEqual([]);
    const w = windfallSplits(split).find((x) => x.receipt?.transactionId === t.id)!;
    expect(w.legs[0]).toMatchObject({ kind: "tax", amountCents: 72_000 });
    // The tax estimate grows by about 30% of $2,400 (the estimate rounds up to $100).
    expect(Math.abs(forecast(split).tax!.amount - forecast(jordan).tax!.amount - 72_000)).toBeLessThan(10_000);
    // Checking holds the $2,400 once, less the $720 set aside for tax.
    const ends = (p: Profile) => forecast(p).weeks.map((x) => x.endBase);
    expect(ends(split).map((v, i) => v - ends(jordan)[i])).toEqual(ends(jordan).map(() => 240_000 - 72_000));
  });

  it("'Not income' clears the alert and leaves tax alone", () => {
    const ignored = ignoreDeposit(surprise, t.id);
    expect(surprises(ignored)).toEqual([]);
    expect(forecast(ignored).tax!.amount).toBe(forecast(jordan).tax!.amount);
  });

  it("'It was Halden' links it to that payment, which leaves the forecast", () => {
    const halden = incoming(surprise).items.find((i) => i.streamId === "f-halden")!;
    const linked = linkDeposit(surprise, t.id, halden.key);
    expect(surprises(linked)).toEqual([]);
    expect(receivedKeys(linked).has(halden.key)).toBe(true);
    expect(forecast(linked).events.some((e) => e.paymentKey === halden.key && e.kind === "income")).toBe(false);
  });
});

describe("accepted splits are commitments; the rest fill around them in date order", () => {
  // Everything after tax toward the $2,500 camera-body goal (up to cap).
  const goalHeavy = (p: Profile, idx: number, cap = 250_000) => {
    const w = windfallSplits(p)[idx];
    const others = w.legs.filter((l) => l.kind === "tax");
    const used = others.reduce((s, l) => s + l.amountCents, 0);
    const goal = Math.min(cap, w.amountCents - used);
    return acceptSplit(p, w, { legs: [...others, { kind: "goals", label: "Goal", amountCents: goal, toAccountId: "f-goals" }, { kind: "keep", label: "Keep", amountCents: w.amountCents - used - goal }], adjusted: true });
  };
  const goalOf = (w: ReturnType<typeof windfallSplits>[number]) => w.legs.find((l) => l.kind === "goals")?.amountCents ?? 0;
  const totalGoal = (p: Profile) => windfallSplits(p).reduce((s, w) => s + goalOf(w), 0);
  const GOAL_LEFT = 250_000; // Jordan has $0 saved toward it

  it("accepting an earlier payment's bigger goal amount shrinks the later suggestions", () => {
    const before = windfallSplits(jordan);
    expect(goalOf(before[1])).toBeGreaterThan(0); // Nov 30 suggests some goal money
    const p = goalHeavy(jordan, 0); // Nov 23 puts all it can toward the goal
    expect(goalOf(windfallSplits(p)[1])).toBe(0); // November's goal pace is already met
  });

  it("accepting a later payment first takes it out of the earlier, unaccepted suggestions", () => {
    const last = windfallSplits(jordan).length - 1;
    const p = goalHeavy(jordan, last); // Jan 6 funds the whole $2,500 goal
    const splits = windfallSplits(p);
    expect(goalOf(splits[last])).toBe(GOAL_LEFT);
    expect(splits.slice(0, last).map(goalOf)).toEqual(splits.slice(0, last).map(() => 0));
  });

  it("never suggests more for a goal than it still needs after what you accepted", () => {
    for (const p of [jordan, goalHeavy(jordan, 0), goalHeavy(jordan, 2), goalHeavy(jordan, 4), goalHeavy(goalHeavy(jordan, 4), 0, 50_000)]) {
      const splits = windfallSplits(p);
      const accepted = splits.filter((w) => w.accepted).reduce((s, w) => s + goalOf(w), 0);
      const suggested = splits.filter((w) => !w.accepted).reduce((s, w) => s + goalOf(w), 0);
      expect(suggested).toBeLessThanOrEqual(Math.max(0, GOAL_LEFT - accepted));
    }
    expect(totalGoal(jordan)).toBeLessThanOrEqual(GOAL_LEFT);
  });
});
