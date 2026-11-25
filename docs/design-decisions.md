# Runway design decisions

Settled decisions from UI iteration with the user. Read this before changing the dashboard or Account Details. Don't undo a decision here without asking; when the user settles something new, add it here.

## How the user likes to work

- Clean, self-explanatory UI with **minimal text**. No subtitles or explanatory sub-lines under card titles ("Starts at $X in checking", "No employer plan, so you're the employer…"). Explanations go in hover info (`InfoTip` + `src/lib/glossary.ts`), not on the page.
- The user iterates fast with screenshots. Make the change, check it in the browser, report briefly.
- Candid feedback is welcome; give one recommendation rather than a menu.
- Commit and push only when the user says so.

## Vocabulary

- Forecast cases are **Low · Expected · High** everywhere (tiles, table, chart, hovers, engine sentences). Never "cautious / likely / good" for cases. Internally the fields stay `low` / `base` / `high`.
- **"Likely"** is only the income-certainty label (Certain / Likely / Not counted yet). Different concept; keep it.
- "Cash Forecast" and "Goals" are the dashboard tabs. "Account Details" is the setup page (not "Setup", no subtitle).
- "Cash Runway" (not "Runway if income stopped"). "Other expenses (est.)" (not "everyday spend"). "Weekly Transactions" in week details. "Payday Plan" is the freelance payment-split card.
- Week tiles are labeled T+1W … T+12W; hover cards and the chart tooltip show dates only, not T+nW or status words ("Tight", "Below $0").

## Money logic the user decided

- **Tax savings is earmarked.** The account in `tax.reserveAccountId` pays estimated tax first (only the shortfall hits checking), is never offered as a move source for other dips, and is **not counted in Cash Runway or the "Checking + savings" view**. Cash today shows it as "$X for taxes".
- **The dashboard assumes the Payday Plan is followed** (`forecastWithPlan`). Every untaxed payment moves its tax share to tax savings the day it lands, so the tax card shows "$X saved + $Y from upcoming payments"; the plan's buffer, retirement and goal moves are forecast events too. Wherever that matters there's a note: "Assumes you follow the Payday Plan" under the chart and table, a "Payday Plan" tag on those rows in week details, "Payday Plan move, if you follow it" in Upcoming, and a line under the Payday Plan card.
- **One footing for every card: checking.** The Payday Plan judges each step against checking (the account the money leaves), and Pay yourself is the most weekly spending that keeps *checking* above the cushion in the low case; savings is for dips and goals, never for paying yourself. Both look as far as the last client payment the plan splits, and at least four weeks: past the last known payment the forecast only has money going out, which would otherwise block saving for every freelancer.
- **Savings accounts have a purpose:** emergency fund, goals, or general (`accounts.purpose`, set in the account editor). Suggestions draw on the emergency fund first, then general savings, goal savings last, tax savings never. Cash Runway counts all of them except tax savings.
- **Goals are fed by real money.** A goal linked to a savings account (`goal.accountId`) shows that account's balance as saved and, as its monthly amount, what actually flows in (Payday Plan moves averaged over the 12 weeks, plus recurring transfers). Unlinked goals use the amounts typed in, labeled "as you entered".
- Suggestions move money from the largest non-tax savings first, into checking.
- Payday Plan order: tax first → buffer (if runway below target, and checking can spare it in the low case) → retirement (if checking stays above the cushion in the expected case) → **goals** (if checking can spare it in the low case) → spending (if safe in the low case, decided only after every payment's saving steps) → keep. It shows every untaxed payment of $500+ in the 12 weeks, up to five. The goals step funds non-emergency goals up to each month's pace (what's left ÷ months to the target date), once per month, into the goal's `accountId` savings account; the tile is labeled with the goal's name.
- **Accepted splits are commitments** (decided Nov 25). Each payment's split is suggested in date order; an accepted (or adjusted) split is reserved first, whatever its date, and every payment not yet accepted is re-suggested around it (goal, buffer and retirement amounts still needed; its moves out of checking). Accepting Dec 12 before Dec 1 is the only time date order "breaks": Dec 1 shrinks to fit. Leftover money stays in checking ("Keep").
- **What actually happens** (`src/lib/engine/actuals.ts`): deposits are matched to expected payments (bank data, "I got paid", or "It was…"); a matched payment leaves the forecast (it's in the balance) and its transfers become a checklist. A different amount pauses the checklist until re-accepted. A big deposit nothing projected raises "Money you didn't plan for" (Split it · It was… · Not income). The public demo has a "Try it" bar (a client pays / money you didn't plan for).
- Retirement: freelance = SEP / Solo 401(k); steady = employer match; **students get no retirement**.
- **Money rules** (`Profile.rules`, `src/lib/engine/rules.ts`; Account Details → Money rules; framed as the user's cash-flow policy, never financial advice):
  - Savings style **Play it safe / Balanced / Push hard** sets the Payday Plan shares of each after-tax payment: buffer 35/25/15%, retirement 5/10/20% (an explicit `retirement.windfallPct` wins), goals at 1× / 1× / up to 1.5× their pace.
  - Guardrails never change: every step still has to pass the checking tests. **Push hard pauses itself** (falls back to Balanced, and the Payday Plan says why) when Cash Runway < 4 weeks, when the low case dips below $0, or when it would leave less than the user's minimum weekly spending.
  - The Payday Plan footer names the style that split the payments ("Split by your Balanced setting."; the name opens Money rules). When Push hard is paused it says why and that Balanced is used instead.
  - Income predictability (Very steady · Mostly steady · Lumpy · Feast or famine) and "Clients usually pay" (On time · 1–2 weeks late · 3+ weeks late) set defaults for new income sources; Very steady plans Pay yourself on the expected case, everyone else on the low case.
  - Cushion in checking: ½, 1 or 2 weeks of essentials (min $500). Minimum weekly spending: Pay yourself warns below it.
- **Account suggestions** (`src/lib/engine/gaps.ts`): account *types* only, never banks or funds, in this order: tax savings (freelance), an emergency-fund savings account, a self-employed retirement account (freelance), the full employer match, an emergency-fund goal. Shown at the top of Bank accounts as one compact "Worth setting up" panel: a short title per row ("Open Tax Savings Account", "Open Savings Account", "Open Retirement Account", "Set Emergency Fund Goal"), the why in the hover card, and only the action button plus "Not now" (dismisses into `rules.dismissedGaps`).
- **Credit cards never count twice.** Everyday spending ("Other expenses") is everything bought, debit or card. A card payment from checking is a transfer, never spending (`isInternalTransfer`; `everydaySpending()` in `src/lib/engine/spending.ts` computes the average from transactions once banks are connected). A card paid in full: what's owed today is one payment out of checking on its due day. A card carrying a balance: the balance is debt; the extra paid down each month is a "debt" bill. There's no "card payment" bill type any more, and old ones are skipped when a card account exists. Trade-off: card purchases leave the forecast when made, not when the bill is paid (cautious).
- **Demos start from "what sounds like you", not a person.** `/dashboard` (public) and `/app/preview` (signed in) ask "How do you earn?" (Freelance or gig work · A steady paycheck) and "How hard do you want to save?" (Play it safe · Balanced · Push hard), then open the matching persona with that style (`?style=`). No Jordan/Sam switcher in the header: the public demo shows Change demo · Sign in · Create account; the preview shows Change sample + the account menu. Each style keeps its own saved demo edits.
- **"Are taxes taken out of your pay?"** (Yes, taken out (W-2) · No, I pay my own (1099) · Some of each) is asked in setup and in Profile & settings (`Profile.payTaxes`, saved with the plan). Anything but "Yes" turns on estimated-tax tracking (periods from `estimatedTaxPeriod(today)`) and the tax-savings account suggestion, for any job type. "Some of each" asks "Tax withheld" per expected payment.
- **Bank names suggest as you type**: up to three matches from a built-in list of common US banks, credit unions, card issuers, brokerages and loan servicers (`src/lib/institutions.ts`), ranked for the account type, plus "Other: “…”" for anything else. Nothing typed is sent anywhere; Plaid's institution search can replace the list later.
- **Bills:** "Utilities (heat, electric, water)" and "Phone & internet" are separate types. Loans aren't a bill type or account type in setup: "Any loans?" (No/Yes) under "Your biggest bills" adds each loan (type, lender, what you owe, monthly payment, due day) as a not-counted loan account plus its monthly payment (mortgages file under housing). Loans can also be added later: Account Details → Add an account → Loan (same fields; `loanParts()` in `src/lib/onboarding.ts`).
- **Students are parked** (`FEATURES.students` in `src/lib/features.ts`, Nov 17, 2026). v1 is for freelance/gig workers and people who move on to a steady paycheck. Priya, the refund plan and "Student" in Edit profile are hidden; the code and its tests stay (tests use `ALL_DEMO_PROFILES`). Flip the flag to bring them back.
- Default forecast view is **Checking**; "Checking + savings" is a toggle.

## Layout

- **Header:** hero with the persona's name, "Edit profile", and two stat cards on the right: Cash today and Cash Runway (X of target weeks + meter). No "next bill" / "next income" cards.
- **Cash Forecast tab:** week tiles (hover card after 500 ms, hidden once clicked) → Checking / Checking + savings toggle + Chart / Table toggle → chart. Clicking a week swaps the chart for week details (Back to chart). Suggestions sit behind a "N suggestions" button, not big callouts. Below: freelance → Payday Plan (full width), then Tax + Pay yourself; student → Refund plan + Quarter at a glance; steady → side card.
- **Goals tab:** only goal tracking. Two headed sections: **Retirement** and **Your goals**. No Payday/Tax/Pay-yourself/Refund cards there. Retirement stays in Goals (no separate tab: students would have an empty one).
- **Retirement card:** one view at a time. Default is the **Long-term outlook** (full-width Low/Expected/High band to age 75 vs a dashed "Need" line, "X% of what you'll need at 67", "Ready around N" chip, "Saving 15%" pill). A "Recent contributions →" link swaps to **this year by quarter** (bars, you + match stacked, current quarter faded as "so far", dashed 15% pace line, average per quarter) beside **To keep pace** suggestions. No limits meter or "room left" tiles; limits, tax savings and deadlines live in hover tips on the plan name and suggestions. Rules of thumb live in `OUTLOOK_RULES` (plan.ts) and the InfoTip: 80% income replacement, Social Security ≈ 40% from 67, 4% withdrawal, 3/5/7% real returns, today's dollars. Long-range dollars round to $1,000.
- **Week details:** three neutral tiles (same background; Expected gets a green ring and a larger number; red only for values below $0).
- **Chart:** red-shaded danger zone below $0 with an accented $0 line, date labels every 2 weeks, small dot per week, red markers on flagged weeks, tooltip beside the crosshair and reachable with the mouse.
- **Account Details:** fixed left menu with no sub-lines (Profile & settings, Money rules, Bank accounts, Income sources, Recurring bills, One-off plans, Upcoming, Recent activity). "Your journey" was removed (rarely updated, not useful). Accounts grouped by type. Recurring-bill categories collapsed by default. Activity groups collapsible by week (month toggle only for Upcoming), net amount only.

## Open items

As of Nov 17, 2026 (v1 shipped; v2 due Dec 1):
- Not built yet: the "How to read Runway" first-visit tour, retirement setup in onboarding (Account Details only).
- The proposal no longer shows at "/" on Vercel (the app's front door does); it's at /proposal/v2.html. Revisit vercel.json if the root should be the proposal.

- Education "moments" (#6): user is torn, discuss before building.
- Seasonality and invoice lateness (#5): deferred; needs an industry field at setup.
- Goals pace checks affordability only for goals linked to a savings account (through the Payday Plan); unlinked goals still use typed amounts that the forecast doesn't subtract.
- Jordan's checking is $14,600 (after a full wedding season) so the demo shows every Payday Plan step; at $7,600 the honest answer was "keep everything in checking" all winter.
