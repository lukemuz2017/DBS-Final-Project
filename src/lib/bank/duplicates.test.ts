import { describe, expect, it } from "vitest";
import { ALL_DEMO_PROFILES } from "../demo";
import { forecast } from "../engine/forecast";
import type { Account, Profile } from "../types";
import { planDataOf } from "../store/planData";
import { certainDuplicates, dismissKey, forgetAccounts, institutionKey, replaceTyped } from "./duplicates";

const base = ALL_DEMO_PROFILES.find((p) => p.slug === "freelance")!;
const acct = (id: string, institution: string, type: Account["type"], extra: Partial<Account> = {}): Account => ({
  id, institution, name: id, mask: "", type, tier: type === "checking" ? "operating" : type === "savings" ? "reserve" : "excluded", balanceCents: 100_000, balanceAsOf: "2026-11-13T00:00:00Z", ...extra,
});
const synced = (id: string, institution: string, type: Account["type"], extra: Partial<Account> = {}) => acct(id, institution, type, { connectionId: "c1", syncedVia: "Plaid Sandbox", ...extra });
const withAccounts = (accounts: Account[], p: Partial<Profile> = {}): Profile => ({ ...base, accounts, ...p });

describe("certainDuplicates", () => {
  it("matches the same bank and type when there's exactly one of each", () => {
    expect(certainDuplicates(withAccounts([acct("t", "Chase", "checking"), synced("s", "Chase", "checking")]))).toEqual([{ typedId: "t", syncedId: "s" }]);
  });

  it("matches on the last digits even across bank names", () => {
    expect(certainDuplicates(withAccounts([acct("t", "My bank", "savings", { mask: "5512" }), synced("s", "Marcus by Goldman Sachs", "savings", { mask: "5512" })]))).toEqual([{ typedId: "t", syncedId: "s" }]);
  });

  it("asks nothing when it isn't certain", () => {
    // Two typed-in checking accounts at the same bank: which one is it?
    expect(certainDuplicates(withAccounts([acct("t1", "Chase", "checking"), acct("t2", "Chase", "checking"), synced("s", "Chase", "checking")]))).toEqual([]);
    // Different type.
    expect(certainDuplicates(withAccounts([acct("t", "Chase", "savings"), synced("s", "Chase", "checking")]))).toEqual([]);
    // Different bank, no digits to go on.
    expect(certainDuplicates(withAccounts([acct("t", "Chase", "checking"), synced("s", "First Platypus Bank", "checking")]))).toEqual([]);
  });

  it("stays quiet once the user said keep both", () => {
    const p = withAccounts([acct("t", "Chase", "checking"), synced("s", "Chase", "checking")]);
    const d = certainDuplicates(p)[0];
    expect(certainDuplicates({ ...p, rules: { ...p.rules, dismissedGaps: [dismissKey(d)] } })).toEqual([]);
  });

  it("compares bank names after cleanup only, no fuzzy guessing", () => {
    expect(institutionKey("JPMorgan Chase Bank, N.A.")).toBe("jpmorgan chase bank");
    expect(institutionKey("Ally")).not.toBe(institutionKey("Ally Bank"));
  });
});

describe("replaceTyped", () => {
  it("drops the typed-in account, moves its settings and every reference, and stops the double count", () => {
    const tax = acct("t-tax", "Marcus", "savings", { balanceCents: 480_000 });
    const conn = synced("s-tax", "Marcus", "savings", { balanceCents: 480_000 });
    const p = withAccounts([...base.accounts.filter((a) => a.id !== "f-tax"), tax, conn], {
      tax: { ...base.tax!, reserveAccountId: "t-tax" },
      goals: base.goals.map((g, i) => (i === 0 ? { ...g, accountId: "t-tax" } : g)),
    });
    const d = certainDuplicates(p).find((x) => x.typedId === "t-tax")!;
    const q = replaceTyped(p, d);
    expect(q.accounts.some((a) => a.id === "t-tax")).toBe(false);
    expect(q.accounts.find((a) => a.id === "s-tax")).toMatchObject({ tier: "reserve", connectionId: "c1" });
    expect(q.tax!.reserveAccountId).toBe("s-tax");
    expect(q.goals[0].accountId).toBe("s-tax");
    // Before: the same $4,800 sat in two accounts. After: once.
    expect(forecast(p).reserveToday - forecast(q).reserveToday).toBe(480_000);
  });
});

describe("forgetAccounts", () => {
  it("removes a disconnected bank's accounts, transactions and references", () => {
    const p = withAccounts([...base.accounts, synced("s1", "Chase", "savings")], { tax: { ...base.tax!, reserveAccountId: "s1" } });
    const q = forgetAccounts({ ...p, transactions: [{ id: "x", accountId: "s1", postedDate: "2026-11-01", amountCents: 100, merchant: "m", category: "c" }] }, new Set(["s1"]));
    expect(q.accounts.some((a) => a.id === "s1")).toBe(false);
    expect(q.transactions).toEqual([]);
    expect(q.tax!.reserveAccountId).toBeUndefined();
  });

  it("keeps every typed-in account and other banks' accounts, in the profile and in the saved plan", () => {
    const typed = [acct("chase", "Chase", "checking"), acct("boa", "Bank of America", "savings")];
    const bankA = [synced("a1", "First Platypus Bank", "checking", { connectionId: "conn-a" }), synced("a2", "First Platypus Bank", "credit_card", { connectionId: "conn-a" })];
    const bankB = [synced("b1", "Tartan Bank", "savings", { connectionId: "conn-b" })];
    const p = withAccounts([...typed, ...bankA, ...bankB]);
    // What the store's disconnect does for conn-a:
    const q = forgetAccounts(p, new Set(p.accounts.filter((a) => a.connectionId === "conn-a").map((a) => a.id)));
    expect(q.accounts.map((a) => a.id)).toEqual(["chase", "boa", "b1"]);
    expect(planDataOf(q).accounts.map((a) => a.id)).toEqual(["chase", "boa"]);
  });
});
