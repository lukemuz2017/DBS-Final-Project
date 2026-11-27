// Plaid → Runway, in one place. Pure and deterministic.
//
// Plaid's conventions differ from ours, and this is the ONLY place that knows it:
// - Transaction amounts: Plaid reports money OUT as positive. Runway: positive = money in.
// - Balances: Plaid reports what you owe on cards and loans as a positive "current".
//   Runway stores it negative (money owed).
// - Amounts are dollars as floats. Runway is integer cents.

import type { Plaid } from "plaid";
import type { Account, Tier, Transaction } from "../../types";

/** Dollars (Plaid sends 2-decimal floats) → integer cents. Rounding absorbs float error (0.29 * 100 = 28.999…). */
export function toCents(dollars: number): number {
  return Math.round(dollars * 100);
}

type RunwayType = Account["type"];

/** Plaid account type/subtype → Runway type and the tier it defaults to (the user can change the tier). */
export function accountKind(type: string, subtype: string | null): { type: RunwayType; tier: Tier } | null {
  switch (type) {
    case "depository":
      if (subtype === "checking" || subtype === "paypal" || subtype === "prepaid" || subtype === "cash management" || subtype === "ebt") return { type: "checking", tier: "operating" };
      return { type: "savings", tier: "reserve" }; // savings, money market, cd, hsa
    case "credit":
      return { type: "credit_card", tier: "excluded" };
    case "loan":
      return { type: "loan", tier: "excluded" };
    case "investment":
    case "brokerage":
      return { type: "investment", tier: "long_term" };
    default:
      return null; // payroll, other: not something the forecast uses
  }
}

export function normalizeAccount(a: Plaid.AccountBase, opts: { institution: string; id?: string; asOf: string }): Account | null {
  const kind = accountKind(a.type, a.subtype);
  if (!kind) return null;
  const current = a.balances.current ?? a.balances.available ?? 0;
  const owed = kind.type === "credit_card" || kind.type === "loan";
  return {
    id: opts.id ?? a.account_id,
    institution: opts.institution,
    name: a.name,
    mask: a.mask ?? "",
    type: kind.type,
    tier: kind.tier,
    // Plaid: what you owe is positive; a credit (overpaid card) is negative. Runway: owed is negative.
    balanceCents: owed ? -toCents(current) : toCents(current),
    balanceAsOf: a.balances.last_updated_datetime ?? opts.asOf,
    ...(kind.type === "credit_card" ? { paysInFull: true } : {}),
  };
}

/**
 * Plaid's own categories that are always moves between your own money: card payments,
 * transfers to and from savings, and retirement contributions. Ambiguous ones
 * (TRANSFER_OUT_ACCOUNT_TRANSFER covers Venmo too) are left to pair matching.
 */
const INTERNAL_DETAILED = new Set([
  "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT",
  "TRANSFER_IN_SAVINGS",
  "TRANSFER_OUT_SAVINGS",
  "TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS",
  "TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS",
]);

const CATEGORY_LABEL: Record<string, string> = {
  INCOME: "Income",
  TRANSFER_IN: "Transfer in",
  TRANSFER_OUT: "Transfer out",
  LOAN_PAYMENTS: "Loan payment",
  BANK_FEES: "Bank fees",
  ENTERTAINMENT: "Entertainment",
  FOOD_AND_DRINK: "Food & drink",
  GENERAL_MERCHANDISE: "Shopping",
  HOME_IMPROVEMENT: "Home",
  MEDICAL: "Medical",
  PERSONAL_CARE: "Personal care",
  GENERAL_SERVICES: "Services",
  GOVERNMENT_AND_NON_PROFIT: "Government & taxes",
  TRANSPORTATION: "Transportation",
  TRAVEL: "Travel",
  RENT_AND_UTILITIES: "Rent & utilities",
};

export function categoryLabel(t: Pick<Plaid.Transaction, "personal_finance_category">): string {
  const pfc = t.personal_finance_category;
  if (pfc?.detailed === "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT") return "Card payment";
  return (pfc && CATEGORY_LABEL[pfc.primary]) ?? "Uncategorized";
}

/** A bank's raw description: card codes, store numbers, shouting ("POS DEBIT KEY FOOD #123"). */
function looksRaw(s: string): boolean {
  return /[#*]|\d{3,}|\b(POS|DEBIT|PURCHASE|ACH|CHECKCARD|PPD|WEB ID)\b/i.test(s) || (s === s.toUpperCase() && s.length > 8);
}

/**
 * The name to show. Plaid's merchant_name cleans up raw bank strings, so prefer it. But
 * when the bank's description is already readable and Plaid's name is just a piece of it
 * ("Venmo: R. Castillo" → "Venmo", "Alfred Coffee" → "Coffee"), keep the description.
 */
export function displayName(t: Pick<Plaid.Transaction, "name" | "merchant_name">): string {
  const merchant = t.merchant_name?.trim();
  if (!merchant) return t.name;
  if (!looksRaw(t.name) && t.name.toLowerCase().includes(merchant.toLowerCase())) return t.name;
  return merchant;
}

/**
 * A Plaid transaction → a Runway transaction, or null if the forecast shouldn't see it.
 * Pending transactions are skipped: Plaid sends them again as posted (with a new id),
 * and today's balance already reflects them.
 */
export function normalizeTransaction(t: Plaid.Transaction, accountId: (plaidAccountId: string) => string | undefined): Transaction | null {
  if (t.pending) return null;
  const account = accountId(t.account_id);
  if (!account) return null;
  const detailed = t.personal_finance_category?.detailed ?? "";
  return {
    id: t.transaction_id,
    accountId: account,
    postedDate: t.date,
    amountCents: -toCents(t.amount),
    merchant: displayName(t),
    category: categoryLabel(t),
    ...(INTERNAL_DETAILED.has(detailed) ? { isInternalTransfer: true } : {}),
  };
}
