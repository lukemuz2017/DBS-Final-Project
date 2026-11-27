"use client";

import { accountGaps, type AccountGap } from "@/lib/engine/gaps";
import { GLOSSARY } from "@/lib/glossary";
import { rulesOf } from "@/lib/engine/rules";
import type { Profile } from "@/lib/types";
import { InfoTip } from "./InfoTip";

// Account suggestions: account types the user is missing (never banks or funds).
// One compact row each: the title (hover for why), the action, and "Not now".

export function GapsList({ p, onDismiss, onAct }: { p: Profile; onDismiss: (id: AccountGap["id"]) => void; onAct?: (g: AccountGap) => void }) {
  const gaps = accountGaps(p);
  if (gaps.length === 0) return null;
  return (
    <section aria-label="Account suggestions" className="rounded-xl bg-sun-soft px-3 py-2 ring-1 ring-sun">
      <div className="text-xs font-extrabold uppercase tracking-wider text-tight">Worth setting up</div>
      <ul className="mt-1 divide-y divide-line">
        {gaps.map((g) => (
          <li key={g.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5">
            <span className="text-sm font-bold">
              <InfoTip tip={{ title: g.about, body: g.term ? <>{g.why}<span className="mt-2 block">{GLOSSARY[g.term].body}</span></> : g.why }}>{g.title}</InfoTip>
            </span>
            <span className="flex shrink-0 gap-1.5 text-xs font-bold">
              {onAct && (
                <button type="button" onClick={() => onAct(g)} className="rounded-lg bg-accent px-2.5 py-1 text-white hover:bg-accent-strong">
                  {g.id === "emergency-goal" ? "Create goal" : g.id === "employer-match" ? "Update 401(k)" : "Add account"}
                </button>
              )}
              <button type="button" onClick={() => onDismiss(g.id)} className="rounded-lg px-2 py-1 text-muted hover:text-ink">Not now</button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Update helper: remember a dismissed suggestion in the money rules. */
export function dismissGap(p: Profile, id: string): Profile {
  const r = rulesOf(p);
  return { ...p, rules: { ...p.rules, dismissedGaps: [...new Set([...r.dismissedGaps, id])] } };
}
