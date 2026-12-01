"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Segmented, TitleTip } from "@/components/edit/fields";
import { InfoTip } from "@/components/InfoTip";
import { historicalCashFlow, monthlyCashFlow } from "@/lib/engine/spending";
import { usd } from "@/lib/format";
import type { Profile } from "@/lib/types";
import { Card } from "./ui";

// Below the Cash Forecast: an average month over the next 12 weeks (expected case).
// Income in, spending out, and the surplus or deficit. Each tile's "Breakdown" hover
// lists what it's made of, ending in a double-ruled total (same as Cash today).

function Breakdown({ rows, total, totalLabel, sum = true, link }: { rows: { label: string; cents: number }[]; total: number; totalLabel: string; sum?: boolean; link?: { href: string; label: string } }) {
  return (
    <span className="block">
      <span className="block divide-y divide-line">
        {rows.map((r) => (
          <span key={r.label} className="flex justify-between gap-4 py-1">
            <span>{r.label}</span>
            <span className="tabular font-bold">{usd(r.cents)}</span>
          </span>
        ))}
      </span>
      {/* A double rule means "these add up"; an average gets a plain rule. */}
      <span className={`mt-1 flex justify-between gap-4 pt-1 font-bold ${sum ? "border-t-[3px] border-double border-muted/60" : "border-t border-muted/60"}`}>
        <span>{totalLabel}</span>
        <span className="tabular">{usd(total)}/mo</span>
      </span>
      {link && <Link href={link.href} className="mt-2 block font-bold text-accent-strong underline decoration-dotted underline-offset-2 hover:decoration-solid">{link.label} →</Link>}
    </span>
  );
}

function Tile({ label, cents, sign, tone = "plain", breakdown }: { label: string; cents: number; sign?: boolean; tone?: "plain" | "good" | "bad"; breakdown?: ReactNode }) {
  const bg = tone === "good" ? "bg-accent-soft ring-accent/40" : tone === "bad" ? "bg-tight-soft ring-line" : "bg-[#faf6ef] ring-line";
  const text = tone === "good" ? "text-accent-strong" : tone === "bad" ? "text-warn" : "";
  return (
    <div className={`rounded-xl px-3 py-2.5 ring-1 ${bg}`}>
      <dt className="text-xs font-bold text-accent-strong">{label}</dt>
      <dd className={`tabular mt-0.5 text-xl font-extrabold ${text}`}>{usd(cents, { sign })}<span className="text-sm font-bold text-muted">/mo</span></dd>
      {breakdown && <dd className="mt-0.5 text-xs text-muted"><InfoTip tip={{ title: label, body: breakdown }}>Breakdown</InfoTip></dd>}
    </div>
  );
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type View = "projected" | "historical";

const monthLabel = (x: { month: string; partial: boolean }) => `${MONTH_NAMES[Number(x.month.slice(5)) - 1]} ${x.month.slice(0, 4)}${x.partial ? " (part)" : ""}`;

/** `setupHref`: Account Details; the breakdowns link to its Recent activity / Upcoming pages. */
export function SpendingCard({ p, setupHref }: { p: Profile; setupHref?: string }) {
  const [view, setView] = useState<View>("projected");
  const history = historicalCashFlow(p);
  const shown: View = history ? view : "projected";

  let income: number, spending: number, surplusCents: number;
  let incomeRows: { label: string; cents: number }[], spendingRows: { label: string; cents: number }[];
  if (shown === "historical" && history) {
    // What actually happened, from bank transactions: an average month.
    income = history.incomeCents;
    spending = history.spendingCents;
    surplusCents = history.surplusCents;
    incomeRows = [
      ...history.incomeByMonth.map((x) => ({ label: monthLabel(x), cents: x.cents })),
      ...(history.taxPaidCents > 0 ? [{ label: "Estimated tax paid (per month)", cents: -history.taxPaidCents }] : []),
    ];
    spendingRows = history.spendingByMonth.map((x) => ({ label: monthLabel(x), cents: x.cents }));
  } else {
    // The next 12 weeks, expected case.
    const c = monthlyCashFlow(p);
    const m = c.spending;
    income = c.incomeCents;
    spending = m.totalCents - c.oneOffCents; // one-offs are negative when money goes out
    surplusCents = c.surplusCents;
    incomeRows = [
      ...c.incomeBySource.map((s) => ({ label: s.name, cents: s.monthlyCents })),
      ...(c.taxSetAsideCents > 0 ? [{ label: "Tax set-aside", cents: -c.taxSetAsideCents }] : []),
    ];
    spendingRows = [
      { label: "Bills", cents: m.billsCents },
      ...(m.debtCents > 0 ? [{ label: "Debt payments", cents: m.debtCents }] : []),
      { label: "Other expenses (est.)", cents: m.otherCents },
      ...(c.oneOffCents !== 0 ? [{ label: "One-off plans", cents: -c.oneOffCents }] : []),
    ];
  }
  const surplus = surplusCents >= 0;
  // Historical rows are whole months (not averaged), so the bottom line is their average.
  const historical = shown === "historical";
  const average = historical ? `Average (${history!.months} months)` : undefined;
  // Each breakdown links to Recent activity (or Upcoming) showing just that side.
  const link = (side: "income" | "spending") =>
    setupHref ? { href: `${setupHref}#${historical ? "activity" : "upcoming"}-${side}`, label: "See details" } : undefined;

  return (
    <Card
      title={<TitleTip term="monthlyCashFlow">Monthly cash flow</TitleTip>}
      action={history ? <Segmented label="Monthly cash flow view" value={shown} onChange={setView} options={[{ value: "projected", label: "Projected" }, { value: "historical", label: "Historical" }]} /> : undefined}
    >
      <dl className="grid gap-3 sm:grid-cols-3">
        <Tile label="Income" cents={income} breakdown={incomeRows.length > 1 ? <Breakdown rows={incomeRows} total={income} totalLabel={average ?? "Income"} sum={!historical} link={link("income")} /> : undefined} />
        <Tile label="Spending" cents={spending} breakdown={<Breakdown rows={spendingRows} total={spending} totalLabel={average ?? "Spending"} sum={!historical} link={link("spending")} />} />
        <Tile label={surplus ? "Surplus" : "Deficit"} cents={surplusCents} sign tone={surplus ? "good" : "bad"} />
      </dl>
    </Card>
  );
}
