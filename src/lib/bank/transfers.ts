// Finds moves between the user's own accounts in bank data and marks both sides
// isInternalTransfer, so neither counts as income or spending. Pure and deterministic.
//
// A pair: money out of one of your accounts and the same amount into another of your
// accounts within 3 days. Equal amounts alone aren't enough (a $50 refund in checking
// and a $50 card purchase would match), so one of these must also hold:
//   - the money lands on a card, savings or investment account (paying a card, saving), or
//   - either side already looks like a transfer (Plaid's category or its description).

import { daysBetween } from "../format";
import type { Account, Transaction } from "../types";

const MAX_DAYS = 3;
const TRANSFER_WORDS = /\b(transfer|xfer|trnsfr|online banking|payment thank you|autopay|to savings|from savings|to checking|from checking)\b/i;
const LANDS_AS_TRANSFER: Account["type"][] = ["credit_card", "savings", "investment", "loan"];
const SENDS: Account["type"][] = ["checking", "savings", "investment"];

export function markInternalTransfers(transactions: Transaction[], accounts: Account[]): Transaction[] {
  const typeOf = new Map(accounts.map((a) => [a.id, a.type]));
  const order = [...transactions].sort((a, b) => (a.postedDate < b.postedDate ? -1 : a.postedDate > b.postedDate ? 1 : a.id < b.id ? -1 : 1));
  const paired = new Set<string>();
  const looksLikeTransfer = (t: Transaction) => Boolean(t.isInternalTransfer) || TRANSFER_WORDS.test(t.merchant);

  for (const out of order) {
    // Only cash accounts send transfers: a card's outflows are purchases.
    if (out.amountCents >= 0 || paired.has(out.id) || !SENDS.includes(typeOf.get(out.accountId)!)) continue;
    let best: Transaction | undefined;
    let bestGap = Infinity;
    for (const into of order) {
      if (into.amountCents !== -out.amountCents || into.accountId === out.accountId || paired.has(into.id)) continue;
      const intoType = typeOf.get(into.accountId);
      if (!intoType) continue;
      const gap = Math.abs(daysBetween(out.postedDate, into.postedDate));
      if (gap > MAX_DAYS || gap >= bestGap) continue;
      if (!LANDS_AS_TRANSFER.includes(intoType) && !looksLikeTransfer(out) && !looksLikeTransfer(into)) continue;
      best = into;
      bestGap = gap;
    }
    if (best) {
      paired.add(out.id);
      paired.add(best.id);
    }
  }
  return transactions.map((t) => (paired.has(t.id) && !t.isInternalTransfer ? { ...t, isInternalTransfer: true } : t));
}
