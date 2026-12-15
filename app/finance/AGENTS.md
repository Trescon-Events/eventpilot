# app/finance: Finance Portal screens

Read `/FINANCE_PORTAL_HANDOFF.md` (repo root) and `docs/build_suggestions/finance-portal.md` first, then the Finance Portal entries in `HANDOFF.md`.

- Every new `page.tsx` needs `<PageHeader` and an entry in `app/lib/registry/modules.tsx` (CI `npm run check:nav`).
- Colours: `var(--token)` only. No raw hex (lint error), except inside email HTML.
- Salary and payroll are never shown here and never linked from here.
- Screens only call `/api/finance/*`. The server decides what a person may see or do; hiding a button is not security.
- Plain English labels. Money always shows its currency; company totals are in USD.
- Do not touch `middleware.ts`, shared components or notification plumbing from this folder's work: open a "Review closely" pull request for Madhu instead.
