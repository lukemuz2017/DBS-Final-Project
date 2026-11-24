import { describe, expect, it } from "vitest";
import { ALL_DEMO_PROFILES } from "./demo";
import { checklist, decisionFor, receivedKeys } from "./engine/actuals";
import { forecast } from "./engine/forecast";
import { forecastWithPlan, windfallSplits } from "./engine/plan";
import { acceptSplit, gotPaid, tickStep, unacceptSplit } from "./paydays";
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
