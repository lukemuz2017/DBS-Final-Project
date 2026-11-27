import "server-only";

// Bank sync for signed-in users: pulls a connection's accounts and new transactions
// from Plaid into Supabase. Used by the connect flow, "Refresh", and the daily cron.
//
// - Runs with the admin (service role) client: it must read connection_secrets, and
//   the cron has no user session. Every write sets user_id from the connection row.
// - Incremental: /transactions/sync resumes from the saved cursor, so each run only
//   fetches what changed, and history builds up over time.
// - Logs ids and counts only: never tokens, amounts or descriptions.

import { createAdminClient } from "../supabase/server";
import { decryptToken } from "./crypto";
import { plaidClient, plaidErrorCode } from "./plaid/client";
import { normalizeAccount, normalizeTransaction } from "./plaid/normalize";
import { accountFromRow, transactionFromRow, type BankAccountRow, type BankTransactionRow } from "./rows";
import { markInternalTransfers } from "./transfers";
import type { Plaid } from "plaid";

/** Days of history to ask Plaid for when a bank is first connected (Plaid's maximum). */
export const HISTORY_DAYS = 730;
/** Days of recent transactions re-checked for transfer pairs after each sync. */
const PAIRING_WINDOW_DAYS = 45;

type Db = ReturnType<typeof createAdminClient>;

export interface SyncResult {
  connectionId: string;
  accounts: number;
  added: number;
  modified: number;
  removed: number;
  status: string;
}

function must<T>(r: { data: T | null; error: { code?: string; message?: string } | null }, what: string): T {
  if (r.error || r.data === null) throw new Error(`${what} failed${r.error?.code ? ` (${r.error.code})` : ""}`);
  return r.data;
}

export async function syncConnection(connectionId: string): Promise<SyncResult> {
  const db = createAdminClient();
  const conn = must(await db.from("connections").select("id, user_id, institution_name, sync_cursor").eq("id", connectionId).single<{ id: string; user_id: string; institution_name: string; sync_cursor: string | null }>(), "load connection");
  const secret = must(await db.from("connection_secrets").select("access_token_ciphertext").eq("connection_id", connectionId).single<{ access_token_ciphertext: string }>(), "load secret");
  const access_token = decryptToken(secret.access_token_ciphertext);
  const plaid = plaidClient();

  try {
    // 1. Accounts and balances. New accounts get default settings; existing ones keep
    //    the user's settings and only get fresh balances.
    const { accounts } = await plaid.accounts.get({ access_token });
    const existing = must(await db.from("bank_accounts").select("id, provider_account_id").eq("connection_id", conn.id), "load accounts") as { id: string; provider_account_id: string }[];
    const ids = new Map(existing.map((r) => [r.provider_account_id, r.id]));
    const asOf = new Date().toISOString();
    for (const pa of accounts) {
      const a = normalizeAccount(pa, { institution: conn.institution_name, asOf });
      if (!a) continue;
      const balance = { balance_cents: a.balanceCents, available_cents: pa.balances.available === null ? null : Math.round(pa.balances.available * 100), balance_as_of: a.balanceAsOf, mask: a.mask };
      const known = ids.get(pa.account_id);
      if (known) {
        must(await db.from("bank_accounts").update(balance).eq("id", known).select("id"), "update balance");
      } else {
        const row = must(await db.from("bank_accounts").insert({
          user_id: conn.user_id, connection_id: conn.id, provider_account_id: pa.account_id,
          institution: conn.institution_name, name: a.name, type: a.type, tier: a.tier, pays_in_full: true, ...balance,
        }).select("id").single<{ id: string }>(), "add account");
        ids.set(pa.account_id, row.id);
      }
    }

    // 2. Transactions since the saved cursor. If Plaid's data changes mid-pagination,
    //    restart the whole loop from the starting cursor (Plaid's rule).
    const start = conn.sync_cursor ?? undefined;
    let page = await pullSince(plaid, access_token, start);
    if (!page.ok) page = await pullSince(plaid, access_token, start);
    if (!page.ok) throw page.error;

    const rows = [...page.added, ...page.modified]
      .map((t) => normalizeTransaction(t, (id) => ids.get(id)))
      .filter((t) => t !== null)
      .map((t) => ({
        user_id: conn.user_id, account_id: t.accountId, provider_txn_id: t.id, posted_date: t.postedDate,
        amount_cents: t.amountCents, merchant: t.merchant, category: t.category, is_internal_transfer: Boolean(t.isInternalTransfer),
      }));
    for (let i = 0; i < rows.length; i += 500) {
      must(await db.from("bank_transactions").upsert(rows.slice(i, i + 500), { onConflict: "account_id,provider_txn_id" }).select("id"), "save transactions");
    }
    const removedIds = page.removed.map((r) => r.transaction_id).filter(Boolean);
    if (removedIds.length > 0 && ids.size > 0) {
      must(await db.from("bank_transactions").delete().in("account_id", [...ids.values()]).in("provider_txn_id", removedIds).select("id"), "remove transactions");
    }

    // 3. Transfers between the user's own accounts, across all their banks.
    await pairTransfers(db, conn.user_id);

    // 4. Remember where we got to.
    must(await db.from("connections").update({ sync_cursor: page.cursor, last_synced_at: new Date().toISOString(), status: "active", last_error_code: null }).eq("id", conn.id).select("id"), "save cursor");
    console.info("[runway] bank sync", conn.id, { accounts: ids.size, added: page.added.length, modified: page.modified.length, removed: removedIds.length, status: page.status });
    return { connectionId: conn.id, accounts: ids.size, added: page.added.length, modified: page.modified.length, removed: removedIds.length, status: page.status };
  } catch (e) {
    const code = plaidErrorCode(e);
    const status = code.includes("ITEM_LOGIN_REQUIRED") ? "needs_reauth" : "error";
    await db.from("connections").update({ status, last_error_code: code.slice(0, 120) }).eq("id", conn.id);
    console.error("[runway] bank sync failed", conn.id, code);
    throw e;
  }
}

async function pullSince(plaid: ReturnType<typeof plaidClient>, access_token: string, cursor: string | undefined) {
  const added: Plaid.Transaction[] = [];
  const modified: Plaid.Transaction[] = [];
  const removed: Plaid.RemovedTransaction[] = [];
  let next = cursor;
  let status = "";
  try {
    for (;;) {
      const p = await plaid.transactions.sync({ access_token, cursor: next, count: 500 });
      added.push(...p.added);
      modified.push(...p.modified);
      removed.push(...p.removed);
      next = p.next_cursor;
      status = String(p.transactions_update_status);
      if (!p.has_more) break;
    }
    return { ok: true as const, added, modified, removed, cursor: next, status };
  } catch (error) {
    if (plaidErrorCode(error).includes("TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION")) return { ok: false as const, error };
    throw error;
  }
}

/** Re-check recent transactions for transfer pairs (two sides can arrive on different days or from different banks). */
async function pairTransfers(db: Db, userId: string) {
  const since = new Date(Date.now() - PAIRING_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
  const accounts = (must(await db.from("bank_accounts").select("*").eq("user_id", userId), "load accounts") as BankAccountRow[]).map(accountFromRow);
  const recent = (must(await db.from("bank_transactions").select("*").eq("user_id", userId).gte("posted_date", since), "load transactions") as BankTransactionRow[]).map(transactionFromRow);
  const before = new Set(recent.filter((t) => t.isInternalTransfer).map((t) => t.id));
  const newlyPaired = markInternalTransfers(recent, accounts).filter((t) => t.isInternalTransfer && !before.has(t.id)).map((t) => t.id);
  if (newlyPaired.length > 0) {
    must(await db.from("bank_transactions").update({ is_internal_transfer: true }).in("id", newlyPaired).select("id"), "mark transfers");
  }
}

/** Sync every connection that isn't waiting on the user (the daily cron). */
export async function syncAll(): Promise<{ ok: number; failed: number }> {
  const db = createAdminClient();
  const conns = must(await db.from("connections").select("id").in("status", ["active", "error"]), "list connections") as { id: string }[];
  let ok = 0;
  let failed = 0;
  for (const c of conns) {
    try {
      await syncConnection(c.id);
      ok++;
    } catch {
      failed++;
    }
  }
  return { ok, failed };
}
