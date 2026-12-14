# Finance Portal: handoff for Fouzan

Read this first. Then read `docs/build_suggestions/finance-portal.md` (the PRD: what to build and why) and the "Finance Portal" entries in `HANDOFF.md` (what was built, step by step, with every decision).

## What exists (Release 1a, built and tested by Madhu with Claude Code)
Payment requests and reimbursements; approval chain (internal approver, finance check, Board); Wednesday payment runs with proof of payment; subscriptions with automatic renewal requests; reports with spreadsheet downloads; Overview; audit log; settings (roles, approval rules, expense types, exchange rates, offices). Release 1b (budgets) is being built: see HANDOFF.md.

Code lives in:
- `app/finance/` screens, `app/api/finance/` routes, `app/lib/finance-portal/` all the rules (access, workflow, runs, notifications, scheduled jobs, reports).
- `supabase/finance_portal_*.sql` the database changes (numbered 01, 02, ...).
- `.github/workflows/finance-portal-cron.yml` the hourly job (approver emails, Board batches, auto-move, run building, renewals).

## Hard rules (from Madhu)
1. **Salary and payroll are never reachable from `/finance` or `/api/finance`.** They live in the restricted HR area, Board only plus people the Board adds. Never put salary data in finance tables, screens, exports or the test seed.
2. **Every API route checks permissions on the server** (`requireFp` in `app/lib/finance-portal/access.ts`). Never rely on hiding a button.
3. **No hard deletes anywhere.** Cancel, end, or switch off. The database has no-delete triggers on most `fp_` tables. Audit log rows are append-only.
4. **Every action goes in the audit log** (`logAudit`, which throws if it cannot write, so a route never reports success without a trace).
5. **Database changes** are new `supabase/finance_portal_NN_*.sql` files. Madhu applies them to live after review. You apply them to the test project yourself.
6. Shared code outside `app/finance/`, `app/api/finance/`, `app/lib/finance-portal/` (middleware, notifications plumbing, Staff Portal sync, registry files, `app/lib/` elsewhere) changes only through a "Review closely" pull request approved by Madhu.
7. Never set `FINANCE_EMAIL_DRY_RUN` on live. Never add a secret to a file; if you add a key, add its entry (name and URL only) to `app/lib/registry/credentials.ts`.
8. Before every push: `npm run check:nav`, `npm run check:keys`, `npx tsc --noEmit`, and the changed-files lint (`node .github/scripts/lint-changed.mjs origin/main`).
9. Simple English when you report to finance. Madhu's sign-off is the approval; you do not merge your own pull requests.

## Roles you should know
`finance_admin`, `finance_reviewer` (can be limited to one office), `payer`, `finance_viewer`, `board_approver` (Board role is also what unlocks salary, so only a Board member can give it). Madhu is the platform owner and passes every check. Permissions are read from the database on every call.

## How the status model works
`planned` (draft, only the requester sees it), `awaiting_internal`, `awaiting_finance`, `awaiting_board`, `approved`, `in_run`, `paid`, plus `sent_back`, `on_hold`, `rejected`, `cancelled`. Moves use `move()` in `workflow.ts`, which only updates if the status is still what was read, so double clicks and races cannot do things twice. Times are Dubai time (UTC+4). Run date is Wednesday; cut-off is Tuesday 18:00 Dubai.

## Your test environment
You must NOT point your machine at the live database. Setup (Madhu creates the project, you do the rest):
1. Madhu creates a separate Supabase project named `eventpilot-test` and gives you its URL, anon key and service-role key only.
2. In its SQL editor run `supabase/finance_portal_test_schema.sql` (structure only: no data, no salary tables), then `supabase/finance_portal_test_seed.sql` (fake people, one fake event in USD and one in INR, vendors, rules, rates, a few requests). Re-running the seed is safe. Every email ends in `@example.invalid`.
3. Copy `.env.example` or ask Madhu for a minimal `.env.local` that has ONLY the test project keys. You get no live keys, no Staff Portal key (its feed includes salaries) and no live email-sending key.
4. Add `FINANCE_EMAIL_DRY_RUN=/tmp/finance-mail.jsonl` to your `.env.local`: emails are written to that file instead of being sent.
5. `npm ci`, `npx next dev -p 3000`.
6. **Signing in as the fake people (sandbox mode).** Add `EVENTPILOT_SANDBOX=1` to your `.env.local` (test keys only). The login page then shows a "Test environment — pick a fake person" box; choose someone and you are signed in as them. Switch person by signing out and picking another. It refuses to work (the box does not appear, the routes return 404) if the database is the live project (`yuyxfxoevztugtfgduks`), if the site URL is the live domain, or if the flag is not exactly `1`. It only lists people whose email ends `@example.invalid`, and never gives super-admin. Code: `app/lib/access/sandbox.ts`, `app/api/auth/sandbox/`. Never set `EVENTPILOT_SANDBOX` on Railway. Scripts can still forge a session with `encodeSession(...)`.
Other EventPilot modules may not work on your machine. That is expected.

## Things that surprised us (read before changing the workflow)
- A route file may only export HTTP handlers; helpers go in `app/lib/finance-portal/`.
- Approver and finance-reviewer rules are scoped: a finance reviewer limited to an office cannot act on a request that has no finance office; a finance admin or Madhu does that check.
- Whoever approved internally cannot do the finance check; if nobody else can and an invoice is attached the finance step is skipped (the trail says why).
- Nobody approves their own request, including at the Board. Madhu is currently one of several Board members; the Board screen shows who approved and who has no Approve button.
- Renewals and top-ups do not need an invoice to reach the Board.
- Paid and locked requests cannot be edited (a database trigger enforces it).
- Test data can never be deleted, so tests clean up by cancelling, switching off and deactivating, and mark bell rows read.

## Open questions for finance (PRD section 10)
Cut-off for Thursday's Board batch; Isaac's role. Finance sign-off still needed: Shameem and Charan run one real week.


## The test project (created 14 Dec 2026)
Supabase project `eventpilot-test` (ref `cuefzxswtragpnopfbzq`, Singapore) exists in Madhu's Supabase organisation. The test schema and the seed are already loaded (11 fake people, 7 roles, 2 events, 4 requests, no salary tables). Madhu hands you one env file with the test keys, `EVENTPILOT_SANDBOX=1` and `FINANCE_EMAIL_DRY_RUN`; put it in your `.env.local` and nothing else. Never copy keys from the live project. To reset the data, re-run the seed file (it is safe to repeat).


## Your access in the live app (set 14 Dec 2026)
- **PR pipeline:** your pull requests get the same automatic safety summary as Khalifa's. Safe folders for you: `app/finance/`, `app/api/finance/`, `app/lib/finance-portal/`, `supabase/finance_portal_*.sql`. Anything else is "Review closely". NOTE: the check recognises you by GitHub username; until it is set, the placeholder `fouzan-github-login-pending` in `.github/workflows/pr-safety-summary.yml` and `.github/scripts/pr-safety-summary.js` must be replaced with your real username.
- **PR Approvals page:** you can view it (`/admin/dev-approvals`); only Madhu can approve or reject.
- **Staff Portal sync:** you have the narrow `staff_portal_sync` permission (not admin, not HR). A "Sync from Staff Portal" box shows on the Finance Overview for you. It runs the sync and nothing else.


## Budgets (Release 1b, built 14 Dec 2026)
Built and tested by Madhu's session; read `HANDOFF.md` ("Release 1b — budgets") for the file list. Open for you: the Staff Portal budget values have only been checked once the live sync runs; the old event budget tables are still read by the P&L (Phase 2) so they stay. Budget screens are in the test seed's reach: sign in as Test Finance Admin to start an office budget, as a Board person to approve it.
