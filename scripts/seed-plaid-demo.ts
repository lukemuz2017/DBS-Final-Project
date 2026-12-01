// Builds the public demo's bank data from Plaid Sandbox, once, so the demo never calls
// Plaid per visitor. For each demo persona:
//   1. describe its accounts and 6-month history as a Plaid custom sandbox user,
//   2. create a sandbox Item for it and pull everything back with /transactions/sync,
//   3. run it through the same adapter live bank sync uses (normalize + transfer pairing),
//   4. save src/lib/demo/plaid/<slug>.json, then remove the Item.
//
// Run: npm run seed:plaid            (all demo personas)
//      npm run seed:plaid -- --probe (a 3-transaction test Item: shows what Plaid returns)
// Needs PLAID_CLIENT_ID / PLAID_SECRET (sandbox) in the env file next dev reads. Logs counts and
// categories only, never descriptions, amounts or tokens.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvConfig } from "@next/env";
import type { Plaid } from "plaid";
import { plaidClient, plaidErrorCode } from "../src/lib/bank/plaid/client";
import { normalizeAccount, normalizeTransaction } from "../src/lib/bank/plaid/normalize";
import { markInternalTransfers } from "../src/lib/bank/transfers";
import { PERSONA_SOURCES } from "../src/lib/demo";
import type { Account, Profile, Transaction } from "../src/lib/types";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// Load env vars the way `next dev` does (never printed).
loadEnvConfig(ROOT, true, { info: () => {}, error: console.error });

const INSTITUTION = { id: "ins_109508", name: "First Platypus Bank" }; // non-OAuth sandbox bank, as Plaid suggests for custom users
const PERSONAS = ["freelance", "gig", "steady"];
const OUT_DIR = join(ROOT, "src/lib/demo/plaid");

const dollars = (cents: number) => cents / 100;

const PLAID_KIND: Record<Account["type"], { type: string; subtype: string }> = {
  checking: { type: "depository", subtype: "checking" },
  savings: { type: "depository", subtype: "savings" },
  credit_card: { type: "credit", subtype: "credit card" },
  investment: { type: "investment", subtype: "ira" },
  loan: { type: "loan", subtype: "consumer" },
};

/** Accounts that can carry custom transactions in the sandbox. */
const TAKES_TRANSACTIONS: Account["type"][] = ["checking", "savings", "credit_card"];

/** The other side of a transfer in the history: the account named in its description ("Transfer to Marcus Tax savings", "Amex payment"). */
function counterpart(p: Profile, t: Transaction): Account | undefined {
  const text = t.merchant.toLowerCase();
  const others = p.accounts.filter((a) => a.id !== t.accountId && TAKES_TRANSACTIONS.includes(a.type));
  const atBank = (a: Account) => text.includes(a.institution.toLowerCase());
  // Best first: the full account name ("Capital One 360 Savings"), then a card at that bank
  // for a "payment" ("Capital One payment"), then the bank alone. With several accounts at
  // one bank, the bank alone would pick whichever is listed first.
  return (
    others.find((a) => text.includes(`${a.institution} ${a.name}`.toLowerCase())) ??
    (/\bpayment\b/.test(text) ? others.find((a) => a.type === "credit_card" && atBank(a)) : undefined) ??
    others.find(atBank)
  );
}

/** Plaid custom-user config for a persona. Plaid amounts: positive = money out. */
export function customUser(p: Profile) {
  const legs = new Map<string, { date: string; amountCents: number; description: string }[]>();
  const add = (accountId: string, date: string, amountCents: number, description: string) => {
    legs.set(accountId, [...(legs.get(accountId) ?? []), { date, amountCents, description }]);
  };
  for (const t of p.transactions) {
    add(t.accountId, t.postedDate, t.amountCents, t.merchant);
    // A transfer has two sides. The persona history only lists checking's, so add the other.
    const other = t.isInternalTransfer && t.amountCents < 0 ? counterpart(p, t) : undefined;
    if (other) add(other.id, t.postedDate, -t.amountCents, other.type === "credit_card" ? "Payment thank you" : `Transfer from ${p.accounts.find((a) => a.id === t.accountId)?.name ?? "checking"}`);
  }
  return {
    override_accounts: p.accounts.map((a) => ({
      ...PLAID_KIND[a.type],
      starting_balance: dollars(Math.abs(a.balanceCents)),
      currency: "USD",
      meta: { name: `${a.institution} ${a.name}`, mask: a.mask },
      transactions: TAKES_TRANSACTIONS.includes(a.type)
        ? (legs.get(a.id) ?? []).map((l) => ({ date_transacted: l.date, date_posted: l.date, amount: -dollars(l.amountCents), description: l.description, currency: "USD" }))
        : [],
    })),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Create a sandbox Item for a config and pull all of its accounts and transactions. */
async function pull(config: object, expected: number) {
  const plaid = plaidClient();
  const { public_token } = await plaid.sandbox.createPublicToken({
    institution_id: INSTITUTION.id,
    initial_products: ["transactions"],
    options: { override_username: "user_custom", override_password: JSON.stringify(config), transactions: { days_requested: 730 } },
  });
  const { access_token, item_id } = await plaid.item.exchangePublicToken({ public_token });
  try {
    let added: Plaid.Transaction[] = [];
    let status = "";
    for (let attempt = 0; attempt < 40; attempt++) {
      let cursor: string | undefined;
      added = [];
      for (;;) {
        const page = await plaid.transactions.sync({ access_token, cursor, count: 500 });
        added.push(...page.added);
        status = String(page.transactions_update_status);
        cursor = page.next_cursor;
        if (!page.has_more) break;
      }
      if (added.length >= expected && status === "HISTORICAL_UPDATE_COMPLETE") break;
      await sleep(3000);
    }
    // Sync only lists accounts that have transactions; accounts/get lists them all.
    const { accounts } = await plaid.accounts.get({ access_token });
    return { accounts, added, status, itemId: item_id };
  } finally {
    await plaid.item.remove({ access_token }).catch((e) => console.warn("  item/remove failed:", plaidErrorCode(e)));
  }
}

async function probe() {
  const config = {
    override_accounts: [
      {
        type: "depository", subtype: "checking", starting_balance: 1000, currency: "USD", meta: { name: "Probe Checking", mask: "0001" },
        transactions: [
          { date_transacted: "2026-11-10", date_posted: "2026-11-10", amount: -1800, description: "Halden Media LLC", currency: "USD" },
          { date_transacted: "2026-11-11", date_posted: "2026-11-11", amount: 42.5, description: "Key Food", currency: "USD" },
          { date_transacted: "2026-11-12", date_posted: "2026-11-12", amount: 500, description: "Transfer to Savings", currency: "USD" },
        ],
      },
      { type: "depository", subtype: "savings", starting_balance: 50, currency: "USD", meta: { name: "Probe Savings", mask: "0002" }, transactions: [] },
    ],
  };
  const r = await pull(config, 3);
  console.log(`probe: status=${r.status} accounts=${r.accounts.length} added=${r.added.length}`);
  for (const t of r.added) {
    console.log(`  ${t.date} pending=${t.pending} sign=${Math.sign(t.amount)} pfc=${t.personal_finance_category?.detailed ?? "none"} merchant_name=${t.merchant_name ? "yes" : "no"} type=${t.transaction_type ?? "-"}`);
  }
  for (const a of r.accounts) console.log(`  account ${a.type}/${a.subtype} mask=${a.mask} hasBalance=${a.balances.current !== null}`);
}

/**
 * --probe-good: Plaid's standard test user (user_good), as Plaid sends it. For each
 * distinct transaction name: the account it's on, Plaid's raw sign (+ = money OUT in
 * Plaid's convention), Plaid's category, and the sign Runway stores (+ = money IN).
 * Sandbox data only; signs, not amounts.
 */
async function probeGood() {
  const plaid = plaidClient();
  const { public_token } = await plaid.sandbox.createPublicToken({ institution_id: INSTITUTION.id, initial_products: ["transactions"], options: { transactions: { days_requested: 90 } } });
  const { access_token } = await plaid.item.exchangePublicToken({ public_token });
  try {
    let added: Plaid.Transaction[] = [];
    for (let i = 0; i < 20; i++) {
      const page = await plaid.transactions.sync({ access_token, count: 500 });
      added = page.added;
      if (String(page.transactions_update_status) === "HISTORICAL_UPDATE_COMPLETE" && added.length > 0) break;
      await sleep(3000);
    }
    const { accounts } = await plaid.accounts.get({ access_token });
    const acct = new Map(accounts.map((a) => [a.account_id, `${a.type}/${a.subtype}`]));
    const seen = new Set<string>();
    console.log("account            | Plaid raw | Runway | Plaid category                              | name");
    for (const t of added.sort((a, b) => (acct.get(a.account_id) ?? "").localeCompare(acct.get(b.account_id) ?? ""))) {
      const key = `${t.account_id}|${t.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const ours = normalizeTransaction(t, (id) => id);
      const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "-" : "0");
      console.log(`${(acct.get(t.account_id) ?? "?").padEnd(18)} | ${sign(t.amount).padEnd(9)} | ${(ours ? sign(ours.amountCents) : "skip").padEnd(6)} | ${(t.personal_finance_category?.detailed ?? "-").padEnd(43)} | ${t.name}`);
    }
  } finally {
    await plaid.item.remove({ access_token }).catch(() => {});
  }
}

async function seed(slug: string) {
  const p = PERSONA_SOURCES.find((x) => x.slug === slug)!;
  const config = customUser(p);
  const expected = config.override_accounts.reduce((s, a) => s + a.transactions.length, 0);
  const asOf = new Date().toISOString();
  const r = await pull(config, expected);

  // Plaid's account ids are new each time: map them back to the persona's by mask.
  const byMask = new Map(p.accounts.map((a) => [a.mask, a]));
  const ids = new Map<string, string>();
  const accounts: Account[] = [];
  for (const pa of r.accounts) {
    const mine = pa.mask ? byMask.get(pa.mask) : undefined;
    if (!mine) continue;
    ids.set(pa.account_id, mine.id);
    const n = normalizeAccount(pa, { institution: mine.institution, id: mine.id, asOf });
    if (n) accounts.push({ ...n, name: mine.name, tier: mine.tier, purpose: mine.purpose, paymentDueDay: mine.paymentDueDay, paysInFull: mine.paysInFull });
  }
  const normalized = r.added.map((t) => normalizeTransaction(t, (id) => ids.get(id))).filter((t): t is Transaction => t !== null);
  const transactions = markInternalTransfers(normalized, accounts).sort((a, b) => (a.postedDate < b.postedDate ? 1 : a.postedDate > b.postedDate ? -1 : a.id < b.id ? -1 : 1));

  const categories = new Map<string, number>();
  for (const t of transactions) categories.set(t.category, (categories.get(t.category) ?? 0) + 1);
  console.log(`${slug}: status=${r.status} accounts=${accounts.length}/${p.accounts.length} transactions=${transactions.length}/${expected} internal=${transactions.filter((t) => t.isInternalTransfer).length}`);
  console.log(`  categories: ${[...categories].map(([c, n]) => `${c} ${n}`).join(", ")}`);

  mkdirSync(OUT_DIR, { recursive: true });
  const snapshot = { source: "plaid-sandbox", institution: INSTITUTION.name, fetchedAt: asOf, personaToday: p.today, accounts, transactions };
  writeFileSync(join(OUT_DIR, `${slug}.json`), `${JSON.stringify(snapshot, null, 1)}\n`);
}

async function main() {
  try {
    if (process.argv.includes("--probe")) return await probe();
    if (process.argv.includes("--probe-good")) return await probeGood();
    // `npm run seed:plaid -- gig` re-seeds just the personas named; none named: all of them.
    const only = PERSONAS.filter((s) => process.argv.includes(s));
    for (const slug of only.length ? only : PERSONAS) await seed(slug);
  } catch (e) {
    console.error("Plaid request failed:", plaidErrorCode(e));
    process.exitCode = 1;
  }
}

void main();
