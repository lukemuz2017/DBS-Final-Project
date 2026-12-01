"use client";

// The Payday Plan, after the suggestion: accept or adjust a split, the checklist of
// transfers it creates, "I got paid", the reminder when transfers are waiting, and the
// "Received vs projected" list. Money logic lives in src/lib/paydays.ts and
// src/lib/engine/actuals.ts; this file only shows it and calls them.

import { createContext, useContext, useState } from "react";
import { createPortal } from "react-dom";
import { checklist, decisionFor, incoming, operatingAccount, overdueSteps, paymentKey, surprises, type ChecklistStep, type IncomingItem } from "@/lib/engine/actuals";
import type { SplitLeg, WindfallSplit } from "@/lib/engine/plan";
import { centsToInput, parseDollars } from "@/lib/edit";
import { addDays, fmtDate, usd } from "@/lib/format";
import { acceptSplit, gotPaid, ignoreDeposit, linkDeposit, simulateDeposit, skipAll, skipStep, splitSurprise, tickAll, tickStep, unacceptSplit } from "@/lib/paydays";
import type { PaydayLegKind, Profile } from "@/lib/types";
import { MoneyInput } from "./edit/fields";
import { Card, Chip } from "./ui";

export type Update = (fn: (p: Profile) => Profile) => void;

export const accountName = (p: Profile, id?: string) => {
  const a = p.accounts.find((x) => x.id === id);
  return a ? `${a.institution} ${a.name}`.trim() : "checking";
};

export const LEG_LABEL: Record<PaydayLegKind, string> = {
  tax: "Tax set-aside",
  keep: "Keep in checking",
  buffer: "Buffer",
  retirement: "Retirement",
  goals: "Goals",
  spend: "Extra",
};

const round10 = (c: number) => Math.round(c / 1000) * 1000;

/** A starting point for re-accepting a different amount: tax at the usual %, the rest scaled, keep takes what's left. */
export function rescaled(p: Profile, from: SplitLeg[], fromBasis: number, to: number): SplitLeg[] {
  const pct = p.tax?.setAsidePct ?? 30;
  const scale = to / fromBasis;
  const legs = from.filter((l) => l.kind !== "keep").map((l) => ({ ...l, amountCents: l.kind === "tax" ? round10((to * pct) / 100) : Math.max(0, Math.floor((l.amountCents * scale) / 1000) * 1000) }));
  const keep = to - legs.reduce((s, l) => s + l.amountCents, 0);
  const keepLeg = from.find((l) => l.kind === "keep") ?? { kind: "keep" as const, label: LEG_LABEL.keep, amountCents: 0, toAccountId: operatingAccount(p)?.id };
  return [...legs, { ...keepLeg, amountCents: Math.max(0, keep) }];
}

// ---------------------------------------------------------------------------
// Accept / adjust

export function PaydayControls({ p, w, update, streamName, onAccepted }: { p: Profile; w: WindfallSplit; update: Update; streamName: string; onAccepted?: (key: string) => void }) {
  const decision = w.key ? decisionFor(p, w.key) : undefined;
  const list = decision ? checklist(p, decision) : undefined;
  const [adjusting, setAdjusting] = useState<null | { basis: number; legs: SplitLeg[] }>(null);

  if (!w.key) return null;
  if (adjusting) {
    return (
      <SplitEditor
        p={p}
        basis={adjusting.basis}
        legs={adjusting.legs}
        onCancel={() => setAdjusting(null)}
        onAccept={(legs) => {
          update((q) => acceptSplit(q, w, { legs, basisCents: adjusting.basis, adjusted: true }));
          setAdjusting(null);
          if (!decision) onAccepted?.(w.key!);
        }}
      />
    );
  }

  const startAdjust = (basis = w.amountCents) => {
    // The split on screen was made for this amount (the accepted one, if any). A different
    // amount (re-accepting what actually landed) starts from a rescaled version.
    const madeFor = decision?.basisCents ?? w.amountCents;
    const legs = basis === madeFor ? w.legs : rescaled(p, w.legs, madeFor, basis);
    // Make sure there's a "keep" row to absorb changes.
    const withKeep = legs.some((l) => l.kind === "keep") ? legs : [...legs, { kind: "keep" as const, label: LEG_LABEL.keep, amountCents: 0, toAccountId: operatingAccount(p)?.id }];
    setAdjusting({ basis, legs: withKeep });
  };

  return (
    <div className="mt-4 space-y-3 border-t border-line pt-3">
      {!decision ? (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => { update((q) => acceptSplit(q, w)); onAccepted?.(w.key!); }} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-bold text-white hover:bg-accent-strong">
            Accept split
          </button>
          <button type="button" onClick={() => startAdjust()} className="rounded-lg px-3 py-1.5 text-sm font-bold text-accent-strong ring-1 ring-accent/40 hover:bg-accent-soft">
            Adjust amounts
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Chip tone="accent">{decision.adjusted ? "Adjusted and accepted" : "Accepted"}</Chip>
          <button type="button" onClick={() => startAdjust(list?.receipt?.amountCents ?? decision.basisCents)} className="text-xs font-bold text-accent-strong hover:underline">Edit amounts</button>
          {/* Un-accepting only before the money lands: after that, skip moves instead. */}
          {!decision.receipt && !list?.receipt && Object.keys(decision.done).length === 0 && (
            <button type="button" onClick={() => update((q) => unacceptSplit(q, w.key!))} className="text-xs font-bold text-muted hover:text-ink">Undo</button>
          )}
        </div>
      )}

      {decision && list && (
        <Checklist p={p} steps={list.steps} landsIn={list.landsIn} basisCents={decision.basisCents} received={list.receipt ? { date: list.receipt.date, amountCents: list.receipt.amountCents } : undefined} paused={list.paused} onReaccept={() => startAdjust(list.paused!.receivedCents)} onTick={(kind, on) => update((q) => tickStep(q, w.key!, kind, on))} onSkip={(kind, on) => update((q) => skipStep(q, w.key!, kind, on))} onTickAll={() => update((q) => tickAll(q, w.key!))} />
      )}

      {!list?.receipt && !w.receipt && <GotPaid p={p} w={w} update={update} streamName={streamName} />}
    </div>
  );
}

export function SplitEditor({ p, basis, legs, onAccept, onCancel }: { p: Profile; basis: number; legs: SplitLeg[]; onAccept: (legs: SplitLeg[]) => void; onCancel: () => void }) {
  // The Extra and "keep" both stay in checking: what isn't moved lands there.
  const editable = legs.filter((l) => l.kind !== "keep" && l.kind !== "spend");
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(editable.map((l) => [l.kind, centsToInput(l.amountCents)])));
  const parsed = editable.map((l) => ({ ...l, amountCents: parseDollars(values[l.kind] ?? "0") }));
  const valid = parsed.every((l) => l.amountCents !== null && l.amountCents >= 0);
  const others = parsed.reduce((s, l) => s + (l.amountCents ?? 0), 0);
  const keep = basis - others;
  const taxNow = parsed.find((l) => l.kind === "tax")?.amountCents ?? 0;
  const taxUsual = p.tax ? round10((basis * p.tax.setAsidePct) / 100) : 0;
  const error = !valid ? "Amounts should be dollar amounts." : keep < 0 ? `That's ${usd(-keep)} more than the ${usd(basis)} payment.` : "";
  const keepLeg = legs.find((l) => l.kind === "keep")!;

  return (
    <div className="mt-4 space-y-3 border-t border-line pt-3">
      <div className="text-sm font-bold">Split {usd(basis)}</div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(130px,1fr))]">
        {editable.map((l) => (
          <label key={l.kind} className="block rounded-xl bg-[#faf6ef] px-3 py-2 ring-1 ring-line">
            <span className="block text-[11px] font-bold text-muted">{LEG_LABEL[l.kind]}</span>
            <MoneyInput id={`leg-${l.kind}`} value={values[l.kind] ?? ""} onChange={(v) => setValues((s) => ({ ...s, [l.kind]: v }))} />
            {l.toAccountId && <span className="mt-1 block truncate text-[11px] text-muted">→ {accountName(p, l.toAccountId)}</span>}
          </label>
        ))}
        <div className="rounded-xl bg-surface px-3 py-2 ring-1 ring-line">
          <span className="block text-[11px] font-bold text-muted">{LEG_LABEL.keep}</span>
          <span className={`tabular block py-2 text-lg font-extrabold ${keep < 0 ? "text-warn" : ""}`}>{usd(keep)}</span>
          <span className="block truncate text-[11px] text-muted">what&apos;s left</span>
        </div>
      </div>
      {p.tax && taxNow < taxUsual && <p className="text-xs font-bold text-tight">Below your usual {p.tax.setAsidePct}% tax set-aside ({usd(taxUsual)}).</p>}
      {error && <p className="text-sm font-bold text-warn" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={Boolean(error)}
          onClick={() => onAccept([...parsed.map((l) => ({ ...l, amountCents: l.amountCents ?? 0 })), { ...keepLeg, amountCents: keep }])}
          className="rounded-lg bg-accent px-3 py-1.5 text-sm font-bold text-white hover:bg-accent-strong disabled:opacity-40"
        >
          Accept
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-sm font-bold text-muted hover:text-ink">Cancel</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The checklist

export function Checklist({ p, steps, landsIn, basisCents, received, paused, onReaccept, onTick, onSkip, onTickAll }: {
  p: Profile;
  steps: ChecklistStep[];
  landsIn: string;
  /** The payment the accepted split was made for. */
  basisCents?: number;
  received?: { date: string; amountCents: number };
  paused?: { receivedCents: number; basisCents: number };
  onReaccept: () => void;
  onTick: (kind: PaydayLegKind, on: boolean) => void;
  /** Skip a move (or undo the skip). Shown only once the money has landed. */
  onSkip?: (kind: PaydayLegKind, on: boolean) => void;
  /** "I made all these moves". */
  onTickAll?: () => void;
}) {
  const transfers = useContext(ApproveTransfers);
  if (paused) {
    return (
      <div className="rounded-xl bg-tight-soft px-3 py-2 text-sm">
        {usd(paused.receivedCents)} landed instead of {usd(paused.basisCents)}.{" "}
        <button type="button" onClick={onReaccept} className="font-bold text-accent-strong underline">Re-accept the split for {usd(paused.receivedCents)}</button>
      </div>
    );
  }
  if (transfers) return <TransferList p={p} steps={steps} landsIn={landsIn} basisCents={basisCents} received={received} onTick={onTick} onSkip={onSkip} onTickAll={onTickAll} />;
  return (
    <div>
      {/* Once it has landed, the entry's header says where and how much. */}
      {!received && <div className="text-xs font-bold text-muted">When it lands in {accountName(p, landsIn)}:</div>}
      {steps.length === 0 ? (
        <p className="mt-1 text-sm">Nothing to move: it all stays in {accountName(p, landsIn)}.</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {steps.map((s) => {
            const skipped = s.status === "skipped";
            const checked = s.status !== "todo" && !skipped;
            return (
              <li key={s.kind} className="flex flex-wrap items-center gap-x-2">
                <label className={`flex items-center gap-2 text-sm ${received && !skipped ? "cursor-pointer" : "cursor-default"} ${received ? "" : "opacity-70"}`}>
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--accent)]"
                    checked={checked}
                    disabled={!received || s.status === "seen" || skipped}
                    onChange={(e) => onTick(s.kind, e.target.checked)}
                  />
                  <span className={checked || skipped ? "text-muted line-through" : ""}>
                    Move <strong className="tabular">{usd(s.amountCents)}</strong> → {accountName(p, s.toAccountId)}
                  </span>
                  {s.status === "seen" && <Chip tone="accent">Seen in bank</Chip>}
                  {s.status === "waiting" && <Chip>Waiting for bank</Chip>}
                </label>
                {received && onSkip && s.status === "todo" && (
                  <button type="button" onClick={() => onSkip(s.kind, true)} className="text-xs font-bold text-muted hover:text-ink">Skip</button>
                )}
                {skipped && onSkip && (
                  <span className="text-xs text-muted">
                    Skipped · <button type="button" onClick={() => onSkip(s.kind, false)} className="font-bold text-accent-strong hover:underline">Undo</button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {received && onTickAll && steps.filter((s) => s.status === "todo").length > 1 && (
        <button type="button" onClick={onTickAll} className="mt-2 rounded-lg bg-accent px-3 py-1.5 text-sm font-bold text-white hover:bg-accent-strong">
          I made all these moves
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The demo's transfers: accepted splits become transfers the user approves

/**
 * True in the demo and the sample preview: an accepted split's moves show as transfers to
 * approve (Approve = the move is made, Decline = skip it) instead of a tick list. The money
 * logic is the checklist's (tickStep / skipStep); only the presentation differs. Signed-in
 * users keep the checklist: Runway doesn't initiate real transfers.
 */
export const ApproveTransfers = createContext(false);

/** `days` business days after `date` (weekends skipped). */
function addBusinessDays(date: string, days: number): string {
  let d = date;
  for (let n = 0; n < days; ) {
    d = addDays(d, 1);
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6) n++;
  }
  return d;
}

/** An account with the last four digits of its number: "Chase Total Checking ••2290". */
function accountWithMask(p: Profile, id?: string) {
  const mask = p.accounts.find((a) => a.id === id)?.mask;
  return mask ? `${accountName(p, id)} ••${mask}` : accountName(p, id);
}

function TransferList({ p, steps, landsIn, basisCents, received, onTick, onSkip, onTickAll }: {
  p: Profile;
  steps: ChecklistStep[];
  landsIn: string;
  /** The payment the split was made for (what landed, once it has). */
  basisCents?: number;
  received?: { date: string; amountCents: number };
  onTick: (kind: PaydayLegKind, on: boolean) => void;
  onSkip?: (kind: PaydayLegKind, on: boolean) => void;
  onTickAll?: () => void;
}) {
  const [approving, setApproving] = useState<ChecklistStep[] | null>(null);
  const todo = steps.filter((s) => s.status === "todo");
  // What stays in checking: the payment less every transfer not declined.
  const payment = received?.amountCents ?? basisCents;
  const stays = payment === undefined ? undefined : payment - steps.filter((s) => s.status !== "skipped").reduce((s, x) => s + x.amountCents, 0);
  return (
    <div>
      <div className="text-xs font-bold text-muted">{received ? "Transfers" : `Transfers, ready to approve when it lands in ${accountWithMask(p, landsIn)}`}</div>
      <ul className="mt-1.5 space-y-2">
        {steps.map((s) => {
          const approved = s.status === "done" || s.status === "waiting";
          return (
            <li key={s.kind} className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-3 py-2.5 ring-1 ${s.status === "skipped" ? "bg-[#faf6ef] ring-line" : "bg-surface ring-line"} ${received ? "" : "opacity-70"}`}>
              <div className="min-w-0 flex-1">
                <div className={`text-sm ${s.status === "skipped" ? "text-muted line-through" : ""}`}>
                  <strong className="tabular">{usd(s.amountCents)}</strong> <span className="text-muted">· {LEG_LABEL[s.kind]}</span>
                </div>
                <div className="truncate text-xs text-muted">{accountWithMask(p, s.fromAccountId)} → {accountWithMask(p, s.toAccountId)}</div>
              </div>
              {received && s.status === "todo" && (
                <span className="flex items-center gap-2">
                  <button type="button" onClick={() => setApproving([s])} className="rounded-lg bg-accent px-3 py-1 text-xs font-bold text-white hover:bg-accent-strong">Approve</button>
                  {onSkip && <button type="button" onClick={() => onSkip(s.kind, true)} className="rounded-lg px-2 py-1 text-xs font-bold text-muted hover:text-ink">Decline</button>}
                </span>
              )}
              {approved && (
                <span className="flex items-center gap-2 text-xs">
                  <Chip tone="accent">Processing</Chip>
                  <span className="text-muted">arrives {fmtDate(addBusinessDays(p.today, 2))}</span>
                  <button type="button" onClick={() => onTick(s.kind, false)} className="font-bold text-muted hover:text-ink">Cancel</button>
                </span>
              )}
              {s.status === "seen" && <Chip tone="accent">Completed</Chip>}
              {s.status === "skipped" && onSkip && (
                <span className="text-xs text-muted">
                  Declined · <button type="button" onClick={() => onSkip(s.kind, false)} className="font-bold text-accent-strong hover:underline">Undo</button>
                </span>
              )}
            </li>
          );
        })}
        {stays !== undefined && stays > 0 && (
          <li className="flex items-center gap-3 rounded-xl border border-dashed border-line px-3 py-2.5 text-muted">
            <div className="min-w-0 flex-1">
              <div className="text-sm"><strong className="tabular">{usd(stays)}</strong> · Stays in checking</div>
              <div className="truncate text-xs">{accountWithMask(p, landsIn)}</div>
            </div>
            <span className="text-xs">No transfer</span>
          </li>
        )}
      </ul>
      {received && onTickAll && todo.length > 1 && (
        <button type="button" onClick={() => setApproving(todo)} className="mt-2.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-bold text-white hover:bg-accent-strong">
          Approve all ({usd(todo.reduce((s, x) => s + x.amountCents, 0))})
        </button>
      )}
      {approving && (
        <ApproveDialog
          p={p}
          steps={approving}
          onCancel={() => setApproving(null)}
          onConfirm={() => {
            if (approving.length > 1 && onTickAll) onTickAll();
            else for (const s of approving) onTick(s.kind, true);
            setApproving(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * Confirm transfers with your initials and password. Demo only: nothing typed is checked,
 * kept or sent anywhere (both fields clear when the dialog closes), and the browser is
 * told not to save the password.
 */
export function ApproveDialog({ p, steps, onConfirm, onCancel }: { p: Profile; steps: ChecklistStep[]; onConfirm: () => void; onCancel: () => void }) {
  const [initials, setInitials] = useState("");
  const [password, setPassword] = useState("");
  const total = steps.reduce((s, x) => s + x.amountCents, 0);
  const ready = initials.trim().length >= 2 && password.length > 0;
  const field = "mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20";
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="approve-title"
      className="fixed inset-0 z-50 grid place-items-center px-4"
      style={{ background: "rgba(30, 36, 32, 0.3)" }}
      onKeyDown={(e) => e.key === "Escape" && onCancel()}
    >
      <form
        className="card w-full max-w-md p-5"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onConfirm();
        }}
      >
        <h3 id="approve-title" className="font-display text-lg font-bold">Approve {steps.length === 1 ? "transfer" : `${steps.length} transfers`}</h3>
        <ul className="mt-3 divide-y divide-line rounded-xl ring-1 ring-line">
          {steps.map((s) => (
            <li key={s.kind} className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block">{LEG_LABEL[s.kind]}</span>
                <span className="block truncate text-xs text-muted">{accountWithMask(p, s.fromAccountId)} → {accountWithMask(p, s.toAccountId)}</span>
              </span>
              <strong className="tabular shrink-0">{usd(s.amountCents)}</strong>
            </li>
          ))}
        </ul>
        <div className="mt-4 grid gap-3 sm:grid-cols-[110px_1fr]">
          <label className="block text-xs font-bold text-muted">
            Initials
            <input autoFocus className={`${field} uppercase`} value={initials} maxLength={4} onChange={(e) => setInitials(e.target.value.replace(/[^a-zA-Z]/g, ""))} placeholder="JE" />
          </label>
          <label className="block text-xs font-bold text-muted">
            Password
            <input type="password" autoComplete="new-password" className={field} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Any password works in the demo" />
          </label>
        </div>
        <div className="mt-4 flex items-center justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-sm font-bold text-muted hover:text-ink">Cancel</button>
          <button type="submit" disabled={!ready} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-bold text-white hover:bg-accent-strong disabled:opacity-40">
            Approve {usd(total)}
          </button>
        </div>
      </form>
    </div>,
    // At the page level: cards blur their backdrop, which would trap a fixed dialog inside.
    document.body,
  );
}

// ---------------------------------------------------------------------------
// I got paid (typed-in checking and the demo; a connected bank reports it itself)

export function GotPaid({ p, w, update, streamName }: { p: Profile; w: WindfallSplit; update: Update; streamName: string }) {
  const op = operatingAccount(p);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(centsToInput(w.amountCents));
  const [error, setError] = useState("");
  if (!op || op.connectionId || !w.key) return null;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs font-bold text-accent-strong hover:underline">
        I got paid
      </button>
    );
  }
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="block w-36 text-xs font-bold text-muted">
        Amount that landed
        <MoneyInput id={`paid-${w.key}`} value={amount} onChange={setAmount} />
      </label>
      <button
        type="button"
        onClick={() => {
          const cents = parseDollars(amount);
          if (cents === null || cents <= 0) return setError("Enter the amount that landed.");
          update((q) => gotPaid(q, w, cents, q.today, streamName));
          setOpen(false);
        }}
        className="rounded-lg bg-accent px-3 py-1.5 text-sm font-bold text-white hover:bg-accent-strong"
      >
        Landed today in {accountName(p, op.id)}
      </button>
      <button type="button" onClick={() => setOpen(false)} className="px-2 py-1.5 text-sm font-bold text-muted hover:text-ink">Cancel</button>
      {error && <p className="w-full text-sm font-bold text-warn" role="alert">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Status on each payment tab

export function paymentStatus(p: Profile, key?: string): IncomingItem | undefined {
  return key ? incoming(p).items.find((i) => i.key === key) : undefined;
}

export function StatusLine({ item }: { item?: IncomingItem }) {
  if (!item) return null;
  if (item.status === "received") {
    const diff = item.diffCents ?? 0;
    const late = item.daysLate ?? 0;
    const bits = [`Received ${usd(item.receipt!.amountCents)}`, diff < 0 ? `${usd(-diff)} short` : diff > 0 ? `${usd(diff)} over` : "", late > 0 ? `${late} day${late === 1 ? "" : "s"} late` : late < 0 ? `${-late} day${late === -1 ? "" : "s"} early` : "on time"].filter(Boolean);
    return <Chip tone={diff < 0 ? "tight" : "accent"}>{bits.join(" · ")}</Chip>;
  }
  if (item.status === "overdue") return <Chip tone="warn">Overdue since {fmtDate(item.latestDate)}</Chip>;
  return null;
}

// ---------------------------------------------------------------------------
// Reminder: money landed, transfers waiting

export function PaydayReminder({ p, onReview, update }: { p: Profile; onReview: (key: string) => void; update?: Update }) {
  const transfers = useContext(ApproveTransfers);
  const [approving, setApproving] = useState(false);
  const due = overdueSteps(p);
  if (due.length === 0) return null;
  const worst = due.reduce((a, b) => (b.days > a.days ? b : a));
  const amber = worst.level !== "new";
  // Accepted by the user (not just the implicit tax set-aside): it can be marked or skipped here.
  // A paused one (a different amount landed) needs re-accepting first: Review only.
  const mine = decisionFor(p, worst.key);
  const own = Boolean(mine && !checklist(p, mine).paused);
  const btn = "rounded-lg bg-surface px-3 py-1 text-xs font-bold ring-1 ring-line hover:bg-accent-soft";
  if (transfers) {
    return (
      <div role="status" className={`flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-sm ring-1 ${amber ? "bg-tight-soft ring-sun" : "bg-accent-soft ring-accent/25"}`}>
        <span>
          <strong>{worst.label}</strong> paid {usd(worst.receipt.amountCents)} on {fmtDate(worst.receipt.date)} · {worst.todo} transfer{worst.todo === 1 ? "" : "s"} to approve
          {due.length > 1 && <span className="text-muted"> (and {due.length - 1} more payment{due.length > 2 ? "s" : ""})</span>}
        </span>
        <span className="flex flex-wrap gap-2">
          {own && update && (
            <>
              <button type="button" onClick={() => setApproving(true)} className={`${btn} text-accent-strong`}>Approve all</button>
              <button type="button" onClick={() => update((q) => skipAll(q, worst.key))} className={`${btn} text-muted hover:text-ink`}>Decline</button>
            </>
          )}
          <button type="button" onClick={() => onReview(worst.key)} className={`${btn} text-accent-strong`}>Review</button>
        </span>
        {approving && mine && update && (
          <ApproveDialog
            p={p}
            steps={checklist(p, mine).steps.filter((s) => s.status === "todo")}
            onCancel={() => setApproving(false)}
            onConfirm={() => {
              update((q) => tickAll(q, worst.key));
              setApproving(false);
            }}
          />
        )}
      </div>
    );
  }
  return (
    <div role="status" className={`flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-sm ring-1 ${amber ? "bg-tight-soft ring-sun" : "bg-accent-soft ring-accent/25"}`}>
      <span>
        <strong>{worst.label}</strong> paid {usd(worst.receipt.amountCents)} on {fmtDate(worst.receipt.date)} · {worst.todo} move{worst.todo === 1 ? "" : "s"} {amber ? "still " : ""}to make
        {due.length > 1 && <span className="text-muted"> (and {due.length - 1} more payment{due.length > 2 ? "s" : ""})</span>}
        {worst.level === "stale" && own && <span className="text-muted">. Did you make them?</span>}
      </span>
      <span className="flex flex-wrap gap-2">
        {worst.level === "stale" && own && update && (
          <>
            <button type="button" onClick={() => update((q) => tickAll(q, worst.key))} className={`${btn} text-accent-strong`}>I made them all</button>
            <button type="button" onClick={() => update((q) => skipAll(q, worst.key))} className={`${btn} text-muted hover:text-ink`}>Skip them</button>
          </>
        )}
        <button type="button" onClick={() => onReview(worst.key)} className={`${btn} text-accent-strong`}>Review</button>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Account Details → Income sources: received vs projected

export function IncomingCard({ p }: { p: Profile }) {
  const { items, unprojected } = incoming(p);
  const soon = items.filter((i) => i.status !== "waiting" || i.expectedDate <= addDays(p.today, 14)).sort((a, b) => (a.expectedDate < b.expectedDate ? 1 : -1));
  if (soon.length === 0 && unprojected.length === 0) return null;
  return (
    <Card title="Received vs projected">
      {soon.length > 0 && (
        <ul className="divide-y divide-line text-sm">
          {soon.map((i) => (
            <li key={i.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <span className="font-bold">{i.label}</span>
                <span className="block text-xs text-muted">Projected {usd(i.amountCents)} · {fmtDate(i.expectedDate)}</span>
              </span>
              {i.status === "waiting" ? <Chip>Waiting</Chip> : <StatusLine item={i} />}
            </li>
          ))}
        </ul>
      )}
      {unprojected.length > 0 && (
        <>
          <h3 className="mt-4 text-xs font-extrabold uppercase tracking-wider text-muted">Money in you didn&apos;t project</h3>
          <ul className="mt-1 divide-y divide-line text-sm">
            {unprojected.map((t) => (
              <li key={t.id} className="flex justify-between gap-2 py-2">
                <span>{t.merchant} <span className="text-xs text-muted">· {fmtDate(t.postedDate)}</span></span>
                <span className="tabular font-bold text-accent-strong">{usd(t.amountCents, { sign: true })}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}


// ---------------------------------------------------------------------------
// Money nobody planned for

/**
 * A big deposit nothing projected: ask what it was. Split it (it's income: tax first),
 * it was one of the expected payments, or not income at all. One at a time.
 */
export function SurpriseAlert({ p, update, onSplit }: { p: Profile; update: Update; onSplit: (key: string) => void }) {
  const list = surprises(p);
  if (list.length === 0) return null;
  const t = list[0];
  // Payments still expected, to say "it was this one".
  const open = incoming(p).items.filter((i) => i.status !== "received");
  const paysOwnTax = Boolean(p.tax);
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-tight-soft px-4 py-2.5 text-sm ring-1 ring-sun">
      <span>
        Money you didn&apos;t plan for: <strong className="tabular">{usd(t.amountCents)}</strong> from <strong>{t.merchant}</strong> · {fmtDate(t.postedDate)}
        {list.length > 1 && <span className="text-muted"> (+{list.length - 1} more)</span>}
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            update((q) => splitSurprise(q, t));
            onSplit(paymentKey(`oneoff-${t.id}`, t.postedDate));
          }}
          className="rounded-lg bg-accent px-3 py-1 text-xs font-bold text-white hover:bg-accent-strong"
        >
          {paysOwnTax ? "Split it" : "It's income"}
        </button>
        {open.length > 0 && (
          <select
            aria-label="It was an expected payment"
            value=""
            onChange={(e) => e.target.value && update((q) => linkDeposit(q, t.id, e.target.value))}
            className="max-w-56 rounded-lg bg-surface px-2 py-1 text-xs font-bold text-accent-strong ring-1 ring-line"
          >
            <option value="">It was…</option>
            {open.map((i) => (
              <option key={i.key} value={i.key}>{i.label} ({usd(i.amountCents)}, {fmtDate(i.expectedDate)})</option>
            ))}
          </select>
        )}
        <button type="button" onClick={() => update((q) => ignoreDeposit(q, t.id))} className="rounded-lg px-2 py-1 text-xs font-bold text-muted hover:text-ink">
          Not income
        </button>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Demo only: make money arrive, the way a bank feed would

const SURPRISE_BY_PERSONA: Record<string, { from: string; amountCents: number }> = {
  freelance: { from: "Venmo: Delgado family (engagement shoot)", amountCents: 240_000 },
  gig: { from: "Venmo: J. Whitfield (rush edit)", amountCents: 65_000 },
  steady: { from: "Zelle: weekend DJ gig", amountCents: 120_000 },
};

export function TryItBar({ p, update, onLanded }: { p: Profile; update: Update; onLanded: (key: string) => void }) {
  // The next client payment still expected (not a paycheck: those don't come weeks early).
  const next = incoming(p)
    .items.filter((i) => i.status === "waiting" && !i.regular)
    .sort((a, b) => (a.expectedDate < b.expectedDate ? -1 : 1))[0];
  const surprise = SURPRISE_BY_PERSONA[p.slug];
  // No Payday Plan to open (steady earners): say where the money went, right here.
  const hasPlan = p.profileType === "freelance";
  const [landed, setLanded] = useState<string | null>(null);
  if (!next && !surprise && !landed) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-line px-4 py-2 text-sm">
      <span className="text-xs font-extrabold uppercase tracking-wider text-muted">Try it</span>
      {next && (
        <button
          type="button"
          onClick={() => {
            update((q) => simulateDeposit(q, next.streamName, next.amountCents));
            if (hasPlan) onLanded(next.key);
            else setLanded(`${usd(next.amountCents)} from ${next.streamName} is in ${accountLabel(p)}`);
          }}
          className="rounded-lg bg-surface px-3 py-1 text-xs font-bold text-accent-strong ring-1 ring-line hover:bg-accent-soft"
        >
          {next.streamName} pays {usd(next.amountCents)}
        </button>
      )}
      {surprise && (
        <button
          type="button"
          onClick={() => update((q) => simulateDeposit(q, surprise.from, surprise.amountCents))}
          className="rounded-lg bg-surface px-3 py-1 text-xs font-bold text-accent-strong ring-1 ring-line hover:bg-accent-soft"
        >
          Money you didn&apos;t plan for
        </button>
      )}
      {landed && <span className="text-xs font-bold text-accent-strong">✓ {landed}</span>}
    </div>
  );
}

function accountLabel(p: Profile) {
  const a = operatingAccount(p);
  return a ? `${a.institution} ${a.name}` : "checking";
}
