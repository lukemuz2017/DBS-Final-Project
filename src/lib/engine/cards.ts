// What you owe today on credit cards you pay in full. Pure and deterministic.
//
// The card's balance is money already spent: Cash Runway subtracts it, and the forecast
// pays it out of checking on the due date. Either way it must count once. Balances are read
// at different times (a card synced this morning, checking typed in last week), so:
//   1. The card is rolled forward: everything it posted after its balance was read
//      (charges add to what's owed, payments and refunds take off).
//   2. Each card payment is checked from both sides, each against its own account's read
//      time. The card shows it paid but checking doesn't show it gone yet: still owed
//      from checking's point of view. Checking shows it gone but the card doesn't show it
//      yet: already paid.
// A checking debit pairs with at most one payment the card posted (same amount, from 3
// days before to 10 days after: ACH payments take a few days). Dates compare in the user's
// time zone. Cards you carry a balance on are debt, paid down by a monthly bill: skipped.

import { addDays } from "../format";
import { INSTITUTIONS } from "../institutions";
import type { Account, Profile, Transaction } from "../types";

/** When the profile has no time zone (demo personas without one): the signed-in default. */
export const DEFAULT_TIME_ZONE = "America/Chicago";
const POSTS_BEFORE = 3;
const POSTS_AFTER = 10;
const PAIR_DAYS = 3;
const CARD_WORDS = /\b(card|crd|credit)\b/i;
const PAYMENT_WORDS = /\b(payment|pmt|autopay|e-?payment|epay|thank you)\b/i;
// Lines that name a bank but aren't a card payment: its mortgage, loans, ATM, Zelle.
const NOT_CARD = /\b(mortgage|loan|auto loan|lease|rent|atm|withdrawal|zelle|venmo|cash app)\b/i;

export interface CardOwed {
  account: Account;
  /** Positive cents still to pay out of checking. */
  owedCents: number;
}

/** Cards paid in full. A card read at $0 (just paid off) still owes what it has charged since. */
export function paidInFullCards(p: Profile): Account[] {
  return p.accounts.filter((a) => a.type === "credit_card" && a.paysInFull !== false && a.balanceCents <= 0);
}

/** The local date (YYYY-MM-DD) of a timestamp in the user's time zone. */
export function localDate(iso: string, timeZone = DEFAULT_TIME_ZONE): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return iso.slice(0, 10);
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
  } catch {
    return iso.slice(0, 10);
  }
}

const byDate = (a: Transaction, b: Transaction) => (a.postedDate < b.postedDate ? -1 : a.postedDate > b.postedDate ? 1 : a.id < b.id ? -1 : 1);

export function cardsOwed(p: Profile): CardOwed[] {
  const cards = paidInFullCards(p);
  if (cards.length === 0) return [];
  const tz = p.timezone ?? DEFAULT_TIME_ZONE;
  const readOn = new Map(p.accounts.map((a) => [a.id, localDate(a.balanceAsOf, tz)]));
  const past = p.transactions.filter((t) => t.postedDate <= p.today).sort(byDate);
  const cash = new Set(p.accounts.filter((a) => a.type === "checking" || a.type === "savings").map((a) => a.id));
  const nonCard = new Set(p.accounts.filter((a) => a.type !== "credit_card").map((a) => a.id));
  // A recurring bill (rent, a mortgage at the card's bank) is never a card payment; an
  // old-style "card payment" bill is one.
  const otherBills = new Set(p.recurringBills.filter((b) => b.category !== "card_payment").map((b) => b.id));

  // Moves between your own cash accounts (checking → savings) aren't card payments, even
  // when the description mentions a card. Paired one to one.
  // Plain transfers pair first, so a same-amount card payment that day isn't taken for one.
  const ownMove = new Set<string>();
  const readsAsCard = (t: Transaction) => cards.some((c) => paysThisCard(t, c, cards));
  const outs = [...past.filter((t) => !readsAsCard(t)), ...past.filter(readsAsCard)];
  for (const out of outs) {
    if (!cash.has(out.accountId) || out.amountCents >= 0 || ownMove.has(out.id)) continue;
    const into = past.find((u) => !ownMove.has(u.id) && nonCard.has(u.accountId) && u.accountId !== out.accountId && u.amountCents === -out.amountCents && Math.abs(daysApart(u.postedDate, out.postedDate)) <= PAIR_DAYS);
    if (into) {
      ownMove.add(out.id);
      ownMove.add(into.id);
    }
  }

  return cards.map((card) => {
    const cardRead = readOn.get(card.id)!;
    let owed = -card.balanceCents;

    // 1. Everything the card posted after its balance was read.
    for (const t of past) if (t.accountId === card.id && t.postedDate > cardRead) owed -= t.amountCents;

    // 2. Payments out of your cash accounts, each paired with the card's own record of it.
    const credits = past.filter((t) => t.accountId === card.id && t.amountCents > 0);
    // A card with its own feed (synced, or with transactions) would show a recent payment
    // it has posted: one missing there is still in flight. Older ones are assumed posted.
    const hasFeed = Boolean(card.connectionId) || past.some((t) => t.accountId === card.id);
    const inFlightFrom = addDays(cardRead, -POSTS_AFTER);
    const used = new Set<string>();
    for (const d of past) {
      if (!cash.has(d.accountId) || d.amountCents >= 0 || ownMove.has(d.id) || otherBills.has(d.recurringBillId ?? "") || !paysThisCard(d, card, cards)) continue;
      const amount = -d.amountCents;
      const posted = credits.find((c) => !used.has(c.id) && c.amountCents === amount && c.postedDate >= addDays(d.postedDate, -POSTS_BEFORE) && c.postedDate <= addDays(d.postedDate, POSTS_AFTER));
      if (posted) used.add(posted.id);
      const goneFromSource = d.postedDate <= readOn.get(d.accountId)!;
      // With no record on the card, a payment from before its read is assumed in its
      // balance, unless the card's own feed should show it and doesn't.
      const onCard = Boolean(posted) || (d.postedDate <= cardRead && !(hasFeed && d.postedDate > inFlightFrom));
      if (onCard && !goneFromSource) owed += amount; // checking still shows the money
      if (!onCard && goneFromSource) owed -= amount; // the card doesn't show it paid yet
    }

    // 3. Payments the card posted with no debit seen anywhere (typed-in checking): assume
    //    from checking. If checking's balance is older than the payment, it still holds it.
    const checking = p.accounts.find((a) => a.tier === "operating" && a.type === "checking") ?? p.accounts.find((a) => a.tier === "operating");
    const checkingRead = checking ? readOn.get(checking.id)! : p.today;
    for (const c of credits) {
      if (used.has(c.id) || ownMove.has(c.id) || !looksLikePayment(c)) continue;
      if (c.postedDate > checkingRead) owed += c.amountCents;
    }

    return { account: card, owedCents: Math.max(0, owed) };
  });
}

function daysApart(a: string, b: string) {
  return Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);
}

function looksLikePayment(t: Transaction): boolean {
  return Boolean(t.isInternalTransfer) || PAYMENT_WORDS.test(`${t.merchant} ${t.category}`);
}

/** An outflow from checking that reads as this card's payment (never a bill, or a mortgage at the same bank). */
function paysThisCard(t: Transaction, card: Account, cards: Account[]): boolean {
  const text = `${t.merchant} ${t.category}`;
  if (NOT_CARD.test(text)) return false;
  const lower = text.toLowerCase();
  if (namesOf(card).some((n) => new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(lower))) return Boolean(t.isInternalTransfer) || PAYMENT_WORDS.test(text) || CARD_WORDS.test(text);
  // Generic wording ("Credit card autopay") can only be pinned on a card if there's one.
  return cards.length === 1 && CARD_WORDS.test(text) && (PAYMENT_WORDS.test(text) || Boolean(t.isInternalTransfer));
}

/** The card's bank as statements write it: its name and known aliases ("American Express", "Amex"). */
function namesOf(card: Account): string[] {
  const inst = card.institution.trim().toLowerCase();
  if (!inst) return [];
  const known = INSTITUTIONS.find((i) => i.name.toLowerCase() === inst || i.aliases?.some((a) => a.toLowerCase() === inst));
  return [...new Set([inst, ...(known ? [known.name, ...(known.aliases ?? [])].map((n) => n.toLowerCase()) : [])])];
}
