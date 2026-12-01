"use client";

import type { Forecast } from "@/lib/engine/forecast";
import { daysBetween, fmtDate, fmtDay, usd } from "@/lib/format";
import { paymentKey, receivedKeys } from "@/lib/engine/actuals";
import { cardsOwed } from "@/lib/engine/cards";
import type { IncomeStream, Profile } from "@/lib/types";
import { useState, type ReactNode } from "react";
import { HintTip, PencilIcon, PlusIcon, SmallButton, TitleTip } from "./edit/fields";
import { InfoTip } from "./InfoTip";
import { Card, Chip, Meter } from "./ui";

// ---------------------------------------------------------------------------
// "Why" panels for flagged windows

// ---------------------------------------------------------------------------
// Stat tiles

/** Cash today and runway, side by side in one compact panel next to the headline. */
export function HeroStats({ f, p }: { f: Forecast; p: Profile }) {
  // No bills or spending entered yet: runway is cash ÷ $0, so there's nothing to measure.
  const measured = f.runway.weeklyBurn > 0 && Number.isFinite(f.runway.weeks);
  const runwayWeeks = measured ? Math.floor(f.runway.weeks) : null;
  const onTarget = measured && f.runway.weeks >= f.runway.target;
  return (
    <div className="card grid grid-cols-2 divide-x divide-line bg-surface/90">
      <div className="p-4">
        <div className="text-xs font-bold text-accent-strong"><TitleTip term="cashToday">Cash today</TitleTip></div>
        {/* Net of what's owed on cards paid in full: that money is already spent. */}
        <div className="tabular mt-1 text-2xl font-extrabold">{usd(f.cashToday)}</div>
        <div className="mt-1 text-xs text-muted">
          <InfoTip tip={{ title: "Cash today", body: <CashBreakdown f={f} p={p} /> }}>Breakdown</InfoTip>
        </div>
      </div>
      <div className="p-4">
        <div className="text-xs font-bold text-accent-strong"><TitleTip term="runway">Cash Runway</TitleTip></div>
        <div className="mt-1 text-2xl font-extrabold">{runwayWeeks ?? "—"} <span className="text-base font-bold text-muted">of {f.runway.target} weeks</span></div>
        <div className="mt-2">
          <Meter value={measured ? f.runway.weeks : 0} max={f.runway.target} tone={onTarget ? "accent" : measured && f.runway.weeks >= f.runway.target * 0.6 ? "tight" : "warn"} label="Runway against target" />
        </div>
        <div className="mt-1 text-xs text-muted">{measured ? <InfoTip term="burn">At {usd(f.runway.weeklyBurn)}/week</InfoTip> : "Add bills to measure it"}</div>
      </div>
    </div>
  );
}

/** How the estimated tax was figured: untaxed income this period × the set-aside %. */
export function TaxBreakdown({ f }: { f: Forecast }) {
  const b = f.tax?.basis;
  if (!f.tax || !b) return null;
  const line = (label: string, cents: number) => (
    <span className="flex justify-between gap-4 py-1"><span>{label}</span><span className="tabular font-bold">{usd(cents)}</span></span>
  );
  return (
    <InfoTip
      tip={{
        title: "How it's figured",
        body: (
          <span className="block">
            <span className="block divide-y divide-line">
              {line(`Untaxed income received since ${fmtDate(b.periodStart)}`, b.receivedCents)}
              {line(`Still expected by ${fmtDate(b.periodEnd)}`, b.expectedCents)}
            </span>
            <span className="mt-1 flex justify-between gap-4 border-t-[3px] border-double border-muted/60 pt-1">
              <span>× {b.pct}% set aside</span>
              <span className="tabular font-bold">≈ {usd(f.tax.amount)}</span>
            </span>
            <span className="mt-2 block text-[11px]">The received amount can be edited in Edit profile.</span>
          </span>
        ),
      }}
    >
      How it&apos;s figured
    </InfoTip>
  );
}

/** Each account behind Cash today, what's owed on cards, and the total. */
function CashBreakdown({ f, p }: { f: Forecast; p: Profile }) {
  const taxId = p.tax?.reserveAccountId;
  const tax = p.accounts.find((a) => a.id === taxId);
  const rows: { label: string; cents: number; note?: string }[] = [
    ...p.accounts.filter((a) => a.tier === "operating").map((a) => ({ label: `${a.institution} ${a.name}`, cents: a.balanceCents })),
    ...p.accounts.filter((a) => a.tier === "reserve" && a.id !== taxId).map((a) => ({ label: `${a.institution} ${a.name}`, cents: a.balanceCents })),
    ...cardsOwed(p).filter((c) => c.owedCents > 0).map((c) => ({ label: `${c.account.institution} ${c.account.name}`, cents: -c.owedCents, note: "owed" })),
  ];
  return (
    <span className="block">
      <span className="block divide-y divide-line">
        {rows.map((r) => (
          <span key={r.label} className="flex justify-between gap-4 py-1">
            <span>{r.label}{r.note && <span className="text-muted"> ({r.note})</span>}</span>
            <span className="tabular font-bold">{usd(r.cents)}</span>
          </span>
        ))}
      </span>
      <span className="mt-1 flex justify-between gap-4 border-t-[3px] border-double border-muted/60 pt-1 font-bold">
        <span>Cash today</span>
        <span className="tabular">{usd(f.cashToday)}</span>
      </span>
      {/* Set aside for estimated tax: it goes to the IRS, so it isn't cash to spend. */}
      {tax && (
        <span className="mt-2 flex justify-between gap-4 text-muted">
          <span>{tax.institution} {tax.name} (not counted)</span>
          <span className="tabular">{usd(tax.balanceCents)}</span>
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Income streams

const CONF = { certain: { t: "Certain", tone: "accent", term: "certain" }, likely: { t: "Likely", tone: "muted", term: "likelyIncome" } } as const;

export function IncomeCard({ p, onEdit, limit = true }: { p: Profile; onEdit?: (id?: string) => void; limit?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  // Soonest next payment first; sources with nothing coming go last.
  const streams = [...p.incomeStreams].sort((a, b) => (upcomingPayments(p, a)[0]?.expectedDate ?? "9999").localeCompare(upcomingPayments(p, b)[0]?.expectedDate ?? "9999"));
  const shown = expanded || !limit ? streams : streams.slice(0, PREVIEW);
  return (
    <Card
      title="Income Sources"
      action={onEdit && <SmallButton onClick={() => onEdit()}><PlusIcon /> Add income</SmallButton>}
    >
      {p.incomeStreams.length === 0 && <p className="text-sm text-muted">No income added yet.</p>}
      <ul className="divide-y divide-line">
        {shown.map((s) => (
          <li key={s.id} className="py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold">{s.name}</span>
              <InfoTip term={CONF[s.confidence].term} underline={false}><Chip tone={CONF[s.confidence].tone}>{CONF[s.confidence].t}</Chip></InfoTip>
              {!s.taxWithheld && <InfoTip term="noTax" underline={false}><Chip tone="muted">No tax withheld</Chip></InfoTip>}
              <span className="ml-auto flex items-center gap-2">
                <NextPayment p={p} s={s} />
                {onEdit && <SmallButton onClick={() => onEdit(s.id)} label={`Edit ${s.name}`}><PencilIcon /></SmallButton>}
              </span>
            </div>
            {/* One line under the name; the note is in the editor and on hover. */}
            <div className="mt-0.5 text-sm text-muted" title={s.payDelayNote}>{s.summary}</div>
          </li>
        ))}
      </ul>
      {limit && <ExpandToggle total={p.incomeStreams.length} expanded={expanded} setExpanded={setExpanded} noun="source" />}
    </Card>
  );
}

/** The next payment still expected from this source (not landed, not past its latest date), and how many more. */
/** A source's payments still to come (not yet received), soonest first. */
function upcomingPayments(p: Profile, s: IncomeStream) {
  const received = receivedKeys(p);
  return s.payments
    .filter((x) => !received.has(paymentKey(s.id, x.expectedDate)) && (x.latestDate ?? x.expectedDate) >= p.today)
    .sort((a, b) => (a.expectedDate < b.expectedDate ? -1 : 1));
}

function NextPayment({ p, s }: { p: Profile; s: IncomeStream }) {
  const upcoming = upcomingPayments(p, s);
  if (upcoming.length === 0) return null;
  const [next, ...rest] = upcoming;
  return (
    <span className="tabular text-sm font-bold" title={upcoming.map((x) => `${fmtDate(x.expectedDate)}: ${usd(x.amountCents)}`).join(" · ")}>
      {fmtDate(next.expectedDate)} · {usd(next.amountCents)}
      {rest.length > 0 && <span className="font-normal text-muted"> +{rest.length} more</span>}
    </span>
  );
}

/** "Show 3 more" / "Show less" for lists that start with a short preview. */
function ExpandToggle({ total, expanded, setExpanded, noun, preview = 3 }: { total: number; expanded: boolean; setExpanded: (v: boolean) => void; noun: string; preview?: number }) {
  if (total <= preview) return null;
  const more = total - preview;
  return (
    <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} className="mt-2 rounded-lg px-2 py-1 text-sm font-bold text-accent-strong hover:bg-accent-soft">
      {expanded ? "Show less" : `Show ${more} more ${noun}${more === 1 ? "" : "s"}`}
    </button>
  );
}

const PREVIEW = 3;

// ---------------------------------------------------------------------------
// Bill schedule text (used by the Recurring bills list)

export function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function billSchedule(b: Profile["recurringBills"][number]) {
  if (b.cadence === "monthly") return `Monthly on the ${ordinal(b.dayOfMonth ?? 1)}`;
  if (b.cadence === "bimonthly") return `Every 2 months, next ${fmtDate(b.firstDate!)}`;
  return `${b.cadence === "weekly" ? "Weekly" : "Every other week"}, next ${fmtDate(b.firstDate!)}`;
}

// ---------------------------------------------------------------------------
// Accounts

const TIER = { operating: "Spending money", reserve: "Buffer", long_term: "Long-term, not counted", excluded: "Not counted" } as const;
const TIER_TERM = { operating: "spending", reserve: "buffer", long_term: "longTerm", excluded: "notCounted" } as const;

const ACCOUNT_GROUPS: { id: string; label: string; types: Profile["accounts"][number]["type"][]; note?: string }[] = [
  { id: "cash", label: "Checking & savings", types: ["checking", "savings"] },
  { id: "cards", label: "Credit cards", types: ["credit_card"], note: "Not counted as cash. Purchases count as everyday spending; what you owe is paid from checking on the due date." },
  { id: "loans", label: "Loans", types: ["loan"], note: "Not counted as cash. Monthly payments are in Recurring bills." },
  { id: "invest", label: "Investments & retirement", types: ["investment"], note: "Not counted as cash or runway." },
];

export function AccountsCard({ p, onEdit, onConnect, connectLabel = "Connect a bank", actions }: { p: Profile; onEdit?: (id: string) => void; onConnect?: () => void; connectLabel?: string; actions?: ReactNode }) {
  return (
    <Card
      title="Accounts"
      action={actions ?? (onConnect && <SmallButton onClick={onConnect}><PlusIcon /> {connectLabel}</SmallButton>)}
    >
      {p.accounts.length === 0 && <p className="text-sm text-muted">No accounts connected.</p>}
      <div className="space-y-5">
        {ACCOUNT_GROUPS.map((g) => {
          const accts = p.accounts.filter((a) => g.types.includes(a.type));
          if (accts.length === 0) return null;
          const total = accts.reduce((sum, a) => sum + a.balanceCents, 0);
          return (
            <section key={g.id}>
              <div className="flex items-baseline justify-between gap-2 border-b border-line pb-1">
                <h3 className="cat-head">{g.label}{g.note && <HintTip title={g.label} hint={g.note} />}</h3>
                <span className={`tabular text-xs font-bold ${total < 0 ? "text-ink" : "text-accent-strong/80"}`}>{usd(total)}</span>
              </div>
              <ul className="divide-y divide-line text-sm">
                {accts.map((a) => {
                  const ageDays = daysBetween(a.balanceAsOf.slice(0, 10), p.today);
                  return (
                    <li key={a.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <div className="font-bold">{a.institution} {a.name} <span className="font-normal text-muted">••{a.mask}</span></div>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                          {g.id === "cash" && (a.id === p.tax?.reserveAccountId ? <InfoTip term="taxEarmark">Tax savings · not counted</InfoTip> : <InfoTip term={TIER_TERM[a.tier]}>{TIER[a.tier]}</InfoTip>)}
                          {a.type === "credit_card" && <span>{a.paysInFull === false ? "Carrying a balance" : "Paid in full"}{a.paymentDueDay ? ` · due the ${ordinal(a.paymentDueDay)}` : ""}</span>}
                          {ageDays >= 3 ? <Chip tone="tight">Last synced {ageDays} days ago</Chip> : a.connectedAt ? <Chip tone="accent">Just connected</Chip> : null}
                          {a.syncedVia && <InfoTip term="plaidSandbox">via {a.syncedVia}</InfoTip>}
                        </div>
                      </div>
                      <span className="flex shrink-0 items-center gap-1">
                        <span className={`tabular font-bold ${g.id === "cash" ? "" : "text-muted"}`}>{usd(a.balanceCents)}</span>
                        {onEdit && <SmallButton onClick={() => onEdit(a.id)} label={`Edit ${a.institution} ${a.name}`}><PencilIcon /></SmallButton>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Profile-specific cards

export function TaxSetupCard({ onEdit }: { onEdit: () => void }) {
  return (
    <Card title="Quarterly estimated tax" subtitle="Not set up">
      <p className="text-sm">Freelance income usually has no tax withheld, so the IRS expects payments four times a year. The next one is due <strong>Jan 15</strong>.</p>
      <div className="mt-3"><SmallButton onClick={onEdit}><PlusIcon /> Set up tax tracking</SmallButton></div>
    </Card>
  );
}

export function TaxCard({ p, f, onEdit }: { p: Profile; f: Forecast; onEdit?: () => void }) {
  if (!p.tax || !f.tax) return null;
  const gap = f.tax.amount - f.tax.setAside;
  return (
    <Card title={<TitleTip term="estimatedTax">Quarterly estimated tax</TitleTip>} action={onEdit && <SmallButton onClick={onEdit}><PencilIcon /> Settings</SmallButton>}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs font-bold text-muted">Due {fmtDay(f.tax.dueDate)}</div>
          <div className="text-3xl font-extrabold">≈ {usd(f.tax.amount)}</div>
          <div className="text-xs text-muted"><TaxBreakdown f={f} /></div>
        </div>
        <div className="text-right text-sm">
          <div className="text-muted">Set aside so far</div>
          <div className="font-bold">{usd(f.tax.setAside)}</div>
        </div>
      </div>
      <div className="mt-3"><Meter value={f.tax.setAside} max={f.tax.amount} tone={gap > 0 ? "tight" : "accent"} label="Tax set aside against estimate" /></div>
      <p className="mt-2 text-sm">
        {gap > 0 ? <>About <strong>{usd(gap)} more</strong> to set aside before {fmtDate(f.tax.dueDate)}.</> : <>Fully covered by your tax savings.</>}
      </p>
      <p className="mt-2 rounded-lg bg-accent-soft px-3 py-2 text-xs text-accent-strong">
        <strong>What this is:</strong> no employer withholds tax from freelance income, so the IRS and New York expect you to pay as you go, four times a year. Skipping a payment can mean an underpayment penalty, and the full bill still arrives in April.
      </p>
    </Card>
  );
}

export function TermCard({ f }: { f: Forecast }) {
  const refund = f.events.find((e) => e.id.startsWith("s-refund"));
  return (
    <Card title="Your quarter at a glance" action={<span className="text-xs font-bold text-accent-strong"><InfoTip term="whyPinches">Why it pinches</InfoTip></span>}>
      <ol className="relative space-y-3 border-l-2 border-band pl-4 text-sm">
        <li><span className="font-bold">Autumn course-assistant pay ends</span> <span className="text-muted">· Dec 18</span></li>
        <li><span className="font-bold">Winter break</span> <span className="text-muted">· flights, gifts, and no paycheck</span></li>
        <li><span className="font-bold">Japan Trek deposit due</span> <span className="text-muted">· Jan 5</span></li>
        {refund && (
          <li>
            <span className="font-bold">Winter loan refund lands</span>{" "}
            <span className="text-muted">· likely {fmtDate(refund.date.base)}, could be {fmtDate(refund.date.low)}</span>
            <div className="text-accent-strong">{usd(refund.amount.base, { sign: true })} after tuition</div>
          </li>
        )}
      </ol>
      <p className="mt-3 text-xs text-muted">Loan refunds aren&apos;t income, so no tax set-aside is needed. Course-assistant pay already has tax withheld.</p>
    </Card>
  );
}

