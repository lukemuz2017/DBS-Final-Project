"use client";

// The freelancer's money section: the payment splitter across the top (taxes
// first), with quarterly tax and Safe to spend side by side below it.

import { useState, type ReactNode } from "react";
import type { Forecast } from "@/lib/engine/forecast";
import { spentThisWeek } from "@/lib/engine/spending";
import { paydayPlan, safePay, windfallSplits, type SplitLeg, type WindfallSplit } from "@/lib/engine/plan";
import { isCustomSplit, PUSH_MIN_RUNWAY_WEEKS, STYLES, type ResolvedRules } from "@/lib/engine/rules";
import { fmtDate, fmtDay, usd } from "@/lib/format";
import type { Profile, SavingsStyle } from "@/lib/types";
import { centsToInput, parseDollars } from "@/lib/edit";
import { MoneyInput, PencilIcon, SmallButton, TitleTip } from "./edit/fields";
import { TaxBreakdown } from "./sections";
import { InfoTip } from "./InfoTip";
import { PaydayControls, paymentStatus, StatusLine } from "./paydayPanel";
import { Card, Meter } from "./ui";

const LEG_COLOR: Record<SplitLeg["kind"], { bar: string; chip: string }> = {
  tax: { bar: "bg-sun", chip: "bg-sun-soft ring-sun" },
  keep: { bar: "bg-[#c9bfae]", chip: "bg-[#f6f1e9] ring-line" },
  buffer: { bar: "bg-band", chip: "bg-accent-soft ring-accent/25" },
  retirement: { bar: "bg-[#b9c1e3]", chip: "bg-[#eef0f7] ring-[#c9cfe6]" },
  goals: { bar: "bg-[#e9bfcd]", chip: "bg-[#fbf0f4] ring-[#efd3dd]" },
  // The Extra: stays in checking. Dashed, so it reads as "left over", not a move.
  spend: { bar: "bg-accent", chip: "bg-surface ring-0 border border-dashed border-accent/60" },
};

// ---- shared bodies (no card chrome) ----

function TaxBody({ p, f, onEdit }: { p: Profile; f: Forecast; onEdit?: () => void }) {
  if (!p.tax || !f.tax) return null;
  const ready = f.tax.setAside + f.tax.plannedSetAside;
  const gap = f.tax.amount - ready;
  return (
    <div>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs font-bold text-accent-strong">Due {fmtDay(f.tax.dueDate)}</div>
          <div className="tabular text-3xl font-extrabold">≈ {usd(f.tax.amount)}</div>
          <div className="text-xs text-muted"><TaxBreakdown f={f} /></div>
        </div>
        {onEdit && <SmallButton onClick={onEdit} label="Tax settings"><PencilIcon /></SmallButton>}
      </div>
      <div className="mt-3"><Meter value={ready} max={f.tax.amount} tone={gap > 0 ? "tight" : "accent"} label="Tax set aside against estimate" /></div>
      <div className="mt-1.5 flex justify-between gap-2 text-sm">
        <span className="text-muted">
          {usd(f.tax.setAside)} saved{f.tax.plannedSetAside > 0 && <> + <InfoTip term="paydayAssumed">{usd(f.tax.plannedSetAside)} from upcoming payments</InfoTip></>}
        </span>
        <span className="shrink-0 font-bold">{gap > 0 ? `${usd(gap)} to go` : "Covered"}</span>
      </div>
    </div>
  );
}

/** Safe to spend: this week's everyday spending room (after bills, taxes and the Payday Plan), and how much of it is gone. */
function SafeToSpendBody({ p, update }: { p: Profile; update?: (fn: (p: Profile) => Profile) => void }) {
  const s = safePay(p);
  if (!s.feasible) return <p className="text-sm">Nothing safe to spend right now: even with no everyday spending, cash would fall about <strong>{usd(s.gapCents)}</strong> below your cushion.</p>;
  const week = spentThisWeek(p);
  const left = s.weeklyCents - week.cents;
  const usuallyOver = s.currentWeeklyCents > s.weeklyCents;
  return (
    <div>
      <div className="flex items-baseline gap-2">
        <span className="tabular text-3xl font-extrabold">{usd(s.weeklyCents)}</span>
        <span className="text-sm text-muted">/ week</span>
      </div>
      <div className="mt-3"><Meter value={week.cents} max={Math.max(1, s.weeklyCents)} tone={left < 0 ? "warn" : left < s.weeklyCents * 0.25 ? "tight" : "accent"} label="Spent this week against safe to spend" /></div>
      <div className="mt-1.5 flex justify-between gap-2 text-sm">
        <span className="text-muted">{usd(week.cents)} spent since {fmtDay(week.from)}</span>
        <span className={`shrink-0 font-bold ${left < 0 ? "text-warn" : ""}`}>{left >= 0 ? `${usd(left)} left` : `${usd(-left)} over`}</span>
      </div>
      <UsualSpending p={p} update={update} usual={s.currentWeeklyCents} over={usuallyOver ? s.currentWeeklyCents - s.weeklyCents : 0} />
    </div>
  );
}

/**
 * "You usually spend $X/week": from the bank once one is connected (read-only), otherwise
 * the amount typed at setup, editable here (its only home for freelancers since Dec 1).
 */
function UsualSpending({ p, update, usual, over }: { p: Profile; update?: (fn: (p: Profile) => Profile) => void; usual: number; over: number }) {
  const [editing, setEditing] = useState<string | null>(null);
  const tone = over > 0 ? "text-warn" : "text-muted";
  if (editing !== null && update) {
    const cents = parseDollars(editing || "0");
    const save = () => {
      if (cents === null || cents < 0) return;
      update((q) => ({ ...q, spending: { weeklyMeanCents: cents, weeklySdCents: Math.round(cents * 0.3) } }));
      setEditing(null);
    };
    return (
      <form className="mt-2 flex flex-wrap items-center gap-2 text-xs" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <span className="font-bold text-muted">You usually spend</span>
        <span className="w-28"><MoneyInput id="usual-spending" value={editing} onChange={setEditing} /></span>
        <span className="text-muted">/week</span>
        <button type="submit" disabled={cents === null || cents < 0} className="rounded-lg bg-accent px-2.5 py-1 font-bold text-white hover:bg-accent-strong disabled:opacity-40">Save</button>
        <button type="button" onClick={() => setEditing(null)} className="font-bold text-muted hover:text-ink">Cancel</button>
      </form>
    );
  }
  return (
    <p className={`mt-2 flex flex-wrap items-center gap-x-1.5 text-xs font-bold ${tone}`}>
      <span>You usually spend {usd(usual)}/week{over > 0 ? `: ${usd(over)} over` : ""}.</span>
      {p.spendingFromBank ? (
        <span className="font-normal text-muted">From your bank.</span>
      ) : (
        update && <button type="button" onClick={() => setEditing(centsToInput(usual))} aria-label="Edit usual weekly spending" className="text-muted hover:text-accent-strong"><PencilIcon /></button>
      )}
    </p>
  );
}

function PaymentTabs({ splits, i, setI }: { splits: WindfallSplit[]; i: number; setI: (k: number) => void }) {
  return (
    <div role="tablist" aria-label="Upcoming payments" className="flex flex-wrap gap-1">
      {splits.map((s, k) => (
        <button key={s.event.id} type="button" role="tab" aria-selected={k === i} onClick={() => setI(k)} className={`rounded-lg px-2.5 py-1 text-xs font-bold ${k === i ? "bg-accent text-white" : "bg-[#f1ece4] text-muted hover:text-ink"}`}>
          {fmtDate(s.receipt?.date ?? s.event.date.base)} · {usd(s.receipt?.amountCents ?? s.amountCents)}
        </button>
      ))}
    </div>
  );
}

/** Horizontal: payment on the left, one proportional bar, then the parts as equal tiles. */
export function SplitBar({ w }: { w: WindfallSplit }) {
  return (
    <div className="grid gap-4 md:grid-cols-[180px_1fr] md:items-center">
      <div>
        <div className="text-xs font-bold text-accent-strong">{w.receipt ? `Landed ${fmtDay(w.receipt.date)}` : fmtDay(w.event.date.base)}</div>
        <div className="font-bold leading-tight">{w.event.sourceName ?? w.event.label}</div>
        <div className="tabular text-2xl font-extrabold text-accent-strong">{usd(w.amountCents, { sign: true })}</div>
      </div>
      <div>
        <div className="flex h-3 overflow-hidden rounded-full" aria-hidden="true">
          {w.legs.map((l) => (
            <span key={l.kind} className={`${LEG_COLOR[l.kind].bar} border-r-2 border-surface last:border-r-0`} style={{ width: `${(l.amountCents / w.amountCents) * 100}%` }} />
          ))}
        </div>
        <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(130px,1fr))]">
          {w.legs.map((l) => (
            <li key={l.kind} className={`rounded-xl px-3 py-2 ring-1 ${LEG_COLOR[l.kind].chip}`}>
              <div className="text-[11px] font-bold text-muted">{l.label}</div>
              <div className="tabular text-lg font-extrabold">{usd(l.amountCents)}</div>
              {l.account && <div className="truncate text-[11px] text-muted">{l.kind === "spend" ? `stays in ${l.account}` : `→ ${l.account}`}</div>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const PAUSED_BECAUSE: Record<NonNullable<ResolvedRules["pausedBy"]>["reason"], (date?: string) => string> = {
  runway: () => `Cash Runway is under ${PUSH_MIN_RUNWAY_WEEKS} weeks`,
  dip: (date) => `checking could dip below $0${date ? ` around ${fmtDate(date)}` : ""}`,
};

/** Which savings style split these payments (and why Push hard is paused, if it is). */
function SplitFoot({ rules, onEditRules, custom }: { rules: ResolvedRules; onEditRules?: () => void; custom?: boolean }) {
  const style = (s: SavingsStyle) =>
    onEditRules ? (
      <button type="button" onClick={onEditRules} className="font-bold text-accent-strong underline decoration-dotted underline-offset-2 hover:text-ink">{STYLES[s].label}</button>
    ) : (
      <strong>{STYLES[s].label}</strong>
    );
  return (
    <p className="mt-3 text-xs text-muted">
      {rules.pushPaused && rules.pausedBy ? (
        <>Push hard is paused because {PAUSED_BECAUSE[rules.pausedBy.reason](rules.pausedBy.date)}, so this uses {style("balanced")}.</>
      ) : (
        custom ? (
          <>Split by your {onEditRules ? <button type="button" onClick={onEditRules} className="font-bold text-accent-strong underline decoration-dotted underline-offset-2 hover:text-ink">custom order</button> : <strong>custom order</strong>}.</>
        ) : (
          <>Split by your {style(rules.style)} order.</>
        )
      )}{" "}
      The forecast assumes you follow this plan.
    </p>
  );
}

export function FreelanceSection({ p, f, onEditTax, onEditRules, taxFallback, update, selectedKey, onSelectKey, onOpenChecklist }: {
  p: Profile;
  f: Forecast;
  onEditTax: () => void;
  onEditRules?: () => void;
  taxFallback?: ReactNode;
  /** Accept/adjust and the checklist need to change the profile. */
  update?: (fn: (p: Profile) => Profile) => void;
  /** The payment tab to show (the reminder's Review picks it). */
  selectedKey?: string | null;
  onSelectKey?: (key: string | null) => void;
  /** Accepted splits live in the Checklist tab. */
  onOpenChecklist?: (key?: string) => void;
}) {
  // Only payments still to decide: an accepted split moves to the Checklist.
  const all = windfallSplits(p);
  const splits = all.filter((s) => !s.accepted);
  const [justAccepted, setJustAccepted] = useState<{ key: string; name: string } | null>(null);
  const { rules } = paydayPlan(p);
  // Remember the payment, not its position: tabs re-sort when a payment lands.
  const [ownKey, setOwnKey] = useState<string | undefined>(undefined);
  const indexOf = (key?: string | null) => (key ? splits.findIndex((s) => s.key === key) : -1);
  const i = Math.max(0, [indexOf(selectedKey), indexOf(ownKey)].find((x) => x >= 0) ?? 0);
  const setI = (k: number) => {
    setOwnKey(splits[k]?.key);
    onSelectKey?.(null);
    setJustAccepted(null);
  };
  const w = splits[Math.min(i, splits.length - 1)];
  return (
    <div className="space-y-5">
      {(w || all.length > 0) && (
        <div id="payday-plan" className="scroll-mt-20">
          <Card title={<TitleTip term="windfall">Payday Plan</TitleTip>} action={w && <PaymentTabs splits={splits} i={Math.min(i, splits.length - 1)} setI={setI} />}>
            {justAccepted && (
              <p className="mb-3 rounded-lg bg-accent-soft px-3 py-1.5 text-sm">
                <strong>{justAccepted.name}</strong> accepted. It&apos;s in your Checklist.{" "}
                {onOpenChecklist && <button type="button" onClick={() => onOpenChecklist(justAccepted.key)} className="font-bold text-accent-strong hover:underline">Open</button>}
              </p>
            )}
            {w ? (
              <>
                <SplitBar w={w} />
                {!w.receipt && <div className="mt-2"><StatusLine item={paymentStatus(p, w.key)} /></div>}
                {update && <PaydayControls key={w.key} p={p} w={w} update={update} streamName={w.event.sourceName ?? w.event.label} onAccepted={(key) => setJustAccepted({ key, name: w.event.sourceName ?? w.event.label })} />}
                {w.shortfall && <p className="mt-2 rounded-lg bg-tight-soft px-3 py-1.5 text-xs font-bold text-tight">{w.note}</p>}
                <SplitFoot rules={rules} onEditRules={onEditRules} custom={isCustomSplit(p)} />
              </>
            ) : (
              <p className="text-sm text-muted">
                Every upcoming payment is split.{" "}
                {onOpenChecklist && <button type="button" onClick={() => onOpenChecklist()} className="font-bold text-accent-strong hover:underline">Open the Checklist</button>}
              </p>
            )}
          </Card>
        </div>
      )}
      <div className="grid items-stretch gap-5 md:grid-cols-2">
        {p.tax && f.tax ? <Card title={<TitleTip term="estimatedTax">Quarterly estimated tax</TitleTip>} className="h-full"><TaxBody p={p} f={f} onEdit={onEditTax} /></Card> : taxFallback}
        <Card title={<TitleTip term="payYourself">Safe to spend</TitleTip>} className="h-full"><SafeToSpendBody p={p} update={update} /></Card>
      </div>
    </div>
  );
}
