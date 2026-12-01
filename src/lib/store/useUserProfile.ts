"use client";

// A signed-in user's profile and plan, loaded from and saved to Supabase (RLS keeps
// every query to their own rows). Edits apply on screen at once and save shortly after.
// Logs never include money or descriptions: only ids and error codes.

import { useAuth } from "@clerk/nextjs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { forgetAccounts } from "../bank/duplicates";
import { accountFromRow, accountSettings, transactionFromRow, type BankAccountRow, type BankTransactionRow } from "../bank/rows";
import { withTaxTracking } from "../engine/rules";
import { withBankSpending } from "../engine/spending";
import { addDays } from "../format";
import { useSupabase } from "../supabase/client";
import type { Account, Profile, Transaction } from "../types";
import { planDataOf, PLAN_SCHEMA_VERSION, profileColumns, todayIn, toProfile, validatePlanData, type ProfileRow } from "./planData";
import type { BankOps, ProfileStore } from "./types";

/** How far back synced transactions are loaded into the app (all of it stays in the database). */
const TRANSACTION_DAYS = 60;

/** Synced accounts and recent transactions (RLS: only this user's rows). Missing tables count as none. */
async function loadBank(supabase: SupabaseClient, today: string): Promise<{ accounts: Account[]; transactions: Transaction[] }> {
  const a = await supabase.from("bank_accounts").select("*").order("created_at");
  if (a.error) {
    console.error("[runway] load bank accounts failed", a.error.code);
    return { accounts: [], transactions: [] };
  }
  const t = await supabase.from("bank_transactions").select("*").gte("posted_date", addDays(today, -TRANSACTION_DAYS)).order("posted_date", { ascending: false }).limit(5000);
  if (t.error) console.error("[runway] load bank transactions failed", t.error.code);
  return { accounts: (a.data as BankAccountRow[]).map(accountFromRow), transactions: ((t.data ?? []) as BankTransactionRow[]).map(transactionFromRow) };
}

/** Hand-entered accounts from the plan, then the synced ones. */
function withBank(p: Profile, bank: { accounts: Account[]; transactions: Transaction[] }): Profile {
  return { ...p, accounts: [...p.accounts.filter((a) => !a.connectionId), ...bank.accounts], transactions: bank.transactions };
}

const settingsKey = (a: Account) => JSON.stringify(accountSettings(a));

export type UserProfileState =
  | { status: "loading" }
  | { status: "error"; message: string; retry: () => void }
  | { status: "new"; create: (p: Profile, timezone: string) => Promise<void> }
  | { status: "ready"; store: ProfileStore; saveError: string | null };

const SAVE_DELAY_MS = 600;

export function useUserProfile(): UserProfileState {
  const { isLoaded, userId } = useAuth();
  const supabase = useSupabase();
  const [phase, setPhase] = useState<"loading" | "error" | "new" | "ready">("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const timezone = useRef("America/Chicago");
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Last saved settings of each synced account, so only real changes are written. */
  const savedSettings = useRef(new Map<string, string>());
  const remember = (accounts: Account[]) => {
    for (const a of accounts) if (a.connectionId) savedSettings.current.set(a.id, settingsKey(a));
  };

  useEffect(() => {
    if (!isLoaded || !userId) return;
    let cancelled = false;
    (async () => {
      const prof = await supabase.from("profiles").select("*").maybeSingle<ProfileRow>();
      if (cancelled) return;
      if (prof.error) {
        console.error("[runway] load profile failed", prof.error.code);
        setErrorMessage("We couldn't load your account. Check your connection and try again.");
        setPhase("error");
        return;
      }
      if (!prof.data || !prof.data.onboarded_at) {
        setPhase("new");
        return;
      }
      const plan = await supabase.from("plans").select("data").maybeSingle<{ data: unknown }>();
      if (cancelled) return;
      try {
        if (plan.error) throw new Error(plan.error.code);
        timezone.current = prof.data.timezone;
        // Untaxed income always has estimated-tax tracking (old saved plans answered a question instead).
        const base = withTaxTracking(toProfile(prof.data, validatePlanData(plan.data?.data), todayIn(prof.data.timezone)));
        const bank = await loadBank(supabase, base.today);
        if (cancelled) return;
        remember(bank.accounts);
        setProfile(withBank(base, bank));
        setPhase("ready");
      } catch (e) {
        console.error("[runway] load plan failed", e instanceof Error ? e.message.slice(0, 60) : "unknown");
        setErrorMessage("Your saved plan couldn't be read. Nothing was changed; try again or contact us.");
        setPhase("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isLoaded, userId, supabase, attempt]);

  const save = useCallback(
    async (p: Profile) => {
      if (!userId) return;
      const a = await supabase.from("profiles").update(profileColumns(p)).eq("user_id", userId);
      const b = await supabase.from("plans").upsert({ user_id: userId, data: planDataOf(p), schema_version: PLAN_SCHEMA_VERSION });
      // Synced accounts: only the settings the user can change (tier, purpose, card details).
      let c: { error: { code?: string } | null } = { error: null };
      for (const acct of p.accounts.filter((x) => x.connectionId)) {
        const key = settingsKey(acct);
        if (savedSettings.current.get(acct.id) === key) continue;
        c = await supabase.from("bank_accounts").update(accountSettings(acct)).eq("id", acct.id);
        if (c.error) break;
        savedSettings.current.set(acct.id, key);
      }
      const err = a.error ?? b.error ?? c.error;
      if (err) console.error("[runway] save failed", err.code);
      setSaveError(err ? "Your last change didn't save. It will retry with your next change." : null);
    },
    [supabase, userId],
  );

  const update = useCallback(
    (fn: (p: Profile) => Profile) => {
      setProfile((prev) => {
        if (!prev) return prev;
        let next = fn(prev);
        // A form built from the shown profile carries the bank figure: keep the typed one saved.
        if (next.spendingFromBank) next = { ...next, spending: prev.spending, spendingFromBank: undefined };
        if (pending.current) clearTimeout(pending.current);
        pending.current = setTimeout(() => void save(next), SAVE_DELAY_MS);
        return next;
      });
    },
    [save],
  );

  const create = useCallback(
    async (p: Profile, tz: string) => {
      if (!userId) return;
      const a = await supabase.from("profiles").upsert({ user_id: userId, ...profileColumns(p), timezone: tz, onboarded_at: new Date().toISOString() });
      const b = a.error ? a : await supabase.from("plans").upsert({ user_id: userId, data: planDataOf(p), schema_version: PLAN_SCHEMA_VERSION });
      if (a.error || b.error) {
        console.error("[runway] create failed", (a.error ?? b.error)!.code);
        throw new Error("We couldn't save your setup. Check your connection and try again.");
      }
      timezone.current = tz;
      setProfile({ ...p, today: todayIn(tz) });
      setPhase("ready");
    },
    [supabase, userId],
  );

  const deleteAll = useCallback(async () => {
    if (!userId) return;
    // Revoke bank access at Plaid first; the rows themselves go with the profile below.
    const connections = await supabase.from("connections").select("id");
    for (const c of (connections.data ?? []) as { id: string }[]) {
      const res = await fetch("/api/plaid/disconnect", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ connectionId: c.id }) });
      if (!res.ok) throw new Error("We couldn't disconnect your bank. Nothing was deleted; try again.");
    }
    // Deleting the profile also deletes the plan and all bank data (on delete cascade).
    const { error } = await supabase.from("profiles").delete().eq("user_id", userId);
    if (error) {
      console.error("[runway] delete failed", error.code);
      throw new Error("We couldn't delete your data. Try again.");
    }
    setProfile(null);
    setPhase("new");
  }, [supabase, userId]);

  useEffect(() => () => {
    if (pending.current) clearTimeout(pending.current);
  }, []);

  const bank = useMemo<BankOps>(() => {
    const reload = async () => {
      const today = todayIn(timezone.current);
      const data = await loadBank(supabase, today);
      remember(data.accounts);
      setProfile((prev) => (prev ? withBank(prev, data) : prev));
    };
    const post = async (path: string, body?: object) => {
      const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Something went wrong. Try again.");
      return res.json();
    };
    return {
      reload,
      refresh: async () => {
        await post("/api/plaid/sync");
        await reload();
      },
      disconnect: async (connectionId: string) => {
        await post("/api/plaid/disconnect", { connectionId });
        // Forget the bank's accounts wherever the plan points at them (saved with the plan).
        update((q) => forgetAccounts(q, new Set(q.accounts.filter((a) => a.connectionId === connectionId).map((a) => a.id))));
        await reload();
      },
    };
  }, [supabase, update]);

  // Everyday spending comes from the bank once there's enough history; the typed amount is the fallback.
  const shown = useMemo(() => (profile ? withBankSpending(profile) : null), [profile]);

  if (phase === "error") return { status: "error", message: errorMessage, retry: () => { setPhase("loading"); setAttempt((n) => n + 1); } };
  if (phase === "new") return { status: "new", create };
  if (phase === "ready" && shown) return { status: "ready", store: { profile: shown, update, edited: false, mode: "user", deleteAll, bank }, saveError };
  return { status: "loading" };
}
