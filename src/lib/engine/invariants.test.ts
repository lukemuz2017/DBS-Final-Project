// Money invariants: rules that must hold for every profile, not just one fixture.
// They check that money is never counted twice or lost between views:
// - a move between your own counted accounts changes "Checking + savings" by nothing;
// - every Payday Plan move shows up in checking exactly once;
// - tax savings is never spendable cash;
// - card purchases count once, card payments and transfers never.
// They run over every persona (parked ones too) in every savings style. When bank
// data arrives, add the Plaid sandbox fixtures to PROFILES and they must still pass.

import { describe, expect, it } from "vitest";
import { ALL_DEMO_PROFILES } from "../demo";
import { addDays } from "../format";
import type { Account, Profile, SavingsStyle, Transaction } from "../types";
import { acceptSplit, gotPaid, skipStep } from "../paydays";
import { checklist, decisionFor, receivedKeys } from "./actuals";
import { forecast, type CashEvent, type Forecast } from "./forecast";
import { forecastWithPlan, paydayPlan, windfallSplits } from "./plan";
import { everydaySpending } from "./spending";

const STYLES: SavingsStyle[] = ["safe", "balanced", "push"];
// Custom "where each payment goes" orders, including the risky ones (tax and bills last).
const ORDERS: { name: string; policy: NonNullable<Profile["splitPolicy"]> }[] = [
  { name: "upside down", policy: { order: ["goals", "retirement", "buffer", "bills", "tax"], bufferPct: 60, retirementPct: 40 } },
  { name: "retirement first", policy: { order: ["retirement", "tax", "bills", "goals", "buffer"], retirementPct: 50 } },
];
const PROFILES: { name: string; p: Profile }[] = [
  ...ALL_DEMO_PROFILES.flatMap((p) => STYLES.map((s) => ({ name: `${p.slug} / ${s}`, p: { ...p, rules: { ...p.rules, savingsStyle: s } } as Profile }))),
  ...ALL_DEMO_PROFILES.flatMap((p) => ORDERS.map((o) => ({ name: `${p.slug} / ${o.name}`, p: { ...p, splitPolicy: o.policy } as Profile }))),
  // The Checklist: a split accepted, its payment landed today, and one of its moves skipped.
  ...ALL_DEMO_PROFILES.flatMap((p) => {
    const w = windfallSplits(p).find((x) => x.key && !x.receipt);
    if (!w?.key) return [];
    const landed = gotPaid(acceptSplit(p, w), w, w.amountCents, p.today, w.event.sourceName ?? w.event.label);
    const first = checklist(landed, decisionFor(landed, w.key)!).steps.find((s) => s.kind !== "tax");
    return [{ name: `${p.slug} / landed, one move skipped`, p: first ? skipStep(landed, w.key, first.kind, true) : landed }];
  }),
];

/** Base-case total of `events` that land after today and on or before `end`. */
function sumThrough(events: CashEvent[], end: string, today: string, amount: (e: CashEvent) => number = (e) => e.amount.base) {
  return events.filter((e) => e.included.base && e.date.base > today && e.date.base <= end).reduce((s, e) => s + amount(e), 0);
}

/** Savings "Checking + savings" counts today: every savings account but tax savings. */
const coverToday = (f: Forecast) => f.reserveToday - f.taxEarmarkToday;
/** A transfer into savings that "Checking + savings" counts (anything but tax savings). */
const intoCountedSavings = (p: Profile) => (e: CashEvent) => Boolean(e.toReserve && e.toAccountId !== p.tax?.reserveAccountId);

describe.each(PROFILES)("money invariants: $name", ({ p }) => {
  const checking = forecast(p);
  const cash = forecast(p, { scope: "cash" });
  const checkingPlan = forecastWithPlan(p);
  const cashPlan = forecastWithPlan(p, { scope: "cash" });
  const planMoves = paydayPlan(p).events;

  // The one indirect effect a plan move can have: when it changes how much is set aside for
  // tax (an order with Tax low, a payment that runs out first), tax savings covers that much
  // less of the tax bill, and checking pays the difference on the due date. Kept now, paid
  // later: every cent of difference must still be one of these two.
  const earmarkedThrough = (f: Forecast, end: string) => sumThrough(f.events.filter((e) => e.kind === "tax"), end, p.today, (e) => e.earmarkedCents ?? 0);

  it("takes every Payday Plan move out of checking exactly once", () => {
    for (const [i, w] of checkingPlan.weeks.entries()) {
      const taxBillShift = earmarkedThrough(checkingPlan, w.end) - earmarkedThrough(checking, w.end);
      expect(w.endBase - checking.weeks[i].endBase).toBe(sumThrough(planMoves, w.end, p.today) + taxBillShift);
    }
  });

  it("leaves Checking + savings unchanged by moves into savings; only retirement moves leave it", () => {
    const leavesCash = planMoves.filter((e) => !intoCountedSavings(p)(e));
    for (const [i, w] of cashPlan.weeks.entries()) {
      const taxBillShift = earmarkedThrough(cashPlan, w.end) - earmarkedThrough(cash, w.end);
      expect(w.endBase - cash.weeks[i].endBase).toBe(sumThrough(leavesCash, w.end, p.today) + taxBillShift);
    }
  });

  it("moves exactly what each split shows, and each split accounts for the whole payment", () => {
    const splits = paydayPlan(p).splits;
    for (const w of splits) {
      expect(w.legs.reduce((s, l) => s + l.amountCents, 0), `split of ${w.event.id}`).toBe(w.amountCents);
      // Landed payments with an accepted split move through their checklist (pending moves).
      if (w.receipt && w.accepted) continue;
      const mine = planMoves.filter((m) => m.id.startsWith("plan-") && m.id.endsWith(`-${w.event.id}`) && !m.id.startsWith("plan-tax-short-"));
      const shown = w.legs.filter((l) => l.kind === "buffer" || l.kind === "retirement" || l.kind === "goals").reduce((s, l) => s + l.amountCents, 0);
      // 0 - sum, not -sum: with no moves -0 would fail Object.is against 0 (same exact check).
      expect(0 - mine.reduce((s, m) => s + m.amount.base, 0), `moves for ${w.event.id}`).toBe(shown);
    }
    // And nothing else: every plan move (whatever its id) belongs to a split shown above, or
    // to a landed payment's checklist (pending-*), or puts back tax not set aside.
    const shownAll = splits.filter((w) => !(w.receipt && w.accepted)).flatMap((w) => w.legs).filter((l) => l.kind === "buffer" || l.kind === "retirement" || l.kind === "goals").reduce((s, l) => s + l.amountCents, 0);
    const movedAll = planMoves.filter((m) => !m.id.startsWith("pending-") && !m.id.startsWith("plan-tax-short-")).reduce((s, m) => s - m.amount.base, 0);
    expect(movedAll).toBe(shownAll);
  });

  it("only shifts a tax bill onto checking when the plan sets aside less tax than usual", () => {
    const setAsideLess = planMoves.some((e) => e.id.startsWith("plan-tax-short"));
    const last = checkingPlan.weeks.at(-1)!.end;
    if (!setAsideLess) expect(earmarkedThrough(checkingPlan, last)).toBe(earmarkedThrough(checking, last));
  });

  it("makes Checking + savings equal checking plus savings, week by week (nothing lost or doubled)", () => {
    for (const [f, g] of [[checking, cash], [checkingPlan, cashPlan]] as const) {
      const toSavings = f.events.filter(intoCountedSavings(p));
      for (const [i, w] of g.weeks.entries()) {
        const savingsThen = coverToday(f) + sumThrough(toSavings, w.end, p.today, (e) => -e.amount.base);
        expect(w.endBase).toBe(f.weeks[i].endBase + savingsThen);
      }
    }
  });

  it("never counts tax savings or money owed on cards paid in full as runway", () => {
    const taxId = p.tax?.reserveAccountId;
    const notTax = p.accounts.filter((a) => a.tier === "reserve" && a.id !== taxId).reduce((s, a) => s + a.balanceCents, 0);
    // These personas have no card payments since their balances were read: owed = balance.
    const owed = p.accounts.filter((a) => a.type === "credit_card" && a.paysInFull !== false && a.balanceCents < 0).reduce((s, a) => s - a.balanceCents, 0);
    expect(checking.cardsOwedToday).toBe(owed);
    expect(checking.runway.liquid).toBe(Math.max(0, checking.operatingToday + notTax - owed));
    if (taxId) {
      const richer = { ...p, accounts: p.accounts.map((a) => (a.id === taxId ? { ...a, balanceCents: a.balanceCents + 1_000_000 } : a)) };
      expect(forecast(richer).runway.liquid).toBe(checking.runway.liquid);
    }
  });

  it("schedules each card at most once, and never alongside an old card-payment bill", () => {
    const cards = p.accounts.filter((a) => a.type === "credit_card");
    for (const c of cards) {
      const pays = checkingPlan.events.filter((e) => e.sourceId === c.id);
      expect(pays.length).toBeLessThanOrEqual(c.paysInFull === false || c.balanceCents >= 0 ? 0 : 1);
    }
    if (cards.length > 0) {
      const cardBills = new Set(p.recurringBills.filter((b) => b.category === "card_payment").map((b) => b.id));
      expect(checkingPlan.events.filter((e) => cardBills.has(e.sourceId))).toEqual([]);
    }
  });

  it("keeps every amount and balance in whole cents", () => {
    for (const f of [checking, cash, checkingPlan, cashPlan]) {
      for (const e of f.events) for (const c of ["low", "base", "high"] as const) expect(Number.isInteger(e.amount[c])).toBe(true);
      for (const w of f.weeks) for (const v of [w.low, w.base, w.high, w.endBase]) expect(Number.isInteger(v)).toBe(true);
    }
  });

  it("gives the same answer for the same inputs", () => {
    const again = forecastWithPlan(structuredClone(p));
    expect(again.weeks).toEqual(checkingPlan.weeks);
    expect(again.events).toEqual(checkingPlan.events);
  });
});

describe.each(ALL_DEMO_PROFILES.map((p) => ({ name: p.slug, p })))("spending from transactions: $name", ({ p }) => {
  const checkingId = p.accounts.find((a) => a.tier === "operating")!.id;
  const savingsId = p.accounts.find((a) => a.type === "savings")?.id ?? "savings-x";
  const day = addDays(p.today, -3);
  const tx = (id: string, accountId: string, amountCents: number, extra: Partial<Transaction> = {}): Transaction => ({
    id, accountId, postedDate: day, amountCents, merchant: "Test", category: "test", ...extra,
  });
  const before = everydaySpending(p);
  const withTx = (...t: Transaction[]) => everydaySpending({ ...p, transactions: [...p.transactions, ...t] });

  it("ignores a transfer between your own accounts (both sides)", () => {
    const pair = [tx("t-out", checkingId, -50_000, { isInternalTransfer: true }), tx("t-in", savingsId, 50_000, { isInternalTransfer: true })];
    expect(withTx(...pair)).toEqual(before);
    // Sanity: the same money out, unflagged, would have counted as spending.
    expect(withTx(tx("t-out", checkingId, -50_000)).weeklyMeanCents).toBeGreaterThan(before.weeklyMeanCents);
  });

  it("counts a card purchase once, and the card payment that pays it off never", () => {
    const card = { id: "inv-card", institution: "Test", name: "Card", mask: "", type: "credit_card" as const, tier: "excluded" as const, balanceCents: 0, balanceAsOf: `${p.today}T00:00:00Z`, paysInFull: true };
    const q = { ...p, accounts: [...p.accounts, card] };
    const base = everydaySpending(q);
    const purchase = tx("buy", card.id, -80_000);
    const payment = [tx("pay-out", checkingId, -80_000, { isInternalTransfer: true }), tx("pay-in", card.id, 80_000, { isInternalTransfer: true })];
    const both = everydaySpending({ ...q, transactions: [...q.transactions, purchase, ...payment] });
    const purchaseOnly = everydaySpending({ ...q, transactions: [...q.transactions, purchase] });
    expect(both).toEqual(purchaseOnly);
    expect(both.counted).toBe(base.counted + 1);
  });

  it("leaves recurring bills to the forecast instead of counting them as spending", () => {
    expect(withTx(tx("rent", checkingId, -250_000, { recurringBillId: "rent" }))).toEqual(before);
  });
});

describe("planned vs. actual: money that already moved is never counted again", () => {
  // Nov 19. Halden's $1,800 is expected tomorrow. Checking $5,000, tax savings, an emergency fund.
  const KEY = "halden@2026-11-20";
  const acct = (id: string, type: Account["type"], tier: Account["tier"], balanceCents: number, extra: Partial<Account> = {}): Account => ({
    id, institution: "Bank", name: id, mask: "", type, tier, balanceCents, balanceAsOf: "2026-11-19T00:00:00Z", ...extra,
  });
  const base: Profile = {
    ...ALL_DEMO_PROFILES[0],
    today: "2026-11-19",
    accounts: [acct("chk", "checking", "operating", 500_000), acct("tax", "savings", "reserve", 100_000), acct("emg", "savings", "reserve", 0, { purpose: "emergency" })],
    incomeStreams: [{ id: "halden", name: "Halden Magazine", kind: "freelance_client", cadence: "irregular", confidence: "certain", amountSpreadCents: 0, taxWithheld: false, summary: "", payments: [{ expectedDate: "2026-11-20", earliestDate: "2026-11-18", latestDate: "2026-11-28", amountCents: 180_000 }] }],
    recurringBills: [],
    plannedEvents: [],
    goals: [],
    retirement: undefined,
    transactions: [],
    spending: { weeklyMeanCents: 30_000, weeklySdCents: 5_000 },
    tax: { setAsidePct: 30, receivedThisPeriodCents: 0, periodLabel: "Sep 1 – Dec 31, 2026", periodEnd: "2026-12-31", dueDate: "2027-01-15", reserveAccountId: "tax", note: "" },
    paydays: [],
  };
  const accepted = { key: KEY, basisCents: 180_000, adjusted: false, acceptedAt: "2026-11-15", done: {}, legs: [{ kind: "tax" as const, amountCents: 54_000, toAccountId: "tax" }, { kind: "keep" as const, amountCents: 100_000 }, { kind: "buffer" as const, amountCents: 26_000, toAccountId: "emg" }] };
  const balance = (p: Profile, id: string, delta: number): Profile => ({ ...p, accounts: p.accounts.map((a) => (a.id === id ? { ...a, balanceCents: a.balanceCents + delta } : a)) });
  /** The payment lands in checking today (bank data), a day early. */
  const landed = (p: Profile): Profile => ({ ...balance(p, "chk", 180_000), transactions: [{ id: "dep", accountId: "chk", postedDate: "2026-11-19", amountCents: 180_000, merchant: "HALDEN MEDIA", category: "Income" }] });
  const ends = (p: Profile) => ({
    checking: forecastWithPlan(p).weeks.map((w) => w.endBase),
    cash: forecastWithPlan(p, { scope: "cash" }).weeks.map((w) => w.endBase),
    tax: forecastWithPlan(p).tax?.amount,
  });

  it("a client payment seen in the bank replaces its expected payment instead of adding to it", () => {
    // Split accepted: its amounts are fixed, so the whole Payday Plan forecast is unchanged.
    const before = { ...base, paydays: [accepted] };
    const after = landed(before);
    expect(receivedKeys(after).has(KEY)).toBe(true);
    expect(ends(after)).toEqual(ends(before));
    // No split accepted yet: income and its tax set-aside are unchanged. (The suggested
    // buffer top-up may shrink once the money lands: it's sized to the Cash Runway gap,
    // and landed money is runway. That's a new suggestion, not money counted twice.)
    const plain = (p: Profile) => ({ checking: forecast(p).weeks.map((w) => w.endBase), cash: forecast(p, { scope: "cash" }).weeks.map((w) => w.endBase), tax: forecast(p).tax?.amount });
    expect(plain(landed(base))).toEqual(plain(base));
  });

  it("a Payday Plan move you made replaces the planned move: the forecast is unchanged, not doubled", () => {
    const received = landed({ ...base, paydays: [accepted] });
    // Ticked on typed-in accounts: the balances move by hand.
    const moved = balance(balance(balance({ ...received, paydays: [{ ...accepted, done: { tax: "2026-11-19", buffer: "2026-11-19" } }] }, "chk", -80_000), "tax", 54_000), "emg", 26_000);
    expect(ends(moved)).toEqual(ends(received));
    // Seen in the bank (synced accounts): the transfers are in the data and the balances.
    const synced = (p: Profile): Profile => ({ ...p, accounts: p.accounts.map((a) => ({ ...a, connectionId: "c1" })) });
    const seen = synced(balance(balance(balance({
      ...received,
      transactions: [...received.transactions, { id: "m1", accountId: "chk", postedDate: "2026-11-19", amountCents: -54_000, merchant: "Transfer to tax savings", category: "Transfer", isInternalTransfer: true }, { id: "m2", accountId: "chk", postedDate: "2026-11-19", amountCents: -26_000, merchant: "Transfer to savings", category: "Transfer", isInternalTransfer: true }],
    }, "chk", -80_000), "tax", 54_000), "emg", 26_000));
    expect(ends(seen)).toEqual(ends(synced(received)));
  });

  it("a card payment seen in the bank replaces the scheduled card payment", () => {
    // Plain forecast: with the plan on, the buffer step is sized from Cash Runway, which
    // counts money owed to a card as available until it's paid (a separate question).
    const owing = { ...base, accounts: [...base.accounts, acct("card", "credit_card", "excluded", -88_000, { paymentDueDay: 22, paysInFull: true })] };
    const paid = balance(balance(owing, "card", 88_000), "chk", -88_000);
    expect(forecast(paid).weeks.map((w) => w.endBase)).toEqual(forecast(owing).weeks.map((w) => w.endBase));
  });
});
