# Finance Portal — living handoff (for Fouzan and his AI assistant)

**This is the one file that tells you the current state of the Finance Portal.** Read it at the start of every conversation, after `git pull`. Madhu's sessions add to the "What changed" list below whenever they change this module. Read only the Finance Portal parts; ignore the rest of the EventPilot `HANDOFF.md` unless a "What changed" entry points you to it.

Also in this repo: the PRD `docs/build_suggestions/finance-portal.md` (what to build and why; section 8 has the test checks, section 9 the handover rules) and the module `AGENTS.md` files in `app/finance/` and `app/api/finance/`.

---

## What changed (newest first — add a line here for every change to this module)

| Date | Change | Where to look |
|---|---|---|
| 15 Dec 2026 | **File uploads work in the sandbox.** Finance files go through `app/lib/finance-portal/storage.ts`: Azure (UAE) on live, a private Supabase bucket `fp-docs` on the test project only (sandbox mode; refuses on the live database). Kickoff file for Fouzan; this handoff rewritten as the living document | this file |
| 14 Dec 2026 | **Release 1b — budgets.** Event breakdowns vs the Staff Portal total, yearly office and corporate budgets with Board approval and revisions, budget box on approval screens, monthly spend / vendor balances / forecast reports, Overview budget tile. Old HR expense and vendor-payment routes removed; writes on the old event budget/expense routes switched off (410) | `supabase/finance_portal_06_budgets.sql`, `app/lib/finance-portal/budgets.ts`, `reports-budget.ts`, `app/finance/budgets/`, `app/api/finance/budgets/` |
| 14 Dec 2026 | Sandbox sign-in for the test project (pick a fake person on the login page) | `app/lib/access/sandbox.ts`, `app/api/auth/sandbox/` |
| 14 Dec 2026 | Your access: PR safety check recognises GitHub user `FouzanTrescon`; view-only on PR Approvals; separate "Staff Portal sync" permission with a button on the Finance Overview | `.github/scripts/pr-safety-summary.js`, `app/api/staff-portal-sync/route.ts` |
| 14 Dec 2026 | Board suggestions in Settings → People and roles (people filed under the Board department who lack the Board role); events store the Staff Portal budget and currency (`sp_budget`, `sp_currency`) | `supabase/finance_portal_05_event_budget.sql` |
| Dec 2026 | Release 1a: requests, approval chain, payment runs, subscriptions, reports, audit log, settings | everything else below |

Everything is live on `main` (CI green). The 1b checks pass (53/53). The 1a suite passes except six known test-script mistakes (rule check compares names not ids, "skipped" note lives in the steps table, a "salary" word grep). Finance has not yet run a real week; finance enters real roles, rules, rates, subscriptions and the 2027 office/corporate budgets.

---

## What exists

**Screens** (`app/finance/`, left menu in `layout.tsx`):
- **Overview** `/finance` — this week's run, what waits at each step, payments due, renewals, budget tile; "Sync from Staff Portal" box if you may use it.
- **Payment requests** `/finance/requests`, new request, request detail (approval trail, comments, files, budget box, decision buttons).
- **My approvals** `/finance/approvals` (internal approvers), **Board approvals** `/finance/board` (Board members; approve one by one or several; budgets waiting for the Board are listed on top), **Payment runs** `/finance/runs` (Wednesday run, mark paid with proof).
- **Subscriptions** `/finance/subscriptions` (register, renewals, top-ups), **Budgets** `/finance/budgets` and `/finance/budgets/[id]`, **Reports** `/finance/reports` (run, pending, upcoming, renewals, monthly spend, vendor balances, forecast; each downloadable as a spreadsheet), **Audit log** `/finance/audit`, **Settings** `/finance/settings` (people and roles, approval rules, expense types, exchange rates, offices).

**Code**
- `app/api/finance/**` the routes. `app/lib/finance-portal/**` all the rules: `access.ts` (permissions), `workflow.ts` (status moves), `requests.ts`, `rules.ts` (who approves), `runs.ts`, `subscriptions.ts`, `scheduled.ts` (hourly job), `notifications.ts` (bell + email), `budgets.ts` + `reports-budget.ts` (1b), `reports.ts`, `report-xlsx.ts`, `fx.ts` (monthly rates), `audit.ts`.
- `supabase/finance_portal_01..06_*.sql` the database changes. `finance_portal_test_schema.sql` + `finance_portal_test_seed.sql` build the test database.
- `.github/workflows/finance-portal-cron.yml` runs `/api/cron/finance-portal-sweep` hourly on weekdays (2-working-day auto-move, run building, 9 am approver emails, Thursday/Friday/Monday Board emails, renewals).

**Database tables** (all start `fp_`): offices, expense_groups, expense_types, role_assignments, approval_rules, exchange_rates, subscriptions, commitments, requests, approval_steps, comments, documents, payment_runs, payments, run_items, audit_log, email_log, budget_sets, budget_lines. Row-level security on with no policies (only the server reads them); no-delete triggers; audit log and payments append-only; paid requests are locked by a trigger.

## Roles and the status model
Roles: `finance_admin`, `finance_reviewer` (can be limited to one office), `payer`, `finance_viewer`, `board_approver`, `budget_owner`. Everyone signed in is a Requester without a role row. Madhu is the platform owner and passes every check. Permissions are read from the database on every call. The Board role also unlocks salary, so only a Board member can give or end it.

Statuses: `planned` (draft) → `awaiting_internal` → `awaiting_finance` → `awaiting_board` → `approved` → `in_run` → `paid`; plus `sent_back`, `on_hold`, `rejected`, `cancelled`. `move()` in `workflow.ts` only updates if the status is still what was read (no double actions). Times are Dubai time (UTC+4). The run is Wednesday; the cut-off is Tuesday 18:00 Dubai.

## Budgets in one minute (1b)
- A **budget set** is one of: an event's breakdown, an office's year, or the corporate year. Lines are (expense type, month, amount). A line is never deleted; set it to 0.
- **Events:** total comes from the Staff Portal (`events.sp_budget`, read only). The coordinator, finance owner, a `budget_owner` or a finance admin enters the breakdown, submits it, finance reviews it. If it does not add up to the Staff Portal total, finance and the coordinator are warned.
- **Office / corporate:** finance admins enter per month; the Board approves once a year; any change after that is a revision that keeps the original (`original_amount`) and waits for the Board (`proposed_amount`).
- **Four numbers** per line: Budget, Committed (approved, not paid), Paid, Remaining. All in USD at the monthly rate. The budget box on approval screens **warns and never blocks**.
- **Forecast** = paid + approved not paid + in approval + budgeted not yet requested.

## Hard rules (from Madhu)
1. **Salary and payroll are never reachable from `/finance` or `/api/finance`.** They live in the restricted HR area (Board only plus people the Board adds). Never put salary data in finance tables, screens, exports or the test seed. Never import from `app/lib/finance/`.
2. **Every API route checks permissions on the server** (`requireFp` in `access.ts`). Never rely on hiding a button.
3. **No hard deletes anywhere.** Cancel, end, or switch off.
4. **Every action goes in the audit log** (`logAudit` throws if it cannot write).
5. **Database changes** are new `supabase/finance_portal_NN_*.sql` files (next number: 07). You apply them to the test project yourself; Madhu applies them to live after review. Test non-trivial SQL on the test project first.
6. **Shared code** outside `app/finance/`, `app/api/finance/`, `app/lib/finance-portal/` (middleware, notification plumbing, Staff Portal sync, registry files, other `app/lib/`) changes only through a "Review closely" pull request approved by Madhu.
7. **Never set `FINANCE_EMAIL_DRY_RUN` or `EVENTPILOT_SANDBOX` on live.** Never put a secret in a file in the repo; if you add a key, add its entry (name and URL only) to `app/lib/registry/credentials.ts`.
8. **Before every push:** `npx tsc --noEmit` (use `NODE_OPTIONS=--max-old-space-size=6144`), `npm run check:nav`, `npm run check:keys`, `npm run check:dates`, `node .github/scripts/lint-changed.mjs origin/main` (after committing). A new `page.tsx` must contain `<PageHeader`. No raw hex colours (use `var(--token)`). A route file may only export HTTP handlers; helpers go in `app/lib/finance-portal/`.
9. **You never push to `main` yourself.** Work on a branch, open a pull request; Madhu approves and merges. Report in simple English to finance and Madhu.
10. Next.js here is a newer version than most training data: params are Promises; read `node_modules/next/dist/docs/` before using unfamiliar APIs.

## Test environment
You work only against the separate test Supabase project `eventpilot-test`. The setup, keys and sandbox sign-in are in your kickoff file. In short: `.env.local` with the test keys, `npm ci`, `npx next dev -p 3000`, then on the login page pick a fake person (all `@example.invalid`). The test schema and seed are already loaded. Emails go to a file (`FINANCE_EMAIL_DRY_RUN`), not out.
- **File uploads work** on your machine: invoices and proof of payment go to a private bucket `fp-docs` in the test Supabase project (created automatically on first upload). On live they go to Azure Blob Storage in the UAE (Madhu's rule from 26 Sep 2026: sensitive documents stay in the UAE, not in Supabase). Use `fpUpload` / `fpDownload` / `fpDelete` from `app/lib/finance-portal/storage.ts`; never call Azure or Supabase storage directly from finance code. The Supabase fallback only runs in sandbox mode, never against the live database.
- **Not available on your machine:** the Staff Portal feed (no key), real email. Other EventPilot modules may not work. That is expected.
- Seed people: Test Board One/Two/Three (Board), Test Finance Admin, Test Finance Reviewer, Test Payer, Test Viewer, Test Requester, Test Venue Head, Test Marketing Head, Test Office Admin.
- To run the hourly job by hand: `curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/finance-portal-sweep` (add `?now=2027-01-05T09:00:00Z` to pretend it is another time; works only while `FINANCE_EMAIL_DRY_RUN` is set).
- Reset the data any time by re-running `finance_portal_test_seed.sql` (safe to repeat). Test data can never be deleted, so tests clean up by cancelling, ending roles and switching things off.

## Things that surprised us
- Approver and finance-reviewer rules are scoped: a finance reviewer limited to an office cannot act on a request that has no finance office; a finance admin or Madhu does that check.
- Whoever approved internally cannot do the finance check; if nobody else can and an invoice is attached the finance step is skipped (the trail says why).
- Nobody approves their own request, including at the Board. Madhu is currently the only Board role holder in live, so his own requests stick at the Board until a second Board member is given the role.
- Renewals and top-ups do not need an invoice to reach the Board.
- Paid and locked requests cannot be edited (a database trigger enforces it).
- Staff Portal budget values arrive only through the live sync; they have not been checked against real data yet.
- The old event budget/expense tables still exist and are read by the P&L (Phase 2); only writes through the old routes are off.

## Open items
- Finance sign-off for 1a: Shameem and Charan run one real week; finance enters real roles, approval rules, January rates, about 10 subscriptions, and the 2027 office/corporate budgets.
- A Board member confirms the budget box gives them what they need to decide (1b sign-off).
- Thursday Board batch cut-off (PRD open question 1); Isaac's role.
- Phase 2 (PRD section 7): event P&L, overhead percentage from the Staff Portal, vendor portal, free-form report builder.
