import { describe, expect, it } from "vitest";
import { ALL_DEMO_PROFILES } from "../demo";
import type { Account, PaydayDecision, Profile, Transaction } from "../types";
import { checklist, effectiveDecisions, incoming, namesMatch, overdueSteps, paymentKey, pendingMoves, receivedKeys, surprises } from "./actuals";

// Halden pays $1,800, expected Nov 20 (Nov 18 – Nov 28). Checking, tax savings, emergency fund.
const KEY = paymentKey("halden", "2026-11-20");
const acct = (id: string, type: Account["type"], tier: Account["tier"], balanceCents: number, extra: Partial<Account> = {}): Account => ({
  id, institution: "Bank", name: id, mask: "", type, tier, balanceCents, balanceAsOf: "2026-11-24T00:00:00Z", ...extra,
});
const tx = (id: string, accountId: string, postedDate: string, amountCents: number, merchant: string, extra: Partial<Transaction> = {}): Transaction => ({ id, accountId, postedDate, amountCents, merchant, category: "x", ...extra });

function profile(over: Partial<Profile> = {}): Profile {
  return {
    slug: "t", name: "T", initials: "T", role: "", city: "", neighborhood: "", blurb: "",
    profileType: "freelance",
    today: "2026-11-24",
    runwayTargetWeeks: 8,
    rangeConfidence: 80,
    accounts: [acct("chk", "checking", "operating", 500_000), acct("tax", "savings", "reserve", 100_000), acct("emg", "savings", "reserve", 0, { purpose: "emergency" })],
    incomeStreams: [{
      id: "halden", name: "Halden Magazine", kind: "freelance_client", cadence: "irregular", confidence: "likely", amountSpreadCents: 10_000, taxWithheld: false, summary: "",
      payments: [{ expectedDate: "2026-11-20", earliestDate: "2026-11-18", latestDate: "2026-11-28", amountCents: 180_000 }],
    }],
    recurringBills: [],
    plannedEvents: [],
    spending: { weeklyMeanCents: 0, weeklySdCents: 0 },
    goals: [],
    transactions: [],
    tax: { setAsidePct: 30, receivedThisPeriodCents: 0, periodLabel: "Sep 1 – Dec 31, 2026", periodEnd: "2026-12-31", dueDate: "2027-01-15", reserveAccountId: "tax", note: "" },
    ...over,
  };
}
const item = (p: Profile) => incoming(p).items.find((i) => i.key === KEY)!;
const decision = (over: Partial<PaydayDecision> = {}): PaydayDecision => ({
  key: KEY, basisCents: 180_000, adjusted: false, acceptedAt: "2026-11-15", done: {},
  legs: [{ kind: "tax", amountCents: 54_000, toAccountId: "tax" }, { kind: "keep", amountCents: 100_000 }, { kind: "buffer", amountCents: 26_000, toAccountId: "emg" }],
  ...over,
});

describe("matching deposits to expected payments", () => {
  it("finds the payment on the day after it was expected", () => {
    const i = item(profile({ transactions: [tx("d1", "chk", "2026-11-21", 180_000, "HALDEN MEDIA LLC")] }));
    expect(i).toMatchObject({ status: "received", diffCents: 0, daysLate: 1, receipt: { transactionId: "d1", accountId: "chk", source: "bank" } });
  });

  it("accepts a short payment within the usual spread, and reports the difference", () => {
    expect(item(profile({ transactions: [tx("d1", "chk", "2026-11-22", 160_000, "ACH deposit")] }))).toMatchObject({ status: "received", diffCents: -20_000 });
  });

  it("takes an odd amount only when the name matches", () => {
    expect(item(profile({ transactions: [tx("d1", "chk", "2026-11-22", 90_000, "ACH deposit")] })).status).toBe("waiting");
    expect(item(profile({ transactions: [tx("d1", "chk", "2026-11-22", 90_000, "Halden Media LLC")] }))).toMatchObject({ status: "received", diffCents: -90_000 });
  });

  it("never counts a transfer between your own accounts, or money outside the window", () => {
    expect(item(profile({ transactions: [tx("d1", "chk", "2026-11-21", 180_000, "Transfer from savings", { isInternalTransfer: true })] })).status).toBe("waiting");
    expect(item(profile({ today: "2026-12-20", transactions: [tx("d1", "chk", "2026-12-15", 180_000, "Halden")] })).status).toBe("overdue");
  });

  it("is overdue once the latest date passes with nothing in", () => {
    expect(item(profile({ today: "2026-11-29" })).status).toBe("overdue");
    expect(item(profile({ today: "2026-11-24" })).status).toBe("waiting");
  });

  it("prefers the deposit that names the client, then the closest date", () => {
    const p = profile({ transactions: [tx("a", "chk", "2026-11-20", 180_000, "Zelle from J. Doe"), tx("b", "chk", "2026-11-23", 180_000, "Halden Media")] });
    expect(item(p).receipt!.transactionId).toBe("b");
    const q = profile({ transactions: [tx("a", "chk", "2026-11-25", 180_000, "Deposit"), tx("b", "chk", "2026-11-21", 180_000, "Deposit")] });
    expect(item(q).receipt!.transactionId).toBe("b");
  });

  it("uses a receipt you recorded, and doesn't let another payment take its deposit", () => {
    const p = profile({ paydays: [decision({ receipt: { date: "2026-11-19", amountCents: 175_000, accountId: "chk", source: "you" } })] });
    expect(item(p)).toMatchObject({ status: "received", diffCents: -5_000 });
  });

  it("lists money in that nothing projected, but not history from before Runway was expecting anything", () => {
    const p = profile({ trackingSince: "2026-11-15", transactions: [tx("old", "chk", "2026-10-01", 50_000, "Old client"), tx("new", "chk", "2026-11-23", 40_000, "Etsy payout"), tx("tiny", "chk", "2026-11-23", 2_000, "Refund")] });
    expect(incoming(p).unprojected.map((t) => t.id)).toEqual(["new"]);
  });

  it("matches names on words, not fragments", () => {
    expect(namesMatch("HALDEN MEDIA LLC", "Halden Magazine")).toBe(true);
    expect(namesMatch("Payment from client", "Corner & Co.")).toBe(false);
  });

  it("changes nothing for the demo personas (past history never eats future payments)", () => {
    for (const p of ALL_DEMO_PROFILES) expect(receivedKeys(p).size).toBe(0);
  });
});

describe("the transfer checklist", () => {
  const landed = [tx("d1", "chk", "2026-11-21", 180_000, "Halden")];

  it("lists only real transfers: money that lands in checking stays there", () => {
    const c = checklist(profile({ transactions: landed }), decision());
    expect(c.steps.map((s) => [s.kind, s.fromAccountId, s.toAccountId, s.amountCents, s.status])).toEqual([
      ["tax", "chk", "tax", 54_000, "todo"],
      ["buffer", "chk", "emg", 26_000, "todo"],
    ]);
  });

  it("moves 'keep' to checking when the money landed in savings, and skips what's already there", () => {
    const c = checklist(profile({ transactions: [tx("d1", "emg", "2026-11-21", 180_000, "Halden")] }), decision());
    expect(c.steps.map((s) => [s.kind, s.fromAccountId, s.toAccountId])).toEqual([["tax", "emg", "tax"], ["keep", "emg", "chk"]]);
  });

  it("ticks a step off when the bank shows the transfer", () => {
    const p = profile({ transactions: [...landed, tx("m1", "chk", "2026-11-22", -54_000, "Online transfer", { isInternalTransfer: true })] });
    expect(checklist(p, decision()).steps.map((s) => s.status)).toEqual(["seen", "todo"]);
  });

  it("is done when you tick it on typed-in accounts, and waits for the bank on synced ones", () => {
    const d = decision({ done: { tax: "2026-11-22" } });
    expect(checklist(profile({ transactions: landed }), d).steps[0].status).toBe("done");
    const synced = profile({ transactions: landed, accounts: profile().accounts.map((a) => (a.id === "chk" ? { ...a, connectionId: "c1" } : a)) });
    expect(checklist(synced, d).steps[0].status).toBe("waiting");
  });

  it("pauses when what landed isn't what the split was accepted for", () => {
    expect(checklist(profile({ transactions: [tx("d1", "chk", "2026-11-21", 175_000, "Halden")] }), decision()).paused).toEqual({ receivedCents: 175_000, basisCents: 180_000 });
  });

  it("reminds about received payments with transfers still to do", () => {
    const p = profile({ transactions: landed, paydays: [decision()] });
    expect(overdueSteps(p)).toEqual([{ key: KEY, label: "Halden Magazine", receipt: expect.objectContaining({ date: "2026-11-21" }), todo: 2, days: 3, level: "late" }]);
  });

  it("still assumes the tax set-aside for a payment that landed before any split was accepted", () => {
    const p = profile({ transactions: landed });
    expect(effectiveDecisions(p)).toEqual([expect.objectContaining({ key: KEY, legs: [{ kind: "tax", amountCents: 54_000, toAccountId: "tax" }] })]);
    expect(pendingMoves(p)).toEqual([{ key: KEY, kind: "tax", amountCents: 54_000, fromAccountId: "chk", toAccountId: "tax" }]);
  });
});

describe("money nobody projected", () => {
  const dep = (id: string, date: string, cents: number, merchant: string) => tx(id, "chk", date, cents, merchant);

  it("flags a big deposit no expected payment explains", () => {
    const p = profile({ trackingSince: "2026-11-01", transactions: [dep("v", "2026-11-23", 240_000, "Venmo: Delgado family")] });
    expect(surprises(p).map((t) => t.id)).toEqual(["v"]);
    expect(item(p).status).toBe("waiting"); // and it didn't eat Halden's payment
  });

  it("doesn't flag small deposits, ones you called 'Not income', history before tracking, or a regular paycheck", () => {
    expect(surprises(profile({ trackingSince: "2026-11-01", transactions: [dep("s", "2026-11-23", 40_000, "Etsy payout")] }))).toEqual([]);
    expect(surprises(profile({ trackingSince: "2026-11-01", ignoredDeposits: ["v"], transactions: [dep("v", "2026-11-23", 240_000, "Venmo")] }))).toEqual([]);
    expect(surprises(profile({ trackingSince: "2026-11-24", transactions: [dep("v", "2026-11-23", 240_000, "Venmo")] }))).toEqual([]);
    const salaried = profile({
      trackingSince: "2026-11-01",
      incomeStreams: [...profile().incomeStreams, { id: "job", name: "Lumen Studios payroll", kind: "salary", cadence: "biweekly", confidence: "certain", amountSpreadCents: 0, taxWithheld: true, summary: "", payments: [] }],
      transactions: [dep("bonus", "2026-11-23", 300_000, "LUMEN STUDIOS PAYROLL BONUS")],
    });
    expect(surprises(salaried)).toEqual([]);
  });

  it("is a different expected payment when you say so", () => {
    // $1,500 from an unfamiliar name: too far off to match on its own.
    const p = profile({ trackingSince: "2026-11-01", transactions: [dep("z", "2026-11-22", 150_000, "Zelle transfer")] });
    expect(item(p).status).toBe("waiting");
    expect(surprises(p).map((t) => t.id)).toEqual(["z"]);
    const linked = { ...p, depositLinks: { z: KEY } };
    expect(item(linked)).toMatchObject({ status: "received", diffCents: -30_000, receipt: { transactionId: "z" } });
    expect(surprises(linked)).toEqual([]);
  });
});

describe("early payments", () => {
  // Halden's next payment, expected Dec 10.
  const later = (over: Partial<Profile> = {}) => profile({
    trackingSince: "2026-11-01",
    incomeStreams: [{ ...profile().incomeStreams[0], payments: [{ expectedDate: "2026-12-10", amountCents: 180_000 }] }],
    ...over,
  });
  const it_ = (p: Profile) => incoming(p).items[0];

  it("matches a client who pays weeks early, when the deposit names them and the amount fits", () => {
    expect(it_(later({ transactions: [tx("e", "chk", "2026-11-23", 180_000, "HALDEN MEDIA")] }))).toMatchObject({ status: "received", daysLate: -17 });
  });

  it("doesn't, without the name, with the wrong amount, before tracking began, or for a paycheck", () => {
    expect(it_(later({ transactions: [tx("e", "chk", "2026-11-23", 180_000, "ACH deposit")] })).status).toBe("waiting");
    expect(it_(later({ transactions: [tx("e", "chk", "2026-11-23", 90_000, "HALDEN MEDIA")] })).status).toBe("waiting");
    expect(it_(later({ trackingSince: "2026-11-24", transactions: [tx("e", "chk", "2026-11-23", 180_000, "HALDEN MEDIA")] })).status).toBe("waiting");
    const paycheck = later({ incomeStreams: [{ ...profile().incomeStreams[0], cadence: "biweekly", payments: [{ expectedDate: "2026-12-10", amountCents: 180_000 }] }], transactions: [tx("e", "chk", "2026-11-23", 180_000, "HALDEN MEDIA")] });
    expect(it_(paycheck).status).toBe("waiting");
  });
});
