// The demo's Plaid snapshots (npm run seed:plaid) must tell the same story as the
// persona they came from: every transaction round-trips through Plaid Sandbox and the
// adapter with the same account, date and amount, transfers are still transfers, and
// balances match. The only additions are the other side of each transfer.

import { describe, expect, it } from "vitest";
import type { Account, Transaction } from "../../types";
import { PERSONA_SOURCES } from "../index";
import freelance from "./freelance.json";
import gig from "./gig.json";
import steady from "./steady.json";

const SNAPSHOTS = { freelance, gig, steady } as unknown as Record<string, { accounts: Account[]; transactions: Transaction[]; personaToday: string }>;

describe.each(Object.keys(SNAPSHOTS))("Plaid snapshot: %s", (slug) => {
  const p = PERSONA_SOURCES.find((x) => x.slug === slug)!;
  const s = SNAPSHOTS[slug];
  const key = (t: Transaction) => `${t.accountId}|${t.postedDate}|${t.amountCents}`;

  // Match each persona transaction to one snapshot transaction; what's left over is extra.
  const pool = new Map<string, Transaction[]>();
  for (const t of s.transactions) pool.set(key(t), [...(pool.get(key(t)) ?? []), t]);
  const matched = p.transactions.map((t) => ({ t, m: pool.get(key(t))?.shift() }));
  const extra = [...pool.values()].flat();

  it("was made from this persona's history", () => {
    expect(s.personaToday).toBe(p.today);
  });

  it("keeps every persona transaction (same account, date and amount)", () => {
    expect(matched.filter((x) => !x.m).map((x) => x.t.merchant)).toEqual([]);
  });

  it("finds exactly the persona's transfers, with no false ones", () => {
    const wrong = matched.filter((x) => x.m && Boolean(x.m.isInternalTransfer) !== Boolean(x.t.isInternalTransfer));
    expect(wrong.map((x) => `${x.t.merchant} (${x.t.isInternalTransfer ? "transfer" : "not a transfer"})`)).toEqual([]);
  });

  it("adds only the other side of a transfer: same day, opposite amount, another of your accounts", () => {
    for (const leg of extra) {
      expect(leg.isInternalTransfer).toBe(true);
      const source = s.transactions.find((t) => t !== leg && t.isInternalTransfer && t.postedDate === leg.postedDate && t.amountCents === -leg.amountCents && t.accountId !== leg.accountId);
      expect(source, `${leg.merchant} on ${leg.postedDate}`).toBeDefined();
    }
  });

  it("keeps balances and account settings", () => {
    for (const a of p.accounts) {
      expect(s.accounts.find((x) => x.id === a.id)).toMatchObject({ type: a.type, tier: a.tier, balanceCents: a.balanceCents, mask: a.mask });
    }
  });

  it("stores whole cents and dates in the persona's window", () => {
    for (const t of s.transactions) {
      expect(Number.isInteger(t.amountCents)).toBe(true);
      expect(t.postedDate <= p.today).toBe(true);
    }
  });
});
