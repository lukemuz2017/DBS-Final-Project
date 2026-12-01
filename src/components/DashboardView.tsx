"use client";

import { useMemo, useState } from "react";
import { GoalsPanel, WeekDetail, WeekStrip } from "@/components/forecastPanels";
import { RefundPlanCard, RetirementCard } from "@/components/planCards";
import { FreelanceSection } from "@/components/freelanceSection";
import { ApproveTransfers, PaydayReminder, SurpriseAlert, TryItBar } from "@/components/paydayPanel";
import { ChecklistTab } from "@/components/checklistTab";
import { SpendingCard } from "@/components/spendingCard";
import { checklistGroups, decisionFor } from "@/lib/engine/actuals";
import { flaggedRuns, runForWeek, SuggestionsButton, WeekTip } from "@/components/suggestions";
import { ForecastChart } from "@/components/ForecastChart";
import { AppHeader, type Chrome } from "@/components/AppHeader";
import { InfoTip } from "@/components/InfoTip";
import { useEditor } from "@/components/edit/Editor";
import { FinishSetup } from "@/components/FinishSetup";
import { dismissGap } from "@/components/gaps";
import { PencilIcon, SmallButton, TitleTip } from "@/components/edit/fields";
import {
  HeroStats,
  TaxCard,
  TaxSetupCard,
  TermCard,
} from "@/components/sections";
import { StatusBadge } from "@/components/ui";
import type { ProfileStore } from "@/lib/store/types";
import type { Forecast } from "@/lib/engine/forecast";
import { forecastWithPlan } from "@/lib/engine/plan";
import { fmtRange, usd } from "@/lib/format";
import { hasStaleAccount } from "@/lib/format";




export function DashboardView({ store, chrome }: { store: ProfileStore; chrome: Chrome }) {
  const { profile: p, update } = store;
  // Everything on the dashboard assumes the Payday Plan is followed (a note says so).
  const f = useMemo(() => forecastWithPlan(p), [p]);
  // Same forecast with savings counted in; transfers between the two cancel out.
  const fCash = useMemo(() => forecastWithPlan(p, { scope: "cash" }), [p]);
  const { edit, drawerNode } = useEditor(p, update, store.bank);
  const [view, setView] = useState<"forecast" | "goals" | "checklist">("forecast");
  const [week, setWeek] = useState<number | null>(null);
  const [display, setDisplay] = useState<"chart" | "table">("chart");
  const [scope, setScope] = useState<"checking" | "cash">("checking");
  // The Payday Plan tab the reminder's Review opens.
  const [paydayKey, setPaydayKey] = useState<string | null>(null);
  // The Checklist (freelancers: where accepted Payday Plan splits live) and the entry to show.
  const hasChecklist = p.profileType === "freelance";
  const [checkKey, setCheckKey] = useState<string | null>(null);
  const movesToMake = hasChecklist ? checklistGroups(p).ready.reduce((s, e) => s + e.list.steps.filter((x) => x.status === "todo").length + (e.list.paused ? 1 : 0), 0) : 0;
  const openChecklist = (key?: string) => {
    setView("checklist");
    setCheckKey(key ?? null);
    requestAnimationFrame(() => document.getElementById(key ? `check-${key}` : "panel-checklist")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  // An accepted split is in the Checklist; one not decided yet is in the Payday Plan.
  const review = (key: string) => {
    if (hasChecklist && decisionFor(p, key)) return openChecklist(key);
    setView("forecast");
    setPaydayKey(key);
    requestAnimationFrame(() => document.getElementById("payday-plan")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const openPlan = () => {
    setView("forecast");
    requestAnimationFrame(() => document.getElementById("payday-plan")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const fv = scope === "cash" ? fCash : f; // what the Cash Forecast panel shows
  // Suggestions: hover a flagged week for its advice; the header button lists them all.
  const runs = flaggedRuns(fv);

  // The one time-sensitive card for this kind of earner, if any.
  const sideCard =
    p.profileType === "freelance" ? (
      p.tax ? <TaxCard p={p} f={f} onEdit={() => edit({ kind: "rules" })} /> : <TaxSetupCard onEdit={() => edit({ kind: "rules" })} />
    ) : p.tax ? (
      <TaxCard p={p} f={f} onEdit={() => edit({ kind: "rules" })} />
    ) : p.profileType === "student" && p.slug === "student" ? (
      <TermCard f={f} />
    ) : null;
  const first = p.name.split(" ")[0];

  const chartWeeksFor = (fc: Forecast) => fc.weeks.map((w) => ({ index: w.index, label: fmtRange(w.start, w.end), low: w.low, base: w.base, high: w.high, status: w.status }));


  return (
    <>
      <AppHeader chrome={chrome} setupAlert={hasStaleAccount(p)} />

      <div className="hero-glow border-b border-line">
        <div className="mx-auto max-w-6xl px-4 pb-6 pt-6 sm:px-6">
          <div className="grid gap-5 md:grid-cols-[1fr_minmax(0,440px)] md:items-end">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-accent">{p.role} · {p.neighborhood}, {p.city}</p>
                <button type="button" onClick={() => edit({ kind: "profile" })} className="inline-flex items-center gap-1 rounded-lg bg-white/70 px-2 py-0.5 text-xs font-bold text-accent-strong ring-1 ring-line hover:bg-white">
                  <PencilIcon /> Edit profile
                </button>
                <FinishSetup
                  p={p}
                  onDismiss={(id) => update((q) => dismissGap(q, id))}
                  onAct={(g) => {
                    if (g.id === "tax-savings") edit({ kind: "addAccount", preset: { kind: "savings", use: "taxes" } });
                    else if (g.id === "emergency-savings") edit({ kind: "addAccount", preset: { kind: "savings", use: "emergency", name: "Emergency fund" } });
                    else if (g.id === "retirement-self") edit({ kind: "addAccount", preset: { kind: "retirement", name: "SEP IRA" } });
                    else if (g.id === "emergency-goal") edit({ kind: "goal" });
                    else setView("goals"); // employer match: the Retirement card on Goals
                  }}
                />
              </div>
              <h1 className="mt-2 font-display text-4xl font-bold leading-[1.05] tracking-tight sm:text-5xl">{first}&apos;s next 12 weeks</h1>
            </div>
            <HeroStats f={f} p={p} />
          </div>
        </div>
      </div>

      {/* Demo and sample preview: accepted splits become transfers to approve. */}
      <ApproveTransfers.Provider value={store.mode !== "user"}>
      <main className="mx-auto w-full max-w-6xl flex-1 space-y-5 px-4 py-6 sm:px-6">
        {store.mode === "demo" && <TryItBar p={p} update={update} onLanded={review} />}
        <SurpriseAlert p={p} update={update} onSplit={review} />
        {p.profileType === "freelance" && <PaydayReminder p={p} onReview={review} update={update} />}
        <section className="card p-5">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex items-center gap-2">
            <div role="tablist" aria-label="Dashboard view" className="inline-flex gap-1 rounded-xl bg-[#f1ece4] p-1">
              {([["forecast", "Cash Forecast"], ["goals", "Goals"], ...(hasChecklist ? [["checklist", "Checklist"] as const] : [])] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  id={`tab-${k}`}
                  aria-selected={view === k}
                  aria-controls={`panel-${k}`}
                  onClick={() => setView(k)}
                  className={`rounded-lg px-4 py-1.5 font-display text-lg font-bold transition-colors ${view === k ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"}`}
                >
                  {label}
                  {k === "checklist" && movesToMake > 0 && (
                    <span aria-label={`${movesToMake} to do`} className="tabular ml-1.5 inline-grid min-w-5 -translate-y-0.5 place-items-center rounded-full px-1 font-sans text-xs font-extrabold text-white" style={{ background: "var(--tight)" }}>
                      {movesToMake}
                    </span>
                  )}
                </button>
              ))}
            </div>
              <InfoTip term={view === "forecast" ? "forecastHelp" : view === "goals" ? "goalsHelp" : store.mode !== "user" ? "checklistHelpDemo" : "checklistHelp"} underline={false}>
                <span aria-label={view === "forecast" ? "How to read the Cash Forecast" : view === "goals" ? "How to read Goals" : "How the Checklist works"} className="grid size-6 place-items-center rounded-full text-muted ring-1 ring-line hover:bg-accent-soft hover:text-accent-strong">
                  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M7 6.2v3.6M7 4.1v.1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
                </span>
              </InfoTip>
            </div>
            {view === "forecast" && <SuggestionsButton f={fv} p={p} />}
          </div>

          {view === "forecast" ? (
            <div role="tabpanel" id="panel-forecast" aria-labelledby="tab-forecast">
              <WeekStrip f={fv} selected={week} onSelect={setWeek} tipFor={(i) => <WeekTip week={fv.weeks[i - 1]} r={runForWeek(runs, i)} onOpen={() => setWeek(i)} />} />
              {/* Chart and table show the same numbers; the toggle swaps one for the other. */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div role="group" aria-label="Which balance to forecast" className="inline-flex gap-0.5 rounded-lg bg-[#f1ece4] p-0.5 text-xs font-bold">
                    {([["checking", "Checking"], ["cash", "Checking + savings"]] as const).map(([k, label]) => (
                      <button key={k} type="button" aria-pressed={scope === k} onClick={() => setScope(k)} className={`rounded-md px-3 py-1 transition-colors ${scope === k ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div role="group" aria-label="Show forecast as" className="inline-flex gap-0.5 rounded-lg bg-[#f1ece4] p-0.5 text-xs font-bold">
                  {([["chart", "Chart"], ["table", "Table"]] as const).map(([k, label]) => (
                    <button key={k} type="button" aria-pressed={week === null && display === k} onClick={() => { setDisplay(k); setWeek(null); }} className={`rounded-md px-3 py-1 transition-colors ${week === null && display === k ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {week !== null ? (
                <WeekDetail f={fv} week={fv.weeks[week - 1]} onClose={() => setWeek(null)} backLabel={display === "chart" ? "Back to chart" : "Back to table"} />
              ) : display === "chart" ? (
                <>
                  {/* On phones the chart keeps a readable size and scrolls sideways inside its card. */}
                  <div className="-mx-1 mt-1 overflow-x-auto px-1">
                    <div className="min-w-[560px]">
                      <ForecastChart weeks={chartWeeksFor(fv)} selected={week} onSelect={setWeek} title={`${first}'s lowest ${scope === "cash" ? "checking + savings" : "checking"} balance each week, ${fmtRange(f.weeks[0].start, f.weeks[11].end)}: expected case with a low-to-high range`} />
                    </div>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                    <span className="inline-flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 rounded bg-accent" /> <InfoTip term="likely">Expected case</InfoTip></span>
                    <span className="inline-flex items-center gap-1.5"><span className="inline-block h-2.5 w-4 rounded-sm bg-accent/15" /> <InfoTip term="range">Low to high range</InfoTip></span>
                    {fv.weeks.some((w) => w.status === "short") && <span className="inline-flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-full bg-warn" /> Week that needs a move</span>}
                    {fv.weeks.some((w) => w.status === "shortfall") && <span className="inline-flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-full bg-warn" /> Week that&apos;s short even with savings</span>}
                    {fv.followsPlan && <span className="ml-auto"><InfoTip term="paydayAssumed">Assumes you follow the Payday Plan</InfoTip></span>}
                  </div>
                </>
              ) : (
                <div className="mt-1 overflow-x-auto">
                  <table className="w-full min-w-[620px] text-left text-sm text-ink">
                    <thead className="text-xs text-muted">
                      <tr><th className="py-2 pr-3">Week</th><th className="pr-3">Dates</th><th className="pr-3 text-right"><InfoTip term="cautious">Low</InfoTip></th><th className="pr-3 text-right"><InfoTip term="likely">Expected</InfoTip></th><th className="pr-3 text-right"><InfoTip term="good">High</InfoTip></th><th className="pr-3 text-right">Ends week at</th><th>Status</th></tr>
                    </thead>
                    <tbody className="tabular">
                      {fv.weeks.map((w) => (
                        <tr key={w.index} onClick={() => setWeek(week === w.index ? null : w.index)} className={`cursor-pointer border-t border-line hover:bg-accent-soft/60 ${week === w.index ? "bg-sun-soft" : ""}`}>
                          <td className="py-2 pr-3 font-bold">T+{w.index}W</td>
                          <td className="pr-3">{fmtRange(w.start, w.end)}</td>
                          <td className={`pr-3 text-right ${w.low < 0 ? "text-warn" : ""}`}>{usd(w.low)}</td>
                          <td className={`pr-3 text-right font-bold ${w.base < 0 ? "text-warn" : ""}`}>{usd(w.base)}</td>
                          <td className="pr-3 text-right">{usd(w.high)}</td>
                          <td className="pr-3 text-right">{usd(w.endBase)}</td>
                          <td><StatusBadge status={w.status} tip={false} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-2 text-xs text-muted">Balances are the lowest point in each week, except &ldquo;Ends week at&rdquo;. Click a row for that week&apos;s details.{fv.followsPlan && <> <InfoTip term="paydayAssumed">Assumes you follow the Payday Plan.</InfoTip></>}</p>
                </div>
              )}
            </div>
          ) : view === "checklist" ? (
            <div role="tabpanel" id="panel-checklist" aria-labelledby="tab-checklist" className="scroll-mt-24">
              <ChecklistTab p={p} update={update} focusKey={checkKey} onOpenPlan={openPlan} />
            </div>
          ) : (
            <div role="tabpanel" id="panel-goals" aria-labelledby="tab-goals">
              <div className="space-y-8">
                {p.profileType !== "student" && p.retirement && (
                  <section>
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <h3 className="font-display text-xl font-bold text-accent-strong">
                        <TitleTip term={p.profileType === "freelance" ? "retirementSelf" : "retirementEmployer"}>Retirement</TitleTip>
                      </h3>
                      <SmallButton onClick={() => edit({ kind: "retirement" })}><PencilIcon /> Edit</SmallButton>
                    </div>
                    <RetirementCard p={p} />
                  </section>
                )}
                <section className={p.profileType !== "student" && p.retirement ? "border-t border-line pt-6" : ""}>
                  <h3 className="mb-3 font-display text-xl font-bold text-accent-strong">Your goals</h3>
                  <GoalsPanel p={p} onEdit={(id) => edit({ kind: "goal", id })} />
                </section>
              </div>
            </div>
          )}
        </section>


        {/* Dashboard = forecast and what to do about it. Accounts, income sources and the
            full bill list live on the Setup page. */}
        {view === "forecast" && p.profileType === "freelance" && (
          <FreelanceSection p={p} f={f} update={update} selectedKey={paydayKey} onSelectKey={setPaydayKey} onOpenChecklist={openChecklist} onEditTax={() => edit({ kind: "rules" })} onEditRules={() => edit({ kind: "rules" })} taxFallback={<TaxSetupCard onEdit={() => edit({ kind: "rules" })} />} />
        )}
        {view === "forecast" && p.profileType === "student" && (
          <div className="grid items-start gap-5 md:grid-cols-2">
            <RefundPlanCard p={p} />
            {sideCard}
          </div>
        )}
        {view === "forecast" && p.profileType === "steady" && sideCard && <div className="grid items-start gap-5 md:grid-cols-2">{sideCard}</div>}
        {view === "forecast" && <SpendingCard p={p} setupHref={`${chrome.basePath}/setup${chrome.query ?? ""}`} />}
      </main>
      </ApproveTransfers.Provider>

      <footer className="mx-auto w-full max-w-6xl px-4 pb-10 text-xs text-muted sm:px-6">
        Runway · Demo data: these people, accounts and numbers are invented. Edits stay in this browser. Educational project, not financial advice.
      </footer>

      {drawerNode}
    </>
  );
}
