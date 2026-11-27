// Money-auditor findings (Nov 27): cards owed in Cash Runway, and goal caps on accepted splits.
// Every test here failed on the code it was written against. Each states the expected
// behaviour and why.

import { describe, expect, it } from "vitest";
import { acceptSplit, gotPaid, tickStep } from "../paydays";
import type { Account, PaydayDecision, Profile, Transaction } from "../types";
import { checklist, decisionFor } from "./actuals";
import { cardsOwed } from "./cards";
import { forecast } from "./forecast";
import { goalRoomLeft, paydayPlan, windfallSplits } from "./plan";

// ---------------------------------------------------------------------------
// Cards paid in full

function cardProfile(o: Partial<Profile> = {}): Profile {
  return {
    slug: "steady", name: "Test", initials: "T", role: "", city: "", neighborhood: "", blurb: "",
    profileType: "steady",
    today: "2026-11-13",
    runwayTargetWeeks: 17,
    rangeConfidence: 80,
    accounts: [
      { id: "chk", institution: "Bank", name: "Checking", mask: "", type: "checking", tier: "operating", balanceCents: 500_000, balanceAsOf: "2026-11-13T00:00:00Z" },
      { id: "card", institution: "Amex", name: "Gold", mask: "", type: "credit_card", tier: "excluded", balanceCents: -88_000, balanceAsOf: "2026-11-13T00:00:00Z", paymentDueDay: 22 },
    ],
    incomeStreams: [],
    recurringBills: [],
    plannedEvents: [],
    spending: { weeklyMeanCents: 50_000, weeklySdCents: 0 },
    goals: [],
    transactions: [],
    ...o,
  };
}
const tx = (id: string, accountId: string, postedDate: string, amountCents: number, extra: Partial<Transaction> = {}): Transaction => ({ id, accountId, postedDate, amountCents, merchant: id, category: "", ...extra });
const withAccount = (p: Profile, id: string, patch: Partial<Account>) => p.accounts.map((a) => (a.id === id ? { ...a, ...patch } : a));
const owedOn = (p: Profile, id = "card") => cardsOwed(p).find((c) => c.account.id === id)?.owedCents;

describe("audit: cards owed count every payment exactly once", () => {
  it("a payment the card posts 4+ days after checking sent it is taken off once, not twice", () => {
    // Expected: $880 owed (balance read Nov 3), $300 paid from checking Nov 5, the card
    // posts that same $300 on Nov 10. Owed = $580. Today the checking debit only pairs with
    // the card credit within 3 days, so the $300 is taken off twice ($280 owed): $300 of
    // real debt vanishes from Cash Runway and from the due-date payment. ACH card payments
    // often take 3-5 days (weekends) to post on the card.
    const base = cardProfile();
    const p = cardProfile({
      accounts: withAccount(base, "card", { balanceAsOf: "2026-11-03T00:00:00Z" }),
      transactions: [
        tx("out", "chk", "2026-11-05", -30_000, { merchant: "AMEX EPAYMENT" }),
        tx("in", "card", "2026-11-10", 30_000, { merchant: "Payment thank you" }),
      ],
    });
    expect(owedOn(p)).toBe(58_000);
    expect(forecast(p).events.find((e) => e.sourceId === "card")!.amount.base).toBe(-58_000);
  });

  it("pairs a checking debit with one credit only: another card's equal payment doesn't hide it", () => {
    // Expected: Amex owes $1,200 (read Nov 10); $500 left checking for Amex on Nov 12 and
    // Amex hasn't posted it, so Amex owes $700. The same day $500 also went to Chase, which
    // Chase posted. The Amex debit "pairs" with Chase's credit (any own account, same
    // amount, 3 days), so it's treated as already landed and Amex still owes $1,200:
    // $500 that checking already paid is counted again.
    const base = cardProfile();
    const accounts: Account[] = [
      ...withAccount(base, "card", { balanceAsOf: "2026-11-10T00:00:00Z", balanceCents: -120_000 }),
      { id: "chase", institution: "Chase", name: "Freedom", mask: "", type: "credit_card", tier: "excluded", balanceCents: -40_000, balanceAsOf: "2026-11-13T00:00:00Z", paymentDueDay: 25 },
    ];
    const p = cardProfile({
      accounts,
      transactions: [
        tx("amex-out", "chk", "2026-11-12", -50_000, { merchant: "AMEX EPAYMENT" }),
        tx("chase-out", "chk", "2026-11-12", -50_000, { merchant: "CHASE CREDIT CRD AUTOPAY" }),
        tx("chase-in", "chase", "2026-11-12", 50_000, { merchant: "Payment thank you" }),
      ],
    });
    expect(owedOn(p, "card")).toBe(70_000);
  });

  it("a bill that names the card's bank isn't a card payment", () => {
    // Expected: still $880 owed. Checking and the card are both at Chase; the Nov 12
    // mortgage payment ("CHASE MORTGAGE", a recurring bill) names the card's institution,
    // so it's taken off the card as a payment. Cash Runway goes up $880 and the card's
    // due-date payment disappears, though nothing was paid on the card. Chase checking +
    // Chase card is very common, and so are ATM / mortgage / Zelle lines naming Chase.
    const base = cardProfile();
    const accounts = base.accounts.map((a) => (a.id === "chk" ? { ...a, institution: "Chase" } : a.id === "card" ? { ...a, institution: "Chase", balanceAsOf: "2026-11-10T00:00:00Z" } : a));
    const p = cardProfile({
      accounts,
      recurringBills: [{ id: "mtg", name: "Mortgage", category: "housing", cadence: "monthly", dayOfMonth: 12, amountCents: -200_000, amountSpreadCents: 0, essential: true }],
      transactions: [tx("mtg-nov", "chk", "2026-11-12", -200_000, { merchant: "CHASE MORTGAGE", recurringBillId: "mtg" })],
    } as Partial<Profile>);
    expect(owedOn(p)).toBe(88_000);
  });

  it("charges the card posted after its balance was read are owed too, not just the credits", () => {
    // Expected: balance read Nov 10 at $880; on Nov 12 the card posts a $200 purchase and a
    // $50 refund. Owed = $880 + $200 - $50 = $1,030. cardsOwed subtracts credits after the
    // read (the refund) but ignores charges after it, so it says $830. The purchase is in
    // the past, so the forecast's everyday spending doesn't cover it either: $200 is lost.
    // Counting refunds is right only if charges are counted on the same terms.
    const base = cardProfile();
    const p = cardProfile({
      accounts: withAccount(base, "card", { balanceAsOf: "2026-11-10T00:00:00Z" }),
      transactions: [
        tx("buy", "card", "2026-11-12", -20_000, { merchant: "Whole Foods" }),
        tx("refund", "card", "2026-11-12", 5_000, { merchant: "Amazon refund" }),
      ],
    });
    expect(owedOn(p)).toBe(103_000);
  });

  it("a card balance read in the US evening isn't dated the next day (UTC)", () => {
    // Expected: owed $0. Plaid's last_updated_datetime is UTC: a read at 10pm Nov 10 in New
    // York is "2026-11-11T03:00Z", which cardsOwed slices to Nov 11. The $880 payment that
    // posted Nov 11 (local date, after the read) is then treated as already in the
    // balance, so the card still owes $880 and checking (which already paid it) pays it
    // again on the due date.
    const base = cardProfile();
    const p = cardProfile({
      accounts: withAccount(base, "card", { balanceAsOf: "2026-11-11T03:00:00Z" }),
      transactions: [
        tx("out", "chk", "2026-11-11", -88_000, { merchant: "AMEX EPAYMENT", isInternalTransfer: true }),
        tx("in", "card", "2026-11-11", 88_000, { merchant: "Payment thank you", isInternalTransfer: true }),
      ],
    });
    expect(owedOn(p)).toBe(0);
  });

  it("a card payment checking's (older) balance doesn't show yet isn't counted as cash and as paid", () => {
    // Expected: Cash Runway liquid $4,120. Checking was typed in Nov 11 ($5,000); on Nov 12
    // $300 went to Amex, and the synced card (read Nov 13) already shows $580 owed. Checking
    // still holds the $300 and the card no longer owes it, so the same $300 is counted as
    // cash and as paid: liquid says $4,420. cardsOwed only looks at the card's staleness,
    // never checking's. Typed-in checking + a Plaid card is the signed-in setup.
    const base = cardProfile();
    const accounts = base.accounts.map((a) => (a.id === "chk" ? { ...a, balanceAsOf: "2026-11-11T12:00:00Z" } : a.id === "card" ? { ...a, balanceCents: -58_000 } : a));
    const p = cardProfile({
      accounts,
      transactions: [
        tx("out", "chk", "2026-11-12", -30_000, { merchant: "AMEX EPAYMENT", isInternalTransfer: true }),
        tx("in", "card", "2026-11-12", 30_000, { merchant: "Payment thank you", isInternalTransfer: true }),
      ],
    });
    expect(forecast(p).runway.liquid).toBe(500_000 - 30_000 - 58_000);
  });
});

// ---------------------------------------------------------------------------
// Goal caps on accepted splits (fixture from goalcap.test.ts: trip fund $2,800 of $3,000)

function goalProfile(over: Partial<Profile> = {}): Profile {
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

describe("audit: goal caps", () => {
  it("a stored split that overfunds the goal stays capped once the money lands", () => {
    // Expected: $200 moves to the trip fund (all the goal needs). Before the payment lands,
    // planWith caps the stored $1,000 goals leg to $200. After "I got paid", landed splits
    // aren't capped: the checklist asks for $1,000 and the forecast moves $1,000 into the
    // trip fund, $800 past the target. The backstop disappears exactly when money moves.
    const p0 = goalProfile();
    const w = windfallSplits(p0)[0];
    const d: PaydayDecision = {
      key: w.key!, basisCents: 200_000, adjusted: true, acceptedAt: "2026-11-13", done: {},
      legs: [{ kind: "tax", amountCents: 60_000, toAccountId: "tax" }, { kind: "goals", amountCents: 100_000, toAccountId: "trip" }, { kind: "keep", amountCents: 40_000, toAccountId: "chk" }],
    };
    const p = gotPaid({ ...p0, paydays: [d] }, w, 200_000, "2026-11-13", "Client");
    const goals = checklist(p, decisionFor(p, w.key!)!).steps.find((s) => s.kind === "goals");
    expect(goals?.amountCents ?? 0).toBeLessThanOrEqual(20_000);
    const toTrip = paydayPlan(p).events.filter((e) => e.toAccountId === "trip").reduce((s, e) => s - e.amount.base, 0);
    expect(toTrip).toBe(20_000);
  });

  it("goals sharing one savings account count a goal move once it's made, not just while pending", () => {
    // Expected: room $2,700 after $1,000 moved. Trip ($3,000, $2,800 saved) and Laptop
    // ($3,500, $0 saved) share the trip fund ($2,800), so they use their typed savedCents
    // (linkedSaved). Need: $200 + $3,500 = $3,700. A $1,000 goals move is subtracted while
    // it's pending, but once it's ticked (the trip fund's balance goes up) it leaves
    // pendingMoves and savedCents never changes: the room springs back to $3,700 and the
    // next split can put the same $1,000 toward the goals again.
    const p0 = goalProfile({
      goals: [
        { id: "g", name: "Trip", kind: "travel", targetCents: 300_000, targetDate: "2027-01-31", savedCents: 280_000, monthlyContributionCents: 0, accountId: "trip" },
        { id: "g2", name: "Laptop", kind: "purchase", targetCents: 350_000, targetDate: "2027-01-31", savedCents: 0, monthlyContributionCents: 0, accountId: "trip" },
      ] as Profile["goals"],
    });
    expect(goalRoomLeft(p0)).toBe(370_000);
    const w = windfallSplits(p0)[0];
    const others = w.legs.filter((l) => l.kind === "tax");
    const rest = w.amountCents - others.reduce((s, l) => s + l.amountCents, 0) - 100_000;
    let p = acceptSplit(p0, w, { legs: [...others, { kind: "goals", amountCents: 100_000, toAccountId: "trip" }, { kind: "keep", amountCents: rest, toAccountId: "chk" }], adjusted: true });
    p = gotPaid(p, w, 200_000, "2026-11-13", "Client");
    expect(goalRoomLeft(p)).toBe(270_000); // pending
    p = tickStep(p, w.key!, "goals", true);
    expect(p.accounts.find((a) => a.id === "trip")!.balanceCents).toBe(380_000);
    expect(goalRoomLeft(p)).toBe(270_000); // made
  });
});

// ---------------------------------------------------------------------------
// Second pass (Nov 27): card owed, goal caps and certainty together.

describe("audit 2: a capped goals step moves the same amount both ways", () => {
  it("ticking then unticking a capped goals step puts every balance back", () => {
    // Expected: a stored split asks $1,000 for goals; the trip fund needs $200, so the
    // checklist step is capped to $200 and ticking moves $200 (checking -> trip fund).
    // Unticking must move that same $200 back. Today the cap applies only to todo/waiting
    // steps: once ticked ("done") the step shows the uncapped $1,000, so unticking moves
    // $1,000 out of the trip fund into checking, $800 the user never moved (the trip fund
    // drops below where it started). Ticked, the plan also reports $1,000 to goals.
    const p0 = goalProfile();
    const w = windfallSplits(p0)[0];
    const d: PaydayDecision = {
      key: w.key!, basisCents: 200_000, adjusted: true, acceptedAt: "2026-11-13", done: {},
      legs: [{ kind: "tax", amountCents: 60_000, toAccountId: "tax" }, { kind: "goals", amountCents: 100_000, toAccountId: "trip" }, { kind: "keep", amountCents: 40_000, toAccountId: "chk" }],
    };
    const landed = gotPaid({ ...p0, paydays: [d] }, w, 200_000, "2026-11-13", "Client");
    const bal = (p: Profile, id: string) => p.accounts.find((a) => a.id === id)!.balanceCents;
    const ticked = tickStep(landed, w.key!, "goals", true);
    expect(bal(ticked, "trip")).toBe(300_000);
    const step = checklist(ticked, decisionFor(ticked, w.key!)!).steps.find((s) => s.kind === "goals");
    expect(step?.amountCents).toBe(20_000);
    const back = tickStep(ticked, w.key!, "goals", false);
    expect(bal(back, "trip")).toBe(bal(landed, "trip"));
    expect(bal(back, "chk")).toBe(bal(landed, "chk"));
  });
});

describe("audit 2: card payments vs moves to savings", () => {
  it("a card payment isn't mistaken for a same-amount move to savings made the same day", () => {
    // Expected: Amex owes $880 (read Nov 10). On Nov 12 checking pays Amex $500 (not on the
    // card yet) and also moves $500 to savings. Owed = $380. Today the own-move pairing
    // ignores wording and takes the first checking debit of $500 by id: the Amex payment
    // pairs with the savings deposit, so it's dropped as a "move to savings" and Amex still
    // owes $880. The $500 already out of checking is paid again on the due date (and taken
    // off Cash Runway twice). Payday Plan transfers of round amounts make this common.
    const base = cardProfile();
    const p = cardProfile({
      accounts: [
        ...withAccount(base, "card", { balanceAsOf: "2026-11-10T00:00:00Z" }),
        { id: "sav", institution: "Bank", name: "Savings", mask: "", type: "savings", tier: "reserve", balanceCents: 100_000, balanceAsOf: "2026-11-13T00:00:00Z" },
      ],
      transactions: [
        tx("a-pay", "chk", "2026-11-12", -50_000, { merchant: "AMEX EPAYMENT" }),
        tx("b-xfer", "chk", "2026-11-12", -50_000, { merchant: "Online transfer to savings" }),
        tx("c-in", "sav", "2026-11-12", 50_000, { merchant: "Online transfer from checking" }),
      ],
    });
    expect(owedOn(p)).toBe(38_000);
  });
});

describe("audit 2: card payments worded the way the bank words them", () => {
  it("an \"AMEX EPAYMENT\" from checking pays the card Plaid names \"American Express\"", () => {
    // Expected: owed $880 (card read Nov 10) minus the $300 that left synced checking on
    // Nov 12 and the card hasn't posted yet = $580. Plaid names the institution "American
    // Express" (src/lib/institutions.ts lists "Amex" as its alias), but checking statements
    // say "AMEX EPAYMENT ACH PMT". paysThisCard only looks for the full institution name,
    // and the generic fallback needs "card/credit" in the text, so the payment isn't seen:
    // $880 is still owed and the $300 already gone from checking is paid again on the due
    // date and subtracted from Cash Runway twice.
    const base = cardProfile();
    const p = cardProfile({
      accounts: withAccount(base, "card", { institution: "American Express", balanceAsOf: "2026-11-10T00:00:00Z" }),
      transactions: [tx("out", "chk", "2026-11-12", -30_000, { merchant: "AMEX EPAYMENT ACH PMT" })],
    });
    expect(owedOn(p)).toBe(58_000);
  });
});

describe("audit 2: a goals move already made survives re-accepting", () => {
  it("re-accepting a landed split keeps the goals move that was already made", () => {
    // Expected: the split put $200 toward the trip (all it needed), the payment landed and
    // the $200 was moved (ticked; the trip fund is at $3,000). Re-accepting the same split
    // (after adjusting, or after a different amount paused it) must keep that $200 as the
    // goals leg: the money is in the trip fund. Today capGoals measures room after the move
    // (the trip fund's balance already includes it), so the goals leg is cut to $0 and the
    // $200 is relabeled "keep": the split says $200 stayed in checking that didn't, and the
    // ticked step vanishes, so it can no longer be unticked to move the money back.
    // Trip due Nov 30, so this month's pace is the whole $200 still needed.
    const p0 = goalProfile({ goals: [{ id: "g", name: "Trip", kind: "travel", targetCents: 300_000, targetDate: "2026-11-30", savedCents: 0, monthlyContributionCents: 0, accountId: "trip" }] as Profile["goals"] });
    const w = windfallSplits(p0)[0];
    const legs = w.legs.map((l) => ({ kind: l.kind, amountCents: l.amountCents, toAccountId: l.toAccountId }));
    expect(legs.find((l) => l.kind === "goals")?.amountCents).toBe(20_000);
    let p = acceptSplit(p0, w);
    p = gotPaid(p, w, 200_000, "2026-11-13", "Client");
    p = tickStep(p, w.key!, "goals", true);
    expect(p.accounts.find((a) => a.id === "trip")!.balanceCents).toBe(300_000);
    const again = windfallSplits(p).find((x) => x.key === w.key)!;
    p = acceptSplit(p, again, { legs, adjusted: true });
    expect(decisionFor(p, w.key!)!.legs.find((l) => l.kind === "goals")?.amountCents).toBe(20_000);
  });
});

describe("audit 2: Certain income that's a day late", () => {
  it("a Certain payment past its date but still expected (inside its range) stays in the forecast", () => {
    // Expected: a $1,000 Certain payment due Nov 12, range to Nov 20, hasn't landed by
    // Nov 13. Received vs projected still lists it as "waiting" (not overdue until Nov 20),
    // so the forecast should still count it in at least one case. Today Certain income is
    // pinned to its expected date in every case, and Nov 12 is before today, so it drops
    // out of low, expected and high at once (before this change the low case kept it at
    // Nov 20). The money, its tax set-aside and its Payday Plan split vanish until it lands.
    const p: Profile = {
      ...goalProfile(),
      goals: [],
      incomeStreams: [{ id: "client", name: "Client", kind: "freelance_client", cadence: "irregular", confidence: "certain", amountSpreadCents: 0, taxWithheld: false, payments: [{ expectedDate: "2026-11-12", latestDate: "2026-11-20", amountCents: 100_000 }], summary: "" }],
    };
    const ev = forecast(p).events.find((e) => e.sourceId === "client" && e.kind === "income");
    expect(ev && (ev.included.low || ev.included.base || ev.included.high)).toBe(true);
  });
});

describe("audit 2: a card payment still in flight on a synced card", () => {
  it("a payment checking sent yesterday that the synced card hasn't posted is taken off once", () => {
    // Expected: both accounts synced today (Nov 13). Checking sent Amex $300 on Nov 12; the
    // card hasn't posted it (ACH takes a few days; pending lines aren't stored), so its
    // balance still says $880. Owed from checking's point of view: $580. Today a debit dated
    // before the card's read with no matching credit is assumed already in the card's
    // balance, even though the card's own synced transactions show no such credit. So $880
    // is owed and the $300 is out of checking and paid again on the due date. With daily
    // sync the card is always read "today", so every in-flight payment hits this.
    const base = cardProfile();
    const p = cardProfile({
      accounts: base.accounts.map((a) => ({ ...a, connectionId: "c1", syncedVia: "Plaid Sandbox" })),
      transactions: [
        tx("out", "chk", "2026-11-12", -30_000, { merchant: "AMEX EPAYMENT" }),
        tx("coffee", "card", "2026-11-11", -500, { merchant: "Coffee" }),
      ],
    });
    expect(owedOn(p)).toBe(58_000);
  });
});

describe("audit 2: a card read at $0", () => {
  it("charges posted after a $0 card balance was read are still owed", () => {
    // Expected: the card's balance was $0 when read (Nov 10, just paid off); it has posted
    // $400 of purchases since. Owed = $400, paid from checking on the due date and taken off
    // Cash Runway. Today paidInFullCards only keeps cards whose read balance is below $0, so
    // the roll-forward never runs and the $400 already spent stays counted as cash.
    const base = cardProfile();
    const p = cardProfile({
      accounts: withAccount(base, "card", { balanceCents: 0, balanceAsOf: "2026-11-10T18:00:00Z" }),
      transactions: [tx("groceries", "card", "2026-11-11", -25_000, { merchant: "Grocer" }), tx("gas", "card", "2026-11-12", -15_000, { merchant: "Gas" })],
    });
    expect(owedOn(p)).toBe(40_000);
  });
});
