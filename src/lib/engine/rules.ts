// Money rules: the user's cash-flow policy (how hard to save, how big a cushion,
// how late clients pay) turned into the concrete numbers the Payday
// Plan and Safe to spend use. Pure and deterministic. Planning settings, not
// financial advice: nothing here picks investments.

import type { MoneyRules, Profile, SavingsStyle, StepId, TaxSetup } from "../types";
import { estimatedTaxPeriod } from "./taxPeriods";

export const DEFAULT_RULES: MoneyRules = {
  savingsStyle: "balanced",
  clientsPay: "on_time",
  cushionWeeks: 1,
  minWeeklySpendCents: 0,
  dismissedGaps: [],
};

/** The Payday Plan's steps, in the order a payment fills them (the user can drag them). */
export const STEP_IDS: StepId[] = ["tax", "bills", "buffer", "retirement", "goals"];

/** Tax first, then what checking needs: the order Runway recommends. */
export const RECOMMENDED_TOP: StepId[] = ["tax", "bills"];

/**
 * What each savings style does to a client payment, after tax: a preset order and caps.
 * Every preset keeps the recommended order; styles differ in how much each step takes.
 * Whatever is left after the last step is the Extra: it stays in checking.
 */
export const STYLES: Record<SavingsStyle, { label: string; bufferPct: number; retirementPct: number; goalPace: number; order: StepId[] }> = {
  safe: { label: "Play it safe", bufferPct: 35, retirementPct: 5, goalPace: 1, order: STEP_IDS },
  balanced: { label: "Balanced", bufferPct: 25, retirementPct: 10, goalPace: 1, order: STEP_IDS },
  push: { label: "Push hard", bufferPct: 15, retirementPct: 20, goalPace: 1.5, order: STEP_IDS },
};

/** A valid order: every step exactly once (unknown ids dropped, missing ones appended in the default order). */
export function normalizeOrder(order?: StepId[]): StepId[] {
  const seen = (order ?? []).filter((s, i, a) => STEP_IDS.includes(s) && a.indexOf(s) === i);
  return [...seen, ...STEP_IDS.filter((s) => !seen.includes(s))];
}

/** Has the user changed the order or caps from their style's preset? */
export function isCustomSplit(p: Profile): boolean {
  const s = STYLES[rulesOf(p).savingsStyle];
  const sp = p.splitPolicy;
  if (!sp) return false;
  const order = normalizeOrder(sp.order);
  return order.join() !== s.order.join() || (sp.bufferPct !== undefined && sp.bufferPct !== s.bufferPct) || (sp.retirementPct !== undefined && sp.retirementPct !== s.retirementPct);
}

/** Push hard needs this much Cash Runway, and no dip below $0 in the low case. */
export const PUSH_MIN_RUNWAY_WEEKS = 4;

export function rulesOf(p: Profile): MoneyRules {
  return { ...DEFAULT_RULES, ...p.rules };
}

export interface ResolvedRules {
  style: SavingsStyle;
  /** The style actually applied: Push hard falls back to Balanced when cash is tight. */
  applied: SavingsStyle;
  pushPaused: boolean;
  /** When paused: the low-case low point that caused it (date), if any. */
  pausedBy?: { reason: "runway" | "dip"; date?: string };
  bufferPct: number;
  retirementPct: number;
  goalPace: number;
  /** The order a payment fills the steps in (the user's, or the style's). */
  order: StepId[];
  cushionWeeks: number;
  /** Pay yourself plans on the expected case only for very steady income. */
  payBasis: "low" | "base";
  minWeeklySpendCents: number;
}

/**
 * Resolve the rules for a profile. `cash` is today's position from the forecast
 * (before the plan's own moves): Cash Runway in weeks and the lowest low-case
 * checking balance in the 12 weeks.
 */
export function resolveRules(p: Profile, cash?: { runwayWeeks: number; lowestLow: number; lowestLowDate: string }): ResolvedRules {
  const r = rulesOf(p);
  let applied = r.savingsStyle;
  let pausedBy: ResolvedRules["pausedBy"];
  if (r.savingsStyle === "push" && cash) {
    if (cash.runwayWeeks < PUSH_MIN_RUNWAY_WEEKS) pausedBy = { reason: "runway" };
    else if (cash.lowestLow < 0) pausedBy = { reason: "dip", date: cash.lowestLowDate };
    if (pausedBy) applied = "balanced";
  }
  const s = STYLES[applied];
  const sp = p.splitPolicy ?? {};
  return {
    style: r.savingsStyle,
    applied,
    pushPaused: Boolean(pausedBy),
    pausedBy,
    // The user's own caps (Money rules → Payment Preferences) win over the style's.
    bufferPct: sp.bufferPct ?? s.bufferPct,
    // Then an explicit share on the retirement setup, then the style's default.
    retirementPct: sp.retirementPct ?? p.retirement?.windfallPct ?? s.retirementPct,
    goalPace: s.goalPace,
    order: normalizeOrder(sp.order ?? s.order),
    cushionWeeks: r.cushionWeeks,
    // Pay yourself plans on the expected case only when every income is Certain (a
    // steady paycheck); anything Likely is planned on the low case.
    payBasis: p.incomeStreams.length > 0 && p.incomeStreams.every((s) => s.confidence === "certain" && s.payments.every((x) => (x.confidence ?? s.confidence) === "certain")) ? "base" : "low",
    minWeeklySpendCents: r.minWeeklySpendCents,
  };
}

/**
 * Whose job the tax is, read from the income sources themselves (each has its own "Tax
 * withheld"): "withheld" if every source has tax taken out, "self" if none do, "mixed"
 * otherwise. With no income yet: freelancers pay their own, everyone else has it withheld.
 * (There used to be a question for this, "Are taxes taken out of your pay?"; removed Dec 1.
 * Old saved answers in `p.payTaxes` are ignored.)
 */
export function payTaxesOf(p: Profile): "withheld" | "self" | "mixed" {
  const s = p.incomeStreams ?? [];
  if (s.length === 0) return p.profileType === "freelance" ? "self" : "withheld";
  const untaxed = s.filter((x) => !x.taxWithheld).length;
  return untaxed === 0 ? "withheld" : untaxed === s.length ? "self" : "mixed";
}

/** The estimated-tax setup a new tracker starts with (Money rules can change it). */
export function defaultTaxSetup(p: Profile, setAsidePct = 30, reserveAccountId?: string): TaxSetup {
  const period = estimatedTaxPeriod(p.today);
  return {
    setAsidePct,
    receivedThisPeriodCents: 0,
    periodLabel: period.periodLabel,
    periodEnd: period.periodEnd,
    dueDate: period.dueDate,
    reserveAccountId,
    note: "Federal (and state, if your state has income tax) estimated tax for this period. The set-aside rate is a rule of thumb; your real bill depends on your full-year income.",
  };
}

/**
 * Estimated-tax tracking turns on by itself once any income has no tax withheld. It never
 * turns itself off: tax can still be owed on money already received this period. (Money
 * rules offers "Stop tracking" when no untaxed income is left.)
 */
export function withTaxTracking(p: Profile): Profile {
  if (p.tax || !p.incomeStreams.some((s) => !s.taxWithheld)) return p;
  const reserve = p.accounts.find((a) => a.tier === "reserve" && /tax/i.test(a.name));
  return { ...p, tax: defaultTaxSetup(p, 30, reserve?.id) };
}

/**
 * Push hard, paused: Balanced shares, keeping the reason so the UI can say why. Caps the
 * user set themselves, and their order, are kept: only the style's own defaults ease off.
 */
export function pauseToBalanced(r: ResolvedRules, pausedBy: NonNullable<ResolvedRules["pausedBy"]>, p?: Profile): ResolvedRules {
  const s = STYLES.balanced;
  const sp = p?.splitPolicy ?? {};
  const explicitRetirement = sp.retirementPct !== undefined || r.retirementPct !== STYLES[r.applied].retirementPct;
  return {
    ...r,
    applied: "balanced",
    pushPaused: true,
    pausedBy,
    bufferPct: sp.bufferPct ?? s.bufferPct,
    retirementPct: explicitRetirement ? r.retirementPct : s.retirementPct,
    goalPace: s.goalPace,
  };
}

/**
 * Defaults for a new income source. Certainty and any amount variation are set per
 * source when it's added (a signed contract is Certain; a gig's pay can vary); new
 * income starts as Likely with no variation. Lateness is the main hedge, from "Clients
 * usually pay".
 */
export function incomeDefaults(p: Profile) {
  const r = rulesOf(p);
  const confidence = "likely" as const;
  /** How many days late a payment can land in the low case. */
  const lateDays = { on_time: 0, "1_2_weeks_late": 10, "3_plus_weeks_late": 21 }[r.clientsPay];
  /**
   * New income: untaxed for freelancers and for anyone already handling their own tax
   * (tracking on, or some untaxed income); otherwise (a steady earner, all pay taxed)
   * withheld. Each source can say otherwise.
   */
  const taxWithheld = p.profileType !== "freelance" && !p.tax && payTaxesOf(p) === "withheld";
  return { confidence, lateDays, taxWithheld };
}
