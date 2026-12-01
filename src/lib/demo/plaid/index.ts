// The public demo's bank data, pulled once from Plaid Sandbox by `npm run seed:plaid`
// (scripts/seed-plaid-demo.ts) and run through the same adapter live bank sync uses.
// The demo reads these files, so no visitor ever triggers a Plaid call.

import type { Account, Profile, Transaction } from "../../types";
import freelance from "./freelance.json";
import gig from "./gig.json";
import steady from "./steady.json";

export interface PlaidSnapshot {
  source: "plaid-sandbox";
  institution: string;
  fetchedAt: string;
  personaToday: string;
  accounts: Account[];
  transactions: Transaction[];
}

const SNAPSHOTS: Record<string, PlaidSnapshot> = { freelance, gig, steady } as unknown as Record<string, PlaidSnapshot>;

export const VIA_PLAID_SANDBOX = "Plaid Sandbox";

/**
 * A persona with its bank data from the Plaid snapshot: balances and transactions come
 * from Plaid; the persona keeps its own account names, settings and "as of" dates (the
 * demo lives on the persona's today). Personas without a snapshot are returned as is.
 */
export function withPlaidSnapshot(p: Profile): Profile {
  const s = SNAPSHOTS[p.slug];
  if (!s || s.personaToday !== p.today) return p;
  const fromPlaid = new Map(s.accounts.map((a) => [a.id, a]));
  return {
    ...p,
    accounts: p.accounts.map((a) => {
      const b = fromPlaid.get(a.id);
      return b ? { ...a, balanceCents: b.balanceCents, syncedVia: VIA_PLAID_SANDBOX } : a;
    }),
    transactions: s.transactions,
  };
}
