"use client";

// Money rules → "Where each payment goes": drag the Payday Plan's steps into your own
// order, set each step's cap, and see the next payment's split change as you go. Order
// decides who is filled first when a payment can't cover everything; leftover stays in
// checking. Tax and Bills are recommended first; moving them down asks first.

import { useState, type DragEvent } from "react";
import { createPortal } from "react-dom";
import { paydayPlan, windfallSplits } from "@/lib/engine/plan";
import { isCustomSplit, RECOMMENDED_TOP, rulesOf, SPEND_CAP_DEFAULT_PCT, STYLES } from "@/lib/engine/rules";
import type { Profile, SavingsStyle, SplitPolicy, StepId } from "@/lib/types";
import { SplitBar } from "./freelanceSection";
import { InfoTip } from "./InfoTip";
import { Card, Chip } from "./ui";

type Update = (fn: (p: Profile) => Profile) => void;

const STEP_LABEL: Record<StepId, string> = {
  tax: "Tax set-aside",
  bills: "Bills & everyday spending",
  buffer: "Emergency fund",
  goals: "Goals",
  retirement: "Retirement",
  spend: "Extra to spend",
};

const SAVINGS: StepId[] = ["buffer", "goals", "retirement", "spend"];

/** Tax or Bills below a savings step: the order Runway warns about. */
function risky(order: StepId[]): StepId | null {
  for (const top of RECOMMENDED_TOP) {
    const i = order.indexOf(top);
    if (SAVINGS.some((s) => order.indexOf(s) < i)) return top;
  }
  return null;
}

function PctInput({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <input
        aria-label={label}
        inputMode="numeric"
        className="w-12 rounded-md border border-line bg-surface px-1.5 py-0.5 text-right text-xs font-bold"
        value={String(value)}
        onChange={(e) => {
          const n = Number(e.target.value.replace(/\D/g, "").slice(0, 3));
          if (Number.isFinite(n)) onChange(Math.min(100, n));
        }}
      />
      %
    </span>
  );
}

export function SplitOrderCard({ p, update }: { p: Profile; update: Update }) {
  const plan = paydayPlan(p);
  const rules = plan.rules;
  const order = rules.order;
  const custom = isCustomSplit(p);
  const style = rulesOf(p).savingsStyle;
  const [dragging, setDragging] = useState<number | null>(null);
  const [pending, setPending] = useState<{ order: StepId[]; step: StepId } | null>(null);
  const [confirmPreset, setConfirmPreset] = useState<SavingsStyle | null>(null);
  const next = windfallSplits(p).find((w) => !w.accepted) ?? windfallSplits(p)[0];

  const setPolicy = (patch: Partial<SplitPolicy>) => update((q) => ({ ...q, splitPolicy: { ...q.splitPolicy, ...patch } }));
  const applyOrder = (o: StepId[]) => setPolicy({ order: o });
  const tryOrder = (o: StepId[]) => {
    const step = risky(o);
    // Warn only when this move creates the risky order (not when it already was).
    if (step && !risky(order)) setPending({ order: o, step });
    else applyOrder(o);
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    const o = [...order];
    const [s] = o.splice(from, 1);
    o.splice(to, 0, s);
    tryOrder(o);
  };
  const choosePreset = (s: SavingsStyle) => update((q) => ({ ...q, rules: { ...q.rules, savingsStyle: s }, splitPolicy: undefined }));

  const cap = (s: StepId) => {
    switch (s) {
      case "tax":
        return <span>{p.tax?.setAsidePct ?? 0}% of each payment</span>;
      case "bills":
        return <span>What checking needs</span>;
      case "buffer":
        return <span><PctInput label="Emergency fund %" value={rules.bufferPct} onChange={(v) => setPolicy({ bufferPct: v })} /> after tax</span>;
      case "retirement":
        return <span><PctInput label="Retirement %" value={rules.retirementPct} onChange={(v) => setPolicy({ retirementPct: v })} /> after tax</span>;
      case "goals":
        return <span>{rules.goalPace > 1 ? `${rules.goalPace}× ` : ""}monthly pace</span>;
      case "spend": {
        const last = order[order.length - 1] === "spend";
        if (rules.spendPct === null && last) {
          return (
            <span>
              All that&apos;s left{" "}
              <button type="button" onClick={() => setPolicy({ spendPct: SPEND_CAP_DEFAULT_PCT })} className="text-accent-strong underline decoration-dotted">set a cap</button>
            </span>
          );
        }
        return <span><PctInput label="Extra to spend %" value={rules.spendPct ?? SPEND_CAP_DEFAULT_PCT} onChange={(v) => setPolicy({ spendPct: v })} /> after tax</span>;
      }
    }
  };

  return (
    <Card title={<InfoTip term="splitOrder">Where each payment goes</InfoTip>}>
      <div className="flex flex-wrap items-center gap-1.5">
        {(Object.keys(STYLES) as SavingsStyle[]).map((k) => {
          const on = !custom && style === k;
          return (
            <button
              key={k}
              type="button"
              onClick={() => (custom ? setConfirmPreset(k) : choosePreset(k))}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold ${on ? "bg-accent text-white" : "bg-[#f1ece4] text-muted hover:text-ink"}`}
            >
              {STYLES[k].label}
            </button>
          );
        })}
        {custom && <span className="rounded-lg bg-accent px-2.5 py-1 text-xs font-bold text-white">Custom</span>}
      </div>
      {confirmPreset && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-sun-soft px-3 py-2 text-sm">
          Replace your custom order and caps with {STYLES[confirmPreset].label}?
          <button type="button" onClick={() => { choosePreset(confirmPreset); setConfirmPreset(null); }} className="rounded-lg bg-accent px-2.5 py-1 text-xs font-bold text-white">Replace</button>
          <button type="button" onClick={() => setConfirmPreset(null)} className="text-xs font-bold text-muted hover:text-ink">Cancel</button>
        </div>
      )}

      <div className="mt-4 space-y-5">
        <ol className="space-y-1.5" aria-label="Order a payment fills these steps">
          {order.map((s, i) => (
            <li
              key={s}
              draggable
              onDragStart={(e: DragEvent) => {
                setDragging(i);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragging !== null) move(dragging, i);
                setDragging(null);
              }}
              onDragEnd={() => setDragging(null)}
              className={`flex items-center gap-2 rounded-xl bg-surface px-2.5 py-2 text-sm ring-1 ${dragging === i ? "opacity-50 ring-accent" : "ring-line"}`}
            >
              <span aria-hidden="true" className="cursor-grab select-none text-muted">⋮⋮</span>
              <span className="w-4 text-xs font-bold text-muted">{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="font-bold">{STEP_LABEL[s]}</span>
                {RECOMMENDED_TOP.includes(s) && <span className="ml-1.5 align-middle"><Chip tone="accent">Recommended</Chip></span>}
                <span className="block text-xs text-muted">{cap(s)}</span>
              </span>
              <span className="flex flex-col">
                <button type="button" aria-label={`Move ${STEP_LABEL[s]} up`} disabled={i === 0} onClick={() => move(i, i - 1)} className="px-1 text-xs text-muted hover:text-ink disabled:opacity-30">▲</button>
                <button type="button" aria-label={`Move ${STEP_LABEL[s]} down`} disabled={i === order.length - 1} onClick={() => move(i, i + 1)} className="px-1 text-xs text-muted hover:text-ink disabled:opacity-30">▼</button>
              </span>
            </li>
          ))}
        </ol>

        <div>
          {next ? (
            <>
              <div className="mb-2 text-xs font-bold text-muted">Next payment, split your way</div>
              <SplitBar w={next} />
              {next.shortfall && <p className="mt-2 rounded-lg bg-tight-soft px-3 py-1.5 text-xs font-bold text-tight">{next.note}</p>}
            </>
          ) : (
            <p className="text-sm text-muted">No client payments to split in the next 12 weeks.</p>
          )}
        </div>
      </div>

      {pending && createPortal(
        <div role="dialog" aria-modal="true" aria-labelledby="order-warning" className="fixed inset-0 z-50 grid place-items-center px-4" style={{ background: "rgba(30, 36, 32, 0.3)" }}>
          <div className="card w-full max-w-md p-5">
            <h3 id="order-warning" className="font-display text-lg font-bold">Move {STEP_LABEL[pending.step]} down?</h3>
            <p className="mt-2 text-sm">
              {pending.step === "tax"
                ? "If a payment runs out before Tax, less gets set aside, and you'll owe the difference when estimated tax is due."
                : "If a payment runs out before Bills, checking could come up short before your next payment."}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setPending(null)} className="rounded-lg px-3 py-1.5 text-sm font-bold text-muted hover:text-ink">Keep recommended</button>
              <button type="button" onClick={() => { applyOrder(pending.order); setPending(null); }} className="rounded-lg bg-warn px-3 py-1.5 text-sm font-bold text-white">Move anyway</button>
            </div>
          </div>
        </div>,
        // Rendered at the page level: the card blurs its backdrop, which would trap a
        // fixed-position dialog inside it.
        document.body,
      )}
    </Card>
  );
}
