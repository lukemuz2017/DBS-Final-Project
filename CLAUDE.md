# Runway

A 12-week cash forecast for people with lumpy income (freelancers and students first, steady earners too). It shows a low/base/high range, explains why you'll come up short, puts estimated taxes and tuition on the calendar, and grows into a 1–2 year goal planner. Class project for MPCS 51238 (Design, Build, Ship). v1 ships Nov 17, 2026; v2 at the project fair Dec 1.

- Product: `public/proposal/v2.html` (the current plan; `public/proposal/index.html` is the original, leave it alone).
- Data model: `docs/data-model.html`. Read it before touching the schema.
- **UI decisions:** settled naming, layout and money logic from iteration with the user, plus open items. Imported below so every session has it. Update `docs/design-decisions.md` when the user settles something new.
- Research: `research_notes/` and `reports/`. Background only; don't load unless asked.

## Stack

Next.js 16 (App Router, TypeScript, Tailwind v4) on Vercel · Clerk sign-in (`@clerk/nextjs`, `src/proxy.ts` protects `/app` only) · Supabase (Postgres, row-level security) trusting Clerk's session token via Third-Party Auth · charts are hand-built SVG (`src/components/ForecastChart.tsx`), not Chart.js · Claude API only for the stretch-goal assistant. Bank data sits behind one provider interface: Plaid Sandbox, Teller dev and CSV import come later.

@AGENTS.md

@docs/design-decisions.md

**Current phase: v2 shown at the Dec 1 fair (Plaid + Payday Plan v2 merged to `main` Nov 27; Checklist tab, Monthly cash flow, Profile/Money rules split and Retirement editor added Nov 27–28).** Signed-in users (`/app`) enter accounts by hand and save to Supabase (`profiles` + `plans`, RLS on `auth.jwt()->>'sub'`), and can connect a bank through **Plaid Sandbox only** (no Trial/Production keys, no real bank logins): tables `connections`, `connection_secrets` (server only, AES-256-GCM with `BANK_TOKEN_KEY`), `bank_accounts`, `bank_transactions`; incremental `/transactions/sync`; daily Vercel cron `/api/cron/plaid-sync` (guarded by `CRON_SECRET`). The **public demo never calls Plaid**: its bank data is a snapshot pulled once from Plaid Sandbox (`npm run seed:plaid` → `src/lib/demo/plaid/*.json`). The user demos the fair themselves; classmates don't sign in. **Runway never moves money without the user approving it:** Runway recommends each split; the user accepts, edits or rejects it, and accepting approves its transfers. Today that's a checklist for signed-in users (no Plaid Transfer or payment initiation yet: the user makes each move and Runway recognizes it from bank data or a tick). The public demo and sample preview show the long-term vision: accepted splits become simulated transfers the user approves or declines (`ApproveTransfers` in `paydayPanel.tsx`; same money logic as ticking). Demo personas live in code at `src/lib/demo/` (6 months of transaction history each, card purchases included, built by `buildHistory` in `history.ts`): Jordan (`freelance`: freelance photographer, Brooklyn, seasonal) and Sam (`gig`: DoorDash + Instacart driver and video editor, Koreatown LA, month to month, card carrying a balance). Parked but still covered by tests via `ALL_DEMO_PROFILES`: Priya (Booth MBA student, Chicago; `FEATURES.students`) and Alex (`steady`: salaried with a 401(k) match; `FEATURES.steadyDemo`), both in `src/lib/features.ts`. Their shapes in `src/lib/types.ts` mirror the data model, so a `fixture` provider can later seed them into Supabase without changing the engine or UI. Keep their numbers realistic for their city and situation. Focus is UI/UX and the forecast engine.

**Look and feel:** the proposal page's palette is the baseline (warm paper background, faded green accent, yellow "sun" glow; Fraunces headings, Nunito Sans body). Tokens are in `src/app/globals.css`.

## Commands

- `npm run dev`: dev server on **port 3210** (3000 and 3100 are used by the user's other projects). App is at `/dashboard/<persona>`.
- `npm test` (Vitest): engine tests in `src/lib/engine/*.test.ts`.
- `npm run typecheck` / `npm run lint`.
- `npm run peek`: prints each persona's forecast in the terminal.
- `npm run seed:plaid`: rebuilds the demo's Plaid snapshots from the personas (`-- gig` for one persona only) (needs sandbox keys; `-- --probe` / `-- --probe-good` show what Plaid returns). Re-run it after changing a persona's accounts or history.
- `npx tsx scripts/peek-plan.ts`: prints pay-yourself, payment splits, retirement and refund plans per persona.
- After moving or deleting route files, run `npx next typegen` before `tsc`. Next 16 generates route types into `.next/`.
- Supabase CLI (`npx supabase …`; in the user's PowerShell use `npx.cmd` and `--agent no`): `migration new <name>`, `db push --remote` (local is the default target), read-only checks with `db query --remote --read-only "<sql>"`. The linked project is DBS-Final-Project; its main branch is labeled "production" by the CLI, but it is the dev project.
- Deploys: Vercel builds `main` as production and every other pushed branch as a preview. Env vars (Production + Preview): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `SUPABASE_SECRET_KEY`, `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV` (sandbox), `BANK_TOKEN_KEY`, `CRON_SECRET` (names in `.env.example`). The Supabase CLI parses `.env.local` strictly: names must be `A_Z_0_9_` (a `PLAID-ENV` dash broke it once).

Layout: `src/lib/engine/forecast.ts` (pure engine) · `src/lib/engine/plan.ts` (pay yourself, Payday Plan waterfall in the user's order, accepted splits reserved first, retirement, refund plan) · `src/lib/engine/actuals.ts` (expected vs actual: deposit matching, checklist, pending moves, unplanned money) · `src/lib/engine/rules.ts` (money rules, style presets, split order) · `src/lib/paydays.ts` (accept/adjust, I got paid, tick, split/link/ignore a surprise, demo deposits) · `src/lib/bank/` (Plaid client + adapter, transfers, sync, crypto, duplicates) · `src/lib/engine/goals.ts` · `src/lib/engine/spending.ts` (everyday spending, Monthly cash flow projected/historical, `classifyTransaction` shared with the Recent activity filter) · `src/lib/engine/cards.ts` (what's owed on cards paid in full) · `src/lib/demo/` (personas) · `src/components/` (UI; `forecastPanels.tsx` week tiles/details/goals, `freelanceSection.tsx` Payday Plan/Tax/Pay yourself, `planCards.tsx` retirement/refund plan, `suggestions.tsx` move flows and hover cards, `paydayPanel.tsx` accept/checklist/reminder/surprise alert/Try it bar, `splitOrder.tsx` Money rules order editor (Payment Preferences), `checklistTab.tsx` Checklist tab, `spendingCard.tsx` Monthly cash flow, `ActivityView.tsx` Upcoming/Recent activity, `edit/RetirementForm.tsx`, `edit/PlaidConnect.tsx` Plaid Link) · `src/app/dashboard/[persona]/page.tsx` (public demo) · `src/app/app/` (signed-in app: welcome, setup at `/app/start`, preview) · `src/lib/store/` (demo/preview/user profile stores, DB mapping) · `src/lib/onboarding.ts` (setup answers → profile) · `src/lib/supabase/` (Clerk-token clients) · `supabase/migrations/` · `src/app/api/plaid/*` + `src/app/api/cron/plaid-sync` · `src/app/api/health` (dev-only key check, incl. bank env vars).

## Rules that keep the numbers right

- **Money is integer cents** (`bigint` in Postgres, `number` holding whole cents in TS). Never floats, never dollars with decimals.
- **Sign convention: positive = money in, negative = money out.** Providers differ (Plaid reports outflows as positive), so normalize inside the provider adapter and nowhere else.
- **The forecast engine is plain, deterministic TypeScript** in its own module with no I/O. Same inputs, same output. The AI never does arithmetic; it calls engine functions and explains their results.
- **Dates:** transaction and forecast dates are `date` in the user's time zone (from `profiles.timezone`); event times are `timestamptz`.
- **Transfers between a user's own accounts and credit-card payments are not income or spending.** Mark them `is_internal_transfer` and exclude them from forecasts.
- Every engine change comes with a test using fixed transaction fixtures and known expected output.
- `src/lib/engine/invariants.test.ts` checks that money is never counted twice or lost (views reconcile, plan moves count once, card payments and transfers aren't spending) for every persona, savings style and some scrambled custom orders, and that every plan move belongs to a split shown. Never loosen it to make a change pass; add new data sources (Plaid sandbox fixtures) to its `PROFILES`.

## Rules that keep data safe

- Every table holding user data has `user_id` and RLS policies limiting access to `auth.uid() = user_id`. A new table without RLS is a bug.
- Bank access tokens live only in `connection_secrets`, encrypted, readable only by server code using the service role. Never send them to the browser, log them, or return them from an API route.
- Secrets live in `.env.local` (never committed). Add new variable names, with blank values, to `.env.example`.
- Never log transaction descriptions, amounts or balances. Log IDs and counts.
- Work against the **dev** Supabase project and sandbox data only. Never point tools or scripts at prod.
- Runway never moves money without the user approving it, never recommends specific securities, and gives no tax advice beyond estimated-payment reminders.

## How we work

- **Small changes go straight on `main`** (UI tweaks, copy, a new field or form option). **Big work gets its own branch:** Plaid, schema changes, or a rework of the engine's money logic. Pushing `main` redeploys the live Vercel site (it's iterated live until the Dec 1 fair), so run tests before pushing.
- Use plan mode for schema changes and engine design; the user approves before code.
- Before saying something works, run the relevant tests, and for UI changes, check it in the browser.
- Schema changes are Supabase migrations (`supabase migration new`), never ad-hoc SQL against a remote database.
- After engine or bank-code changes, run the `money-auditor` agent (`.claude/agents/money-auditor.md`) before merging: it attacks the money logic and reports findings as failing tests.
- Mutation-check new money tests (break the guarded line, confirm a test fails, restore). A test that can't fail isn't a guard.

## Lessons (add a line whenever the same mistake happens twice)

- **To give the user a dev server that stays up, open it in its own window:** `powershell.exe -NoProfile -Command "Start-Process powershell -ArgumentList '-NoExit','-Command','Set-Location C:\users\muzik\projects\final-project; npm.cmd run dev'"`. Use `npm.cmd`, not `npm` (a fresh PowerShell window blocks `npm.ps1` by execution policy). Claude Code's own background servers get stopped when the machine runs low on memory.
- **Start the dev server from PowerShell, not Git Bash.** Launched from a Git Bash background job, Turbopack's CSS worker dies with `0xc0000142` and every page returns 500. Stopping an npm background task can also leave the Next server running on the port: find it by port and stop that PID (only if its command line is this project).
- **Next 16 here has `cacheComponents` and `partialPrefetching` on.** Read `params`/`searchParams` inside `<Suspense>`, list known params with `generateStaticParams`, never export `dynamicParams` (the build fails), and don't call `redirect()` in a page that gets prerendered. Use `redirects()` in `next.config.ts`. Check `node_modules/next/dist/docs/` before guessing.
- **Headless Edge/Chrome won't lay out narrower than about 504px**, even with `--window-size=390`. Test "phone" screenshots at 504px, or the page will look cut off when it isn't.
- **If a style change doesn't show up, restart the dev server.** Turbopack can miss a `globals.css` edit while Vitest is writing its cache, and keep serving the old CSS. Check the served CSS (curl the chunk) before debugging the code.
- **New Tailwind classes missing in dev (a restart alone doesn't help): stop the server, delete `.next`, start it again.** Turbopack caches the generated CSS while `globals.css` is unchanged, so classes first used in new code never appear (dark dividers, missing colors, a `fixed inset-0` dialog stuck in place). Production builds are fresh and unaffected. Grep the served CSS chunk for the class to confirm.
- **Plaid enriches descriptions by brand:** a gig payout described as "Uber Eats payout" came back as Food & drink, then Transportation, and Runway read it as a refund, not income. After re-seeding, check deposit categories in the snapshot (the `audit-cashflow` income guard catches it).
- **Demo edits live in the browser** (`src/lib/demo/useDemoProfile.ts`, localStorage key `runway-demo-<VERSION>:<persona>:<style>`, `VERSION` currently v13). If you change the demo data shape, bump the version so old saved edits are ignored.
- **Supabase refuses saves with 42501 if Clerk's token has no `"role": "authenticated"` claim** (the request runs as anon). Check the token's claims before blaming grants; Clerk adds the claim when its Supabase integration is activated. Also: `information_schema.role_table_grants` hides other roles' grants, so read `pg_class.relacl` instead.
- **Don't touch `/` routing for Vercel.** `vercel.json` serves the proposal at `/`, so the app must keep working under `/dashboard`.
