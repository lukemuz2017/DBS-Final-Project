"use client";

import { useState, type FormEvent } from "react";
import { centsToInput, parseDollars } from "@/lib/edit";
import type { Profile, RetirementSetup } from "@/lib/types";
import { Field, FormActions, inputCls, MoneyInput, Segmented } from "./fields";

// Retirement setup: which plan you have and what goes into it. Account Details → Money
// rules, and the Retirement card on the Goals tab.

type Plan = RetirementSetup["plan"];

export const PLAN_LABEL: Record<Plan, string> = {
  employer_401k: "401(k) through work",
  sep_ira: "SEP IRA",
  solo_401k: "Solo 401(k)",
  none: "None yet",
};

function Pct({ id, value, onChange, placeholder }: { id: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="relative">
      <input id={id} inputMode="decimal" className={`${inputCls} pr-7`} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))} />
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">%</span>
    </div>
  );
}

const pctOk = (s: string, max: number) => s === "" || (Number.isFinite(Number(s)) && Number(s) >= 0 && Number(s) <= max);

export function RetirementForm({ p, onSave, onCancel }: { p: Profile; onSave: (r: RetirementSetup) => void; onCancel: () => void }) {
  const r = p.retirement;
  const employee = p.profileType !== "freelance";
  const options: Plan[] = employee ? ["employer_401k", "none"] : ["sep_ira", "solo_401k", "none"];
  if (r && !options.includes(r.plan)) options.unshift(r.plan);
  const [plan, setPlan] = useState<Plan>(r?.plan ?? options[0]);
  const [mine, setMine] = useState(r?.contributionPct != null ? String(r.contributionPct) : "");
  const [salary, setSalary] = useState(r?.salaryCents ? centsToInput(r.salaryCents) : "");
  const [matchRate, setMatchRate] = useState(r?.matchRatePct != null ? String(r.matchRatePct) : "");
  const [matchUpTo, setMatchUpTo] = useState(r?.matchUpToPct != null ? String(r.matchUpToPct) : "");
  const longTerm = p.accounts.filter((a) => a.tier === "long_term");
  const [account, setAccount] = useState(r?.accountId ?? longTerm[0]?.id ?? "");
  const [error, setError] = useState("");

  function submit(e: FormEvent) {
    e.preventDefault();
    if (plan === "none") return onSave({ ...(r ?? {}), plan: "none", ytdContributedCents: r?.ytdContributedCents ?? 0 });
    // What's gone in this year is worked out from contributions and bank data (contributedThisYear).
    const base: RetirementSetup = { ...(r ?? {}), plan, ytdContributedCents: r?.ytdContributedCents ?? 0, accountId: account || undefined };
    if (plan === "employer_401k") {
      const sal = parseDollars(salary || "0");
      if (!pctOk(mine, 75)) return setError("What you put in should be between 0% and 75% of pay.");
      if (sal === null || sal < 0) return setError("Salary should be a dollar amount.");
      if (!pctOk(matchRate, 200) || !pctOk(matchUpTo, 25)) return setError("Check the employer match: a rate like 50% on up to 6% of pay.");
      return onSave({
        ...base,
        contributionPct: Number(mine || 0),
        salaryCents: sal || undefined,
        matchRatePct: Number(matchRate || 0),
        matchUpToPct: Number(matchUpTo || 0),
      });
    }
    // How much of each client payment goes in is set in Payment Preferences.
    onSave(base);
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <Field label={employee ? "Retirement plan through work" : "Retirement plan"}>
        {() => <Segmented label="Retirement plan" value={plan} onChange={setPlan} options={options.map((v) => ({ value: v, label: PLAN_LABEL[v] }))} />}
      </Field>

      {plan === "employer_401k" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="You put in" hint="Share of each paycheck, before tax. It comes out before your paycheck lands, so if you change it, update the paycheck amount in Income sources too.">
            {(id) => <Pct id={id} value={mine} onChange={setMine} placeholder="e.g. 6" />}
          </Field>
          <Field label="Salary" hint="Yearly, before tax. Sets what your percentage is in dollars.">
            {(id) => <MoneyInput id={id} value={salary} onChange={setSalary} placeholder="e.g. 78000" />}
          </Field>
          <Field label="Employer match" hint="Cents your employer adds per dollar you put in. A common match is 50% on up to 6% of pay.">
            {(id) => <Pct id={id} value={matchRate} onChange={setMatchRate} placeholder="e.g. 50" />}
          </Field>
          <Field label="On up to" hint="The share of your pay your employer matches.">
            {(id) => <Pct id={id} value={matchUpTo} onChange={setMatchUpTo} placeholder="e.g. 6" />}
          </Field>
        </div>
      )}

      {plan !== "none" && longTerm.length > 0 && (
        <Field label="Kept in">
          {(id) => (
            <select id={id} className={inputCls} value={account} onChange={(e) => setAccount(e.target.value)}>
              {longTerm.map((a) => <option key={a.id} value={a.id}>{a.institution} {a.name}</option>)}
              <option value="">Not listed</option>
            </select>
          )}
        </Field>
      )}

      {error && <p className="text-sm font-bold text-warn" role="alert">{error}</p>}
      <FormActions onCancel={onCancel} />
    </form>
  );
}
