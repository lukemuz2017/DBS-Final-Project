"use client";

import { useState, type FormEvent } from "react";
import { centsToInput, parseDollars } from "@/lib/edit";
import { payTaxesOf, rulesOf, STYLES } from "@/lib/engine/rules";
import { estimatedTaxPeriod } from "@/lib/engine/taxPeriods";
import { fmtDate, usd } from "@/lib/format";
import { GLOSSARY } from "@/lib/glossary";
import type { MoneyRules, Profile, SavingsStyle, TaxSetup } from "@/lib/types";
import { PAY_TAXES } from "./forms";
import { Field, FormActions, Heading, inputCls, MoneyInput, Segmented } from "./fields";

export const RUNWAY_TARGETS: { value: string; label: string }[] = [
  { value: "13", label: "3 months (13 weeks)" },
  { value: "17", label: "4 months (17 weeks)" },
  { value: "26", label: "6 months (26 weeks)" },
  { value: "39", label: "9 months (39 weeks)" },
];

// Money rules: the user's cash-flow policy. Shared by Account Details and signup.

export const CLIENTS_PAY: { value: MoneyRules["clientsPay"]; label: string }[] = [
  { value: "on_time", label: "On time" },
  { value: "1_2_weeks_late", label: "1–2 weeks late" },
  { value: "3_plus_weeks_late", label: "3+ weeks late" },
];

export const CUSHION: { value: "0.5" | "1" | "2"; label: string }[] = [
  { value: "0.5", label: "½ week" },
  { value: "1", label: "1 week" },
  { value: "2", label: "2 weeks" },
];

/** What a style does to a sample $1,000 client payment, before checking what you can spare. */
export function styleExample(style: SavingsStyle, taxPct: number) {
  const afterTax = 100_000 - Math.round((100_000 * taxPct) / 100);
  const s = STYLES[style];
  const pieces = [`${usd((100_000 * taxPct) / 100)} tax`, `${usd((afterTax * s.bufferPct) / 100)} buffer`, `${usd((afterTax * s.retirementPct) / 100)} retirement`];
  if (s.goalPace > 1) pieces.push("goals ahead of schedule");
  return pieces.join(" · ");
}

export function StylePicker({ value, onChange, taxPct }: { value: SavingsStyle; onChange: (v: SavingsStyle) => void; taxPct: number }) {
  return (
    <div role="radiogroup" aria-label="Savings style" className="grid gap-2 sm:grid-cols-3">
      {(Object.keys(STYLES) as SavingsStyle[]).map((k) => (
        <label key={k} className={`flex cursor-pointer flex-col gap-1 rounded-xl p-3 ring-1 ${value === k ? "bg-accent-soft ring-accent" : "ring-line hover:bg-[#faf6ef]"}`}>
          <span className="flex items-center gap-2">
            <input type="radio" name="savings-style" className="accent-[var(--accent)]" checked={value === k} onChange={() => onChange(k)} />
            <span className="text-sm font-bold">{STYLES[k].label}</span>
          </span>
          <span className="text-xs text-muted">Per $1,000: {styleExample(k, taxPct)}</span>
        </label>
      ))}
    </div>
  );
}

export function RulesForm({ p, onSave, onCancel }: { p: Profile; onSave: (p: Profile) => void; onCancel: () => void }) {
  const r = rulesOf(p);
  const [style, setStyle] = useState<SavingsStyle>(r.savingsStyle);
  const [target, setTarget] = useState(String(p.runwayTargetWeeks));
  const [conf, setConf] = useState<"80" | "90">(String(p.rangeConfidence) as "80" | "90");
  const [clientsPay, setClientsPay] = useState(r.clientsPay);
  const [cushion, setCushion] = useState(String(r.cushionWeeks) as "0.5" | "1" | "2");
  const [minSpend, setMinSpend] = useState(r.minWeeklySpendCents ? centsToInput(r.minWeeklySpendCents) : "");
  const fromBank = p.spendingFromBank;
  const [everyday, setEveryday] = useState(centsToInput(p.spending.weeklyMeanCents));
  const [payTaxes, setPayTaxes] = useState(payTaxesOf(p));
  const taxOn = payTaxes !== "withheld";
  const [taxPct, setTaxPct] = useState(String(p.tax?.setAsidePct ?? 30));
  const [taxReceived, setTaxReceived] = useState(centsToInput(p.tax?.receivedThisPeriodCents ?? 0));
  const reserves = p.accounts.filter((a) => a.tier === "reserve");
  const [taxAccount, setTaxAccount] = useState(p.tax?.reserveAccountId ?? reserves[0]?.id ?? "");
  const [error, setError] = useState("");
  const period = estimatedTaxPeriod(p.tax?.periodEnd ?? p.today);

  function submit(e: FormEvent) {
    e.preventDefault();
    const min = parseDollars(minSpend || "0");
    if (min === null || min < 0) return setError("Minimum weekly spending should be a dollar amount.");
    const weekly = fromBank ? p.spending.weeklyMeanCents : parseDollars(everyday || "0");
    if (weekly === null || weekly < 0) return setError("Everyday spending should be a dollar amount.");
    const pct = Number(taxPct);
    const received = parseDollars(taxReceived || "0");
    if (taxOn && (!Number.isFinite(pct) || pct < 0 || pct > 60)) return setError("Tax savings should be between 0% and 60%.");
    if (taxOn && (received === null || received < 0)) return setError("Untaxed income received should be a dollar amount.");
    const now = estimatedTaxPeriod(p.today);
    const tax: TaxSetup | undefined = taxOn
      ? {
          setAsidePct: pct,
          receivedThisPeriodCents: received ?? 0,
          periodLabel: p.tax?.periodLabel ?? now.periodLabel,
          periodEnd: p.tax?.periodEnd ?? now.periodEnd,
          dueDate: p.tax?.dueDate ?? now.dueDate,
          reserveAccountId: taxAccount || undefined,
          note: p.tax?.note ?? "Federal (and state, if your state has income tax) estimated tax for this period. The set-aside rate is a rule of thumb; your real bill depends on your full-year income.",
        }
      : undefined;
    onSave({
      ...p,
      runwayTargetWeeks: Number(target),
      rangeConfidence: Number(conf) as 80 | 90,
      payTaxes,
      tax,
      // With a bank connected the store keeps the typed amount; it's only edited without one.
      ...(fromBank ? {} : { spending: { weeklyMeanCents: weekly, weeklySdCents: Math.round(weekly * 0.3) } }),
      rules: { ...r, savingsStyle: style, clientsPay, cushionWeeks: Number(cushion) as MoneyRules["cushionWeeks"], minWeeklySpendCents: min },
    });
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="space-y-2">
        <Heading hint="The Payday Plan only moves money checking can spare. Push hard pauses itself when cash gets tight.">Savings style</Heading>
        <StylePicker value={style} onChange={setStyle} taxPct={taxOn ? Number(taxPct) || 0 : 0} />
      </div>
      <Field label="Runway target" hint="How long your cash should last if income stopped. The usual guidance is 3–6 months; freelancers often aim for 6.">
        {(id) => (
          <select id={id} className={inputCls} value={target} onChange={(e) => setTarget(e.target.value)}>
            {RUNWAY_TARGETS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        )}
      </Field>
      <div className="space-y-2">
        <Heading hint={GLOSSARY.lowCaseSpending.body}>Spending confidence</Heading>
        <Segmented label="Spending confidence" value={conf} onChange={setConf} options={[{ value: "80", label: "Standard" }, { value: "90", label: "Cautious" }]} />
      </div>

      <div className="space-y-3 rounded-xl bg-[#faf6ef] p-4 ring-1 ring-line">
        <div className="space-y-2">
          <Heading hint={taxOn ? "Runway sets aside tax from untaxed income and reminds you of quarterly estimated-tax due dates." : "Your employer withholds tax, so there's nothing to set aside."}>Are taxes taken out of your pay?</Heading>
          <Segmented label="Are taxes taken out of your pay?" value={payTaxes} onChange={setPayTaxes} options={PAY_TAXES} />
        </div>
        {taxOn && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Estimated tax savings" hint="Share of untaxed income">
              {(id) => (
                <div className="relative">
                  <input id={id} inputMode="decimal" className={`${inputCls} pr-7`} value={taxPct} onChange={(e) => setTaxPct(e.target.value)} />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">%</span>
                </div>
              )}
            </Field>
            <Field label="Untaxed income so far" hint={`Received since ${fmtDate(period.periodStart)}`}>
              {(id) => <MoneyInput id={id} value={taxReceived} onChange={setTaxReceived} />}
            </Field>
            {reserves.length > 0 && (
              <Field label="Tax money is kept in">
                {(id) => (
                  <select id={id} className={inputCls} value={taxAccount} onChange={(e) => setTaxAccount(e.target.value)}>
                    {reserves.map((a) => <option key={a.id} value={a.id}>{a.institution} {a.name}</option>)}
                  </select>
                )}
              </Field>
            )}
          </div>
        )}
      </div>

      <Field label="Clients usually pay">{() => <Segmented label="Clients usually pay" value={clientsPay} onChange={setClientsPay} options={CLIENTS_PAY} />}</Field>
      <Field label="Keep in checking as a cushion">{() => <Segmented label="Cushion" value={cushion} onChange={setCushion} options={CUSHION} />}</Field>
      <Field label="Everyday spending per week" hint={fromBank ? `From your bank: the last ${fromBank.weeks} weeks of purchases, bills and transfers left out.` : "Everything that isn't a bill, debit or card. Connect a bank and Runway works it out from your transactions."}>
        {(id) => (fromBank
          ? <p id={id} className="tabular py-2 text-sm font-bold">{usd(p.spending.weeklyMeanCents)} / week</p>
          : <MoneyInput id={id} value={everyday} onChange={setEveryday} placeholder="e.g. 150" />)}
      </Field>
      <Field label="Minimum weekly spending" hint="Groceries, transit and the basics. Pay yourself warns if it can't cover this.">
        {(id) => <MoneyInput id={id} value={minSpend} onChange={setMinSpend} placeholder="e.g. 120" />}
      </Field>
      {error && <p className="text-sm font-bold text-warn" role="alert">{error}</p>}
      <FormActions onCancel={onCancel} confirming={false} setConfirming={() => {}} />
    </form>
  );
}
