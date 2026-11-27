// When a user connects a bank that also has accounts they typed in by hand, the same
// money would be counted twice. Runway only offers to replace the typed-in account when
// the match is certain; otherwise both stay and nothing is asked. Pure functions.
//
// Certain = same account type, and either
//   - both have the same last digits (mask), or
//   - same bank, with exactly one typed-in and one connected account of that type there.

import type { Account, Profile } from "../types";

export interface Duplicate {
  typedId: string;
  syncedId: string;
}

/** "Chase", "JPMorgan Chase Bank, N.A." → comparable keys. Exact after cleanup; no fuzzy guessing. */
export function institutionKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\b(n a|na|the|inc|corp|co)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const dismissKey = (d: Duplicate) => `dup:${d.typedId}:${d.syncedId}`;

export function certainDuplicates(p: Profile): Duplicate[] {
  const dismissed = new Set(p.rules?.dismissedGaps ?? []);
  const typed = p.accounts.filter((a) => !a.connectionId);
  const synced = p.accounts.filter((a) => a.connectionId);
  const out: Duplicate[] = [];
  const used = new Set<string>();

  const add = (t: Account, s: Account) => {
    const d = { typedId: t.id, syncedId: s.id };
    if (used.has(t.id) || used.has(s.id) || dismissed.has(dismissKey(d))) return;
    used.add(t.id);
    used.add(s.id);
    out.push(d);
  };

  // 1. Same type and the same last digits.
  for (const t of typed) {
    if (!t.mask) continue;
    const hits = synced.filter((s) => s.type === t.type && s.mask === t.mask);
    if (hits.length === 1) add(t, hits[0]);
  }
  // 2. Same bank and type, one of each.
  for (const t of typed) {
    const key = institutionKey(t.institution);
    if (!key) continue;
    const sameTyped = typed.filter((x) => x.type === t.type && institutionKey(x.institution) === key);
    const sameSynced = synced.filter((s) => s.type === t.type && institutionKey(s.institution) === key);
    if (sameTyped.length === 1 && sameSynced.length === 1) add(t, sameSynced[0]);
  }
  return out;
}

/**
 * Replace a typed-in account with the connected one: the typed-in account goes, its
 * settings (what it's for, card details) move to the connected account, and everything
 * that pointed at it (tax savings, goals, retirement, transfers) points at the new one.
 */
export function replaceTyped(p: Profile, d: Duplicate): Profile {
  const typed = p.accounts.find((a) => a.id === d.typedId);
  if (!typed) return p;
  const swap = (id: string | undefined) => (id === d.typedId ? d.syncedId : id);
  return {
    ...p,
    accounts: p.accounts
      .filter((a) => a.id !== d.typedId)
      .map((a) =>
        a.id === d.syncedId
          ? { ...a, tier: typed.tier, purpose: typed.purpose, ...(a.type === "credit_card" ? { paymentDueDay: typed.paymentDueDay ?? a.paymentDueDay, paysInFull: typed.paysInFull } : {}) }
          : a,
      ),
    tax: p.tax ? { ...p.tax, reserveAccountId: swap(p.tax.reserveAccountId) } : p.tax,
    goals: p.goals.map((g) => ({ ...g, accountId: swap(g.accountId) })),
    retirement: p.retirement ? { ...p.retirement, accountId: swap(p.retirement.accountId) } : p.retirement,
    recurringBills: p.recurringBills.map((b) => ({ ...b, toAccountId: swap(b.toAccountId) })),
    // Accepted Payday Plan splits: where each step goes, and where the money landed.
    paydays: p.paydays?.map((d) => ({
      ...d,
      legs: d.legs.map((l) => (l.toAccountId ? { ...l, toAccountId: swap(l.toAccountId) } : l)),
      receipt: d.receipt ? { ...d.receipt, accountId: swap(d.receipt.accountId)! } : d.receipt,
    })),
  };
}

/** After a bank is disconnected: forget its accounts everywhere they're referenced. */
export function forgetAccounts(p: Profile, ids: Set<string>): Profile {
  const keep = (id: string | undefined) => (id && ids.has(id) ? undefined : id);
  return {
    ...p,
    accounts: p.accounts.filter((a) => !ids.has(a.id)),
    transactions: p.transactions.filter((t) => !ids.has(t.accountId)),
    recurringBills: p.recurringBills.filter((b) => !(b.toAccountId && ids.has(b.toAccountId))),
    goals: p.goals.map((g) => ({ ...g, accountId: keep(g.accountId) })),
    tax: p.tax ? { ...p.tax, reserveAccountId: keep(p.tax.reserveAccountId) } : p.tax,
    retirement: p.retirement ? { ...p.retirement, accountId: keep(p.retirement.accountId) } : p.retirement,
    // Accepted splits stop sending money to an account that's gone.
    paydays: p.paydays?.map((d) => ({ ...d, legs: d.legs.map((l) => (l.toAccountId && ids.has(l.toAccountId) ? { ...l, toAccountId: undefined } : l)) })),
  };
}
