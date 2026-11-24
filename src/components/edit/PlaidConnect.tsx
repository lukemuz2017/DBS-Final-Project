"use client";

// Signed-in users: connect a bank through Plaid Link (Sandbox for now). Plaid's own
// window handles the bank sign-in; Runway never sees the username or password. When
// it's done, the server swaps the one-time token, stores the access token encrypted,
// runs the first sync, and the account list reloads.

import { useCallback, useEffect, useState } from "react";
import { usePlaidLink, type PlaidLinkOnSuccess } from "react-plaid-link";
import { certainDuplicates, dismissKey, replaceTyped } from "@/lib/bank/duplicates";
import type { BankOps } from "@/lib/store/types";
import type { Profile } from "@/lib/types";
import { PlusIcon, SmallButton } from "./fields";

export function PlaidConnect({ bank, onConnected }: { bank: BankOps; onConnected?: () => void }) {
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "starting" | "saving">("");
  const [message, setMessage] = useState("");

  const onSuccess = useCallback<PlaidLinkOnSuccess>(
    async (public_token, metadata) => {
      setToken(null);
      setBusy("saving");
      setMessage("");
      try {
        const res = await fetch("/api/plaid/exchange", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ public_token, institution: metadata.institution?.name ?? "" }),
        });
        const j = (await res.json().catch(() => ({}))) as { error?: string; warning?: string };
        if (!res.ok) throw new Error(j.error ?? "Couldn't connect the bank.");
        await bank.reload();
        setMessage(j.warning ?? "");
        onConnected?.();
      } catch (e) {
        setMessage(e instanceof Error ? e.message : "Couldn't connect the bank.");
      } finally {
        setBusy("");
      }
    },
    [bank, onConnected],
  );

  const { open, ready } = usePlaidLink({ token, onSuccess, onExit: () => setToken(null) });
  useEffect(() => {
    if (token && ready) open();
  }, [token, ready, open]);

  async function start() {
    setBusy("starting");
    setMessage("");
    try {
      const res = await fetch("/api/plaid/link-token", { method: "POST" });
      const j = (await res.json().catch(() => ({}))) as { link_token?: string; error?: string };
      if (!res.ok || !j.link_token) throw new Error(j.error ?? "Couldn't start the bank connection.");
      setToken(j.link_token);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Couldn't start the bank connection.");
    } finally {
      setBusy("");
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      {message && <span className="text-xs font-bold text-warn" role="status">{message}</span>}
      {busy === "saving" ? (
        <span className="text-xs font-bold text-muted" role="status">Connecting… pulling your accounts</span>
      ) : (
        <SmallButton onClick={() => void start()}>
          <PlusIcon /> {busy === "starting" ? "Opening…" : "Connect a bank"}
        </SmallButton>
      )}
    </span>
  );
}

/**
 * A connected account that's certainly the same as one typed in by hand: offer to replace
 * the typed-in one, so the same money isn't counted twice. Not certain: nothing is asked.
 */
export function DuplicatePrompts({ p, update }: { p: Profile; update: (fn: (p: Profile) => Profile) => void }) {
  const dups = certainDuplicates(p);
  if (dups.length === 0) return null;
  const name = (id: string) => {
    const a = p.accounts.find((x) => x.id === id);
    return a ? `${a.institution} ${a.name}`.trim() : "account";
  };
  return (
    <div className="space-y-2">
      {dups.map((d) => (
        <div key={dismissKey(d)} className="card flex flex-wrap items-center justify-between gap-3 bg-sun-soft px-4 py-3 text-sm">
          <span>
            <strong>{name(d.syncedId)}</strong> (connected) looks like <strong>{name(d.typedId)}</strong>, which you typed in. Replace it so it isn&apos;t counted twice?
          </span>
          <span className="flex gap-1">
            <SmallButton onClick={() => update((q) => replaceTyped(q, d))}>Replace</SmallButton>
            <SmallButton onClick={() => update((q) => ({ ...q, rules: { ...q.rules, dismissedGaps: [...(q.rules?.dismissedGaps ?? []), dismissKey(d)] } }))}>Keep both</SmallButton>
          </span>
        </div>
      ))}
    </div>
  );
}

export function RefreshBank({ bank }: { bank: BankOps }) {
  const [state, setState] = useState<"" | "busy" | "done" | "error">("");
  async function go() {
    setState("busy");
    try {
      await bank.refresh();
      setState("done");
    } catch {
      setState("error");
    }
  }
  return (
    <SmallButton onClick={() => void go()} label="Refresh bank data">
      {state === "busy" ? "Refreshing…" : state === "done" ? "Up to date" : state === "error" ? "Refresh failed, retry" : "Refresh"}
    </SmallButton>
  );
}
