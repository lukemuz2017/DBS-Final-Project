// Database rows (bank_accounts, bank_transactions) ↔ the shapes the engine uses.
// Pure: no I/O. Money stays integer cents; bigint columns can arrive as strings.

import type { Account, Transaction } from "../types";

export const PLAID_SANDBOX = "Plaid Sandbox";

export interface BankAccountRow {
  id: string;
  user_id: string;
  connection_id: string;
  provider_account_id: string;
  institution: string;
  name: string;
  mask: string;
  type: Account["type"];
  tier: Account["tier"];
  purpose: "emergency" | "goals" | null;
  payment_due_day: number | null;
  pays_in_full: boolean;
  balance_cents: number | string;
  available_cents: number | string | null;
  balance_as_of: string;
}

export interface BankTransactionRow {
  id: string;
  user_id: string;
  account_id: string;
  provider_txn_id: string;
  posted_date: string;
  amount_cents: number | string;
  merchant: string;
  category: string;
  is_internal_transfer: boolean;
}

const cents = (v: number | string) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error("A bank amount isn't a whole number of cents.");
  return n;
};

export function accountFromRow(r: BankAccountRow): Account {
  return {
    id: r.id,
    institution: r.institution,
    name: r.name,
    mask: r.mask,
    type: r.type,
    tier: r.tier,
    balanceCents: cents(r.balance_cents),
    balanceAsOf: r.balance_as_of,
    ...(r.purpose ? { purpose: r.purpose } : {}),
    ...(r.type === "credit_card" ? { paymentDueDay: r.payment_due_day ?? undefined, paysInFull: r.pays_in_full } : {}),
    connectionId: r.connection_id,
    syncedVia: PLAID_SANDBOX,
  };
}

export function transactionFromRow(r: BankTransactionRow): Transaction {
  return {
    id: r.id,
    accountId: r.account_id,
    postedDate: r.posted_date,
    amountCents: cents(r.amount_cents),
    merchant: r.merchant,
    category: r.category,
    ...(r.is_internal_transfer ? { isInternalTransfer: true } : {}),
  };
}

/** The settings a user may change on a synced account (the column-level grant in the migration). */
export function accountSettings(a: Account) {
  return {
    name: a.name,
    tier: a.tier,
    purpose: a.tier === "reserve" ? a.purpose ?? null : null,
    payment_due_day: a.type === "credit_card" ? a.paymentDueDay ?? null : null,
    pays_in_full: a.paysInFull !== false,
  };
}
