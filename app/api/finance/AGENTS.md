# app/api/finance: Finance Portal API

Read `/FINANCE_PORTAL_HANDOFF.md` and `docs/build_suggestions/finance-portal.md` first.

- Every route starts with `requireFp(req, <permission>)` from `app/lib/finance-portal/access.ts`. No route may skip it.
- A route file exports only HTTP handlers (GET/POST/...). Put logic in `app/lib/finance-portal/`.
- No hard deletes. Cancel, end, switch off. Every action calls `logAudit(...)` and returns 500 if it fails.
- Never read or return salary or payroll data. Never import from `app/lib/finance/` (the restricted HR code).
- New tables go in `supabase/finance_portal_NN_*.sql`, RLS on, no policies, no-delete triggers; Madhu applies them to live.
- Files go to private storage only, with short-lived signed links and a logged download.
- Test every route directly with a signed-in session for each role (and with none) before you open a pull request.
