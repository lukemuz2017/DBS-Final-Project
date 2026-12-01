"use client";

// The Checklist tab: every Payday Plan split you accepted, by what's left to do.
// Ready to move: the money landed, make the moves (or skip one).
// Waiting for payment: accepted, the money hasn't arrived.
// Done: every move made, seen in the bank or skipped (last 30 days).
// Money logic lives in src/lib/paydays.ts and src/lib/engine/actuals.ts.

import { checklistGroups, type ChecklistEntry } from "@/lib/engine/actuals";
import { windfallSplits, type WindfallSplit } from "@/lib/engine/plan";
import { fmtDate, usd } from "@/lib/format";
import type { Profile } from "@/lib/types";
import { useContext } from "react";
import { accountName, ApproveTransfers, PaydayControls, type Update } from "./paydayPanel";

export function ChecklistTab({ p, update, focusKey, onOpenPlan }: { p: Profile; update: Update; focusKey?: string | null; onOpenPlan: () => void }) {
  const { ready, waiting, done } = checklistGroups(p);
  const transfers = useContext(ApproveTransfers);
  const splits = new Map(windfallSplits(p).filter((w) => w.key).map((w) => [w.key!, w]));

  if (ready.length + waiting.length + done.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted">
        Nothing to do yet. Accept a split in the{" "}
        <button type="button" onClick={onOpenPlan} className="font-bold text-accent-strong hover:underline">Payday Plan</button> and it lands here.
      </p>
    );
  }

  return (
    <div className="space-y-6">
      {ready.length + waiting.length === 0 && <p className="text-sm text-muted">{transfers ? "Nothing to approve right now." : "Nothing to move right now."}</p>}
      {ready.length > 0 && (
        <Section title={transfers ? "Ready to approve" : "Ready to move"}>
          {ready.map((e) => <Entry key={e.d.key} p={p} e={e} w={splits.get(e.d.key)} update={update} focused={focusKey === e.d.key} />)}
        </Section>
      )}
      {waiting.length > 0 && (
        <Section title="Waiting for payment">
          {waiting.map((e) => <Entry key={e.d.key} p={p} e={e} w={splits.get(e.d.key)} update={update} focused={focusKey === e.d.key} />)}
        </Section>
      )}
      {done.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer list-none text-sm font-bold text-muted hover:text-ink">
            <span className="inline-block transition-transform group-open:rotate-90">›</span> Done ({done.length})
          </summary>
          <ul className="mt-2 divide-y divide-line text-sm">
            {done.map((e) => <DoneLine key={e.d.key} e={e} />)}
          </ul>
        </details>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 font-display text-lg font-bold text-accent-strong">{title}</h3>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function Entry({ p, e, w, update, focused }: { p: Profile; e: ChecklistEntry; w?: WindfallSplit; update: Update; focused: boolean }) {
  const name = e.item?.streamName ?? w?.event.sourceName ?? "Payment";
  const r = e.list.receipt;
  return (
    <div id={`check-${e.d.key}`} className={`scroll-mt-24 rounded-xl p-4 ring-1 ${focused ? "ring-2 ring-accent" : "ring-line"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="font-bold">{name}</div>
          <div className="text-xs text-muted">
            {r ? `Landed ${fmtDate(r.date)} in ${accountName(p, r.accountId)}` : `Expected ${fmtDate(e.item?.expectedDate ?? w?.event.date.base ?? "")}`}
          </div>
        </div>
        <div className="tabular text-lg font-extrabold text-accent-strong">{usd(r?.amountCents ?? e.d.basisCents)}</div>
      </div>
      {w ? (
        <PaydayControls p={p} w={w} update={update} streamName={name} />
      ) : (
        <p className="mt-2 text-xs text-muted">This payment is no longer in the 12-week plan.</p>
      )}
    </div>
  );
}

function DoneLine({ e }: { e: ChecklistEntry }) {
  const steps = e.list.steps;
  const skipped = steps.filter((s) => s.status === "skipped").length;
  const made = steps.length - skipped;
  return (
    <li className="flex flex-wrap justify-between gap-2 py-1.5">
      <span>
        <strong>{e.item?.streamName ?? "Payment"}</strong>{" "}
        <span className="text-muted">· landed {fmtDate(e.list.receipt!.date)} · {made} moved{skipped ? `, ${skipped} skipped` : ""}</span>
      </span>
      <span className="tabular font-bold">{usd(e.list.receipt!.amountCents)}</span>
    </li>
  );
}
