# Finance Portal — Product Requirements (PRD)

**Version:** 1.0 · **Date:** 8 December 2026 · **Owner:** Madhu (Madhukar Dudda)
**Built by:** Madhu in Claude Code first, then handed to Fouzan for improvements.
**Source:** requirements interview, 7–8 December 2026 (notes: Claude project doc `finance-portal-interview-notes.md`), Shameem's draft Finance Approval & Payment Process memo, and a read of the EventPilot code on 8 December 2026.

Plain English throughout. Where this PRD says "the portal" it means the Finance Portal at `/finance`.

---

## 0. Before you build (Claude Code: read this first)

1. Run `git fetch origin` and read `HANDOFF.md` as usual.
2. Nothing in the current Finance Portal holds real data. It is being **rebuilt**, not extended (section 6 lists what to keep, change, replace or remove).
3. The repo has **no migration runner**. Every SQL file under `supabase/` is applied by hand by Madhu. New SQL files for this module are named `supabase/finance_portal_*.sql`.
4. Salary and payroll data must **never** appear in the portal's folders, screens or APIs (section 9).
5. Build in the order of section 7. Stop at the end of each release and show Madhu the checks in section 8 before moving on.

---

## 1. Goals and what is out of scope

### Goals

1. **One place for every payment request.** Anyone in the company can raise a payment request, or tell finance that a payment is coming up. Invoices stop being scattered across email and chat.
2. **A controlled approval chain** that matches how Trescon actually works: department head → finance check → Board → Wednesday payment run.
3. **No surprise expenses.** Finance and the Board can see what is coming in the next weeks, not just what has been paid.
4. **Spend by month, with breakdowns.** For example: "What will DFS cost in January?" or "What will the Bengaluru office cost in January?", split by expense type.
5. **Budgets next to actuals.** Every approval shows the budget, what is already committed and paid, and what will be left.
6. **Subscriptions under control.** One register of every tool the company pays for, with renewals raised for approval before the card is charged.

### Success looks like

- From 1 January 2027, every vendor payment, reimbursement and subscription renewal goes through the portal.
- Finance prepares the Wednesday payment run from the portal, not from a spreadsheet.
- The Board approves from one screen and can see budget figures on each request (from Release 1b).

### Out of scope (for now)

- Making payments. The portal records that finance paid; money still moves through the bank as today.
- Being the company's accounting ledger. Spreadsheets (and any outside accountant) stay the books of record.
- Salary and payroll (they move to a restricted HR area; the portal only reads a monthly salary total in Phase 2).
- Event P&L with revenue, the external vendor portal, and a free-form report builder (all Phase 2).
- Amount thresholds, Board routing by expense type, travel/gym policy limit checks, WhatsApp messages, and syncing with accounting software (later).
- Bringing in old payments or invoices. Tracking starts on 1 January 2027.

---

## 2. Users, roles and permissions

### 2.1 Roles

Roles belong to this module and are assigned by a finance admin to any staff member, whatever their department (Sanjusha, for example, holds several roles across the company). One person can hold several roles.

| Role | Who (at launch) | What they do |
|---|---|---|
| **Requester** | Every staff member (no grant needed) | Raise payment requests, reimbursement claims and upcoming-payment notices. See only their own. |
| **Internal approver** | Set by approval rules (2.3). Vimal, Fouzan, Anil, Charan, Madhu, per-event people | First approval for their expense types. |
| **Budget owner** | Usually the same people as internal approvers | Draft budget breakdowns for their lines; see all spending and documents in their expense types; notified when someone else spends from their lines. |
| **Finance reviewer** | Sanjusha (Dubai), Charan (Manipal, Bengaluru, Mangaluru) | Check documents and invoice details, then send to the Board. Scoped by office. |
| **Finance admin** | Shameem; others as Madhu decides | Set exchange rates, manage approval rules, expense types, roles and subscriptions; enter office/corporate budgets; build the Wednesday run; mark payments as paid and upload proof; see all reports and the audit log. |
| **Payer** | Shameem (most payments), Charan (some). Isaac does not pay. | Mark items paid and upload proof. (A finance admin permission that can be given separately.) |
| **Finance viewer** | Isaac (to be confirmed) | See all requests and reports; no approve or pay actions. |
| **Board approver** | Board members (Shameem, Madhu and others) | Approve, Hold, Reject or Ask for more information. |
| **Platform owner** | Madhu | Sees and can do everything by default. |

**Board members:** staff records already show Board members by department. The portal suggests them from there, but the **Board approver role is the authority** — a finance admin confirms who holds it.

### 2.2 Permissions table

✔ = can · own = only their own · scope = only within their office / expense types · — = cannot

| Action | Requester | Internal approver | Budget owner | Finance reviewer | Finance admin | Board | Platform owner |
|---|---|---|---|---|---|---|---|
| Raise request / reimbursement / notice | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| See requests | own | scope + own | scope + own | scope (office) | ✔ | ✔ | ✔ |
| See attached documents | own | scope | scope | scope | ✔ | ✔ | ✔ |
| Internal approve / send back | — | scope | — | — | — | — | ✔ |
| Finance check / send to Board | — | — | — | scope | ✔ | — | ✔ |
| Approve / Hold / Reject / Ask info (Board) | — | — | — | — | — | ✔ | ✔ |
| Build Wednesday run, mark paid, upload proof | — | — | — | — | ✔ (payer) | — | ✔ |
| Edit expense types, approval rules, roles | — | — | — | — | ✔ | — | ✔ |
| Set monthly exchange rates | — | — | — | — | ✔ (Shameem) | — | ✔ |
| Enter event budget breakdown | — | — | scope | — | ✔ | — | ✔ |
| Enter office/corporate budgets | — | — | — | — | ✔ | approves | ✔ |
| Reports and downloads | own | scope | scope | scope | ✔ | ✔ | ✔ |
| Audit log | — | — | — | — | ✔ | ✔ | ✔ |

Every API route checks these permissions itself, on the server. The page gate in `middleware.ts` is not enough on its own (the old finance APIs had no checks in the route files; do not repeat that).

### 2.3 Approval rules (who is the internal approver)

A finance admin manages a table of rules: **expense group or type + scope → approver**. Scope is one of: all events, one event, one office, corporate. When several rules match, the most specific one wins (type beats group; one event / one office beats "all").

Rules at launch:

| Expense | Scope | Internal approver |
|---|---|---|
| Venue and production, Hospitality, Print and signage, Event staffing, Government and permits, Staff travel for events, Business development | All events | Vimal (Operations head) |
| Marketing (all types, including paid ads), Event tech | All events | Fouzan |
| Software and subscriptions | Corporate / all | Madhu |
| People costs (non-salary) | All | Anil |
| Sales costs | All events | Anil |
| Premises, Office and admin | Per office | e.g. Charan for Bengaluru (each office set by finance) |
| Professional services, Bank and finance charges | Per office | e.g. Charan |
| Speakers and guests | Per event | Named for each event |

A request with no matching rule goes straight to the finance reviewer, and finance admins see a warning to add a rule.

**Safeguards:** only finance admins (and Madhu) can change rules, roles or expense types. Every change is recorded in the audit log with who, when, and old and new values. Fouzan, as a builder and an approver, never changes rules himself.

---

## 3. Main workflows

### 3.1 Payment request (vendor payment) — the core flow

1. **Raise.** Anyone opens "New request" and fills in:
   - Where: one **event**, one **office**, or **corporate**.
   - What: an **expense type** (section 4.3).
   - Vendor (picked from the Operations Hub vendor directory, or added there).
   - Description, amount, currency, and the **due date**.
   - Stage: **Planned** (a heads-up, no invoice yet) or **Invoice received**.
   - Payment kind: full, **advance**, **part payment** (e.g. 50% now), or **balance**. Part payments link to the same vendor commitment so the balance is tracked.
   - Attachments: the invoice, quote or PO (required once the stage is "Invoice received").
   - Urgent flag, with a reason (for payments that cannot wait for the Wednesday run).
2. **Internal approval.** The approver from the rules gets it in their daily 9 am email and their queue. Actions: Approve, Send back (with a question), Reject (with a reason).
   - If the requester **is** the designated internal approver, raising it counts as this step's approval and it moves on.
   - If the approver has not acted within **2 working days**, it moves to the finance reviewer automatically, and the log records why.
3. **Finance check.** The finance reviewer for that office checks the documents and details. Actions: Send to Board, Send back, Reject.
   - A "Planned" request can pass the internal step, but cannot be sent to the Board until an invoice is attached. (It still counts in forecasts as "in approval".)
4. **Board approval.** (Section 3.2.)
5. **Payment run.** Approved requests join the next **Wednesday payment run** (section 3.3). The payer marks each item paid with the payment date, amount paid, bank reference, and **proof of payment** (required). The requester is notified.
6. **Closed.** Once paid, the request is locked.

**Statuses:** Planned → Awaiting internal approval → Awaiting finance check → Awaiting Board → Approved → In payment run → Paid. Side states: Sent back (waiting for the requester), On hold, Rejected, Cancelled.

**Same-person rule:** if the same person would act at two steps of one request (for example Charan as internal approver and finance reviewer), their later step is skipped and the next person acts. Nobody approves their own request at a step they are not the designated approver for. At Board level, a Board member's own request must be approved by another Board member.

**Editing:** the requester can edit a request only while it is Planned or Sent back. Any change to amount, currency, vendor or type after the internal step sends it back to the internal step. Every change is logged.

**Nothing is deleted.** Requests are cancelled with a reason.

### 3.2 Board approval

- **Any one Board member's Approve is enough.** After that, other Board members see the request, its details and who approved it, but no Approve button.
- **Hold, Reject and Ask for more information** stay available to every Board member until the payment is marked paid. A Hold or Reject after an approval overrides it; everyone involved is notified. After payment, the request is locked.
- Ask for more information sends it back to the requester (and copies the finance reviewer). When answered, it returns to the Board queue.
- Board members can act **any time** from their queue. Emails are reminders:
  - **Thursday morning:** one batch email listing everything waiting (everything finance has checked by Wednesday night).
  - **Friday morning** and **Monday morning:** reminders for items still waiting.
  - **Urgent** requests: an instant email to all Board members.
- **Deadline:** Board approval by **Tuesday 6 pm** for the next day's run. Later approvals go into the following week's run.
- The Board screen shows one row per request with: requester, event/office, type, vendor, amount (original currency and USD), due date, documents, the approval trail so far, and (from Release 1b) the budget box (section 3.6). Board members can approve item by item or tick several and approve together.
- **Everything goes to the Board for now.** There are no amount thresholds. (Later: thresholds, and routing certain types to certain Board members.)

### 3.3 Wednesday payment run

- Each week has one run, dated Wednesday.
- The run includes every request **approved by the Board by Tuesday 6 pm** and not yet paid. Anything later, or still waiting, carries forward to the next run automatically.
- Finance sees the run as a list grouped by currency and office, with totals, and can download it as a formatted spreadsheet.
- **Urgent payments** approved by the Board can be paid outside the run; they are marked "Paid outside run".
- When all items are paid or carried forward, finance closes the run.

### 3.4 Staff reimbursement

Same chain as a payment request (internal approver for the expense type → finance check → Board → Wednesday run), with these differences:

- The payee is the staff member, not a vendor.
- A **receipt is required**.
- Tagged to an event or an office.
- Policy-limit checks (travel, gym) are **not** in this release.

### 3.5 Subscriptions

- A finance admin keeps the **subscription register**: tool name, owner, what it is for, billing cycle (monthly / yearly / usage credits), next renewal date, expected amount, currency, the card used (**last 4 digits only — never the full number**), cost centre (usually corporate) and expense type.
- **14 days before each renewal**, the portal automatically raises a renewal request (type: Software and subscriptions, approver: Madhu) so it can go through a Thursday batch before the card is charged.
- **Every renewal needs Board approval for now.** Approval means "keep it"; rejection means "cancel before it renews", and the owner and finance get a task to cancel it.
- **Usage top-ups** (for example Claude credits) are raised as normal requests linked to the subscription.
- When the card charge happens, finance marks the renewal request paid with the charge details, and the next renewal date moves forward.
- At launch there is no list yet: finance enters all current subscriptions (about 10) before 1 January.

### 3.6 Budgets (Release 1b)

- **Event budgets:** the **total** comes from the Staff Portal (already approved, set by the event's project manager there, synced into EventPilot as the event's `budget` and `currency`). It is read-only in the portal.
- Budget owners enter the **breakdown** for their lines: amount per expense type, and the **expected month(s)** it will be spent (e.g. 50% January, 50% March). Finance reviews it.
- If the breakdown does not add up to the Staff Portal total, the event shows a clear warning to finance and the event's project manager.
- **Office and corporate budgets** (rent, software, admin and so on) have no home in the Staff Portal. Finance admins enter them **per month, per office or corporate, per expense type**, for the calendar year. The **Board approves them once a year**; any revision also goes to the Board.
- **Revisions** keep the original approved figure. Screens show "Originally $40,000, revised to $48,000".
- **Every budget line shows four numbers:**
  - **Budget**
  - **Committed** — approved, not yet paid
  - **Paid**
  - **Remaining** — budget minus committed minus paid
- **On every approval screen** (internal, finance and Board), a budget box shows: "Venue and production budget $40,000 · committed $15,000 · paid $10,000 · this request $12,000 → $3,000 left after approval". Over budget shows in red with the amount over. It **warns, it never blocks**.

### 3.7 Exchange rates

- Every request keeps its **original currency** (AED, INR, USD, SAR, AUD and others).
- Shameem sets **one fixed rate per currency per month** (to USD). Totals and reports use the rate for the month of the request's due date (or payment date, once paid).
- If next month's rate has not been set by the 1st, the previous month's rate is used and finance admins see a reminder.
- **Company-wide totals are in USD.** Event views can also show the event's main currency (e.g. AED for DFS).
- The rate used is stored with each request when it is paid, so past figures never change.

### 3.8 Overheads (Phase 2, prepared now)

- Finance sets a **fixed overhead percentage per event per year** in the Staff Portal (whoever does this today keeps doing it).
- The EventPilot Staff Portal sync is extended to bring this percentage in (it is **not** in the sync today; see `app/lib/staff-portal/types.ts`). The Staff Portal team needs to add it to their export.
- In Phase 2, office and corporate spending is shared across events by these percentages for the P&L. Nothing about overheads is needed in Release 1a or 1b.

---

## 4. Data to be stored (plain language)

All new tables are prefixed `fp_` and created in `supabase/finance_portal_*.sql`. All money is stored as a number with its currency code. All tables have row-level security turned on with no public policies (the app reads through the server only), like the salary tables in `supabase/finance_security_2026_07_13.sql`.

### 4.1 Requests and payments

- **Request:** who raised it; kind (vendor payment, reimbursement, subscription renewal, top-up); cost centre (event, office or corporate, and which one); expense type; vendor (link to the Operations Hub vendor) or staff payee; description; amount and currency; due date; stage and status; payment kind (full, advance, part, balance) and the commitment it belongs to; urgent flag and reason; links to the subscription (if any); created and updated dates.
- **Commitment:** groups an advance, part payments and the balance for one vendor engagement, with the agreed total, so "paid so far" and "balance due" can be shown.
- **Approval step:** one row per step per request: which step (internal, finance, Board), who was expected, who acted, action (approve, send back, reject, hold, ask info, skipped, auto-moved), comment, time.
- **Payment:** which request, which run (or "outside run"), amount paid, currency, payment date, bank reference, exchange rate used, proof of payment (file), who marked it paid.
- **Payment run:** its Wednesday date, status (open, closed), totals.
- **Comment / question:** messages on a request between the requester, approvers, finance and the Board.

### 4.2 Documents

- Invoices, quotes, POs, receipts and proof of payment are stored in EventPilot's **private file storage** (reuse the private DocuHub storage pattern with short-lived signed download links). Files are attached to their request.
- **Never shared by public link.** Only people allowed to see the request (2.2) can download them, and every download is logged.

### 4.3 Expense types

Two levels: a fixed **group** and editable **types** under it. Finance admins can add or rename types; groups are fixed. These replace the old lists (the 8 seed categories in `supabase/event_pnl.sql`, the fixed lists in `supabase/expense_claims.sql`, and the separate lists in the old claim and vendor payment screens).

**Event costs**

| Group | Starting types | Owner |
|---|---|---|
| Venue and production | Venue hire; Stage, AV and lighting; Exhibition build and booths; Furniture and décor; Venue services (power, internet, security, cleaning) | Operations |
| Hospitality | Catering; VIP and speaker hospitality; Gifts; Awards and trophies | Operations |
| Speakers and guests | Flights; Hotels; Ground transport; Visas; Speaker fees | Content/production lead (per event) |
| Marketing | Paid ads; Creative and design agencies; PR and media; Video and photography; Data and email lists; Merchandise | Marketing |
| Print and signage | Banners and signage; Badges; Printed collateral | Operations |
| Event staffing | Freelancers; Hosts and emcees; Temporary staff | Operations |
| Event tech | Ticketing and registration (e.g. KonfHub); Event app; Badge systems | Operations (approver: Fouzan) |
| Government and permits | Licences; Permits; Local event fees | Operations |
| Sales costs | Agent and partner commissions (payment gateway fees are inside the KonfHub bill, so not a separate type) | Sales (Anil) |
| Staff travel for events | Flights; Hotels; Per diems | Operations |

**Overheads**

| Group | Starting types | Owner |
|---|---|---|
| Premises | Rent; Utilities; Maintenance; Housekeeping | Admin (per office) |
| Software and subscriptions | Each tool | Madhu |
| Professional services | Accounting; Legal; Audit; Consultants; Recruitment | Finance |
| Office and admin | Supplies; Courier; Phone and internet | Admin (per office) |
| People costs (non-salary) | Training; Staff welfare; Team events; Gym reimbursements; Insurance | HR (Anil) |
| Bank and finance charges | Bank fees; Currency conversion losses | Finance |
| Business development | Non-event travel; Client entertainment | Operations |

Salaries are not an expense type here.

### 4.4 Setup data

- **Offices:** Manipal, Bengaluru, Mangaluru, Dubai (editable list).
- **Approval rules** (2.3), **role assignments** (2.1), **exchange rates** (one row per currency per month), **subscription register** (3.5).
- **Budgets** (Release 1b): event breakdown lines (event, type, amount, expected month split, original vs revised) and office/corporate lines (office or corporate, type, month, amount, original vs revised, Board approval).

### 4.5 Read from elsewhere (never copied or edited here)

- **Staff** — `staff_members` (names, emails, department, office/location).
- **Events and umbrellas** — `events`, including the Staff Portal `budget` and `currency`.
- **Vendors** — Operations Hub `ops_vendors` and `ops_vendor_contacts`. The portal links to these; it does not keep its own vendor list.
- Phase 2 only: revenue (HubSpot deals, KonfHub tickets), the overhead percentage (Staff Portal), and a monthly salary total from the restricted HR area.

### 4.6 Audit log

One row for every action anywhere in the module: who, what, which record, when, old and new values. Never edited or deleted. Visible to finance admins, the Board and Madhu.

### 4.7 Notifications

Stored per person for the in-app bell (reuse EventPilot's existing notifications: `app/api/notifications`, `app/components/RealtimeNotifications.tsx`), plus emails sent through the existing system mail (`app/lib/email/system-mail.ts`). Scheduled emails run the same way as other EventPilot schedules (a GitHub Actions workflow calling a cron route, like `task-manager-followups-cron.yml`).

---

## 5. Screens

Under the existing `/finance` sidebar. Menu items show only if the person has a role that uses them. Every list can be filtered and downloaded as a formatted spreadsheet.

1. **My requests** (everyone) — their own requests with status, who it is waiting on, and messages. Big "New request" button.
2. **New request / reimbursement** — the form in 3.1, with drag-and-drop attachments and a vendor picker (with "add vendor" going to the Operations Hub directory).
3. **Request page** — all details, documents, the approval trail (who, what, when), comments, budget box (1b), and the actions available to this person.
4. **My approvals** (internal approvers, finance reviewers) — what is waiting for them, oldest first, with how long each has waited.
5. **Board approvals** — the Board queue (3.2) with tick-and-approve, and a "Recently decided" tab showing who acted.
6. **Payment runs** (finance) — this Wednesday's run, carried-forward items, mark-paid with proof upload, close run, past runs.
7. **Subscriptions** (finance admins; owners see their own) — the register, upcoming renewals, history per tool.
8. **Budgets** (1b) — per event: Staff Portal total, breakdown by type and month, four numbers per line, mismatch warning. Per office / corporate: monthly lines by type, Board approval status, revisions.
9. **Reports** — section 5.1.
10. **Settings** (finance admins) — expense types, approval rules, roles, offices, exchange rates, Board members.
11. **Audit log** (finance admins, Board, Madhu) — searchable by request, person and date.
12. **Overview** (dashboard for finance and Board) — this week's run total, items waiting at each step, upcoming payments in the next 4 weeks, renewals in the next 30 days, and (1b) this month's spend against budget.

### 5.1 Reports

All are viewable in the portal and downloadable as a well-formatted spreadsheet (titles, filters used, frozen header row, currency formats, totals; original currency and USD columns).

| Report | Release | What it shows |
|---|---|---|
| Wednesday payment run | 1a | The run list grouped by currency and office, with totals |
| Pending approvals | 1a | Every open request, which step and person it waits on, and for how long |
| Upcoming payments | 1a | Everything due in the next 4–8 weeks, by week, with status |
| Subscription renewals | 1a | Renewals in the next 60 days, with owner, amount and status |
| Monthly spend | 1b | By event, office and type: budget, committed, paid, remaining |
| Vendor balances | 1b | Per vendor: agreed, paid so far, balance due (including part payments) |
| Forecast | 1b | Per month, per event or office: Paid + Approved not paid + In approval + Budgeted not yet requested |

**Forecast example:** "DFS, January: $18k paid + $12k approved + $6k in approval + $9k still budgeted = about $45k."

A free-form report builder comes later (Phase 2).

---

## 6. What happens to the existing code

Checked on 8 December 2026. None of these holds real finance data.

| Item | Where | Decision |
|---|---|---|
| Finance Portal pages (overview, expense claims, vendor payments) | `app/finance/page.tsx`, `expenses/`, `vendors/` | **Replace** with the screens in section 5 |
| Salary & Compensation and Payroll Summary pages | `app/finance/salary/`, `app/finance/payroll/` | **Move** to a restricted HR area outside `app/finance/` before anything else. Keep their security (row-level lock-down, `salary_access_log`, `app/lib/finance/auth.ts`). Remove them from the Finance sidebar |
| Salary / payroll APIs | `app/api/hr/salary`, `app/api/hr/payroll-*` | **Keep** where they are |
| `app/api/hr/vendor-payments` and the `vendor_payments`, `expense_claims` tables | `supabase/expense_claims.sql` | **Remove** after Release 1a is live (tables are empty) |
| Finance Settings page | `app/finance/settings/` | **Replace** with the new Settings screen; keep the Toolkit-visibility grant it manages |
| Finance layout and sidebar | `app/finance/layout.tsx` | **Change** (new menu) |
| `/finance` gate | `middleware.ts` (admin or `finance` access role) | **Change**: everyone signed in can open `/finance` to reach "My requests"; everything else is checked by module role on the server |
| Event budgets, event expenses, event budget allocations, expense categories | `app/api/events/budget`, `app/api/events/expenses`, `supabase/event_pnl.sql` | **Replace** with `fp_` tables and remove the old routes after 1b. They have no permission checks, let anyone set approval fields, hard-delete records, and assume 1 USD = 84 INR |
| Event deals (revenue) and delegates | `supabase/event_pnl.sql` | **Leave** for now; review in Phase 2 (P&L) |
| Overhead allocation by Finance hours | `app/api/finance/*`, `app/api/events/commercial/overheads`, `supabase/finance_overhead.sql`, `hr_overhead.sql`, `seed_overhead_components.sql` | **Replace** in Phase 2 with the fixed percentage from the Staff Portal. Leave untouched until then |
| Commercial P&L (inventory, scenarios, snapshots, corporate allocations) | `app/admin/commercial/`, `app/api/events/commercial/` | **Leave** for now; review in Phase 2 |
| Operations Hub vendor directory and vendor portal | `app/admin/events/[id]/operations/`, `app/vendor-portal/`, `ops_vendors*` | **Keep** (live). The portal links to `ops_vendors` as the single vendor record. Extend in Phase 2 for the vendor portal |
| Task Manager vendor accounts and contacts | `supabase/vendor_accounts.sql`, `app/api/task-manager/vendor-contacts` | **Leave**. These are agency logins for the Task Manager, a different concept |
| Hand-edited subscriptions list | `app/lib/registry/subscriptions.ts` (Keys & Credentials page) | **Leave** for technical keys. The portal's register becomes the record for what is paid; later the Keys & Credentials page can read from it |

---

## 7. Phases

### Preparation (Madhu, before building)

1. **Remove Durga everywhere.** He no longer works at Trescon.
   - Search the whole repo (`HANDOFF.md`, `CLAUDE.md`, `AGENTS.md`, `TASK_MANAGER_HANDOFF.md`, docs, code comments, allow-lists, seed data, email lists) and remove his name. Rewrite text such as "Madhu/Durga only" as "Madhu only".
   - Confirm his access is removed everywhere: GitHub repo, Supabase, Railway, Cloudflare, Google Cloud, Microsoft 365, EventPilot admin roles and module grants, and any API keys he created. (His PR-approval rights were already removed on 28 October 2026.)
2. Move salary and payroll out of `app/finance/` (section 6).
3. Remove the old finance screens from the sidebar so nobody uses them during the build.

### Release 1a — requests, approvals, payments, subscriptions (target: live by 1 January 2027)

- Roles, settings, offices, expense types, approval rules, exchange rates.
- Payment requests, reimbursements and upcoming-payment notices (3.1, 3.4).
- The full approval chain, same-person rule, 2-day auto-move (3.1).
- Board approval and emails (3.2).
- Wednesday payment run, mark paid, proof of payment (3.3).
- Documents (4.2), comments, notifications (in-app and email), audit log.
- Subscription register and automatic renewal requests (3.5).
- Reports: Wednesday payment run, pending approvals, upcoming payments, subscription renewals.
- Overview dashboard (without budget figures).

Before 1 January, finance enters: roles, approval rules, January exchange rates, and all current subscriptions. Old invoices are not brought in.

### Release 1b — budgets and forecasts (target: January 2027)

- Event budget breakdowns against the Staff Portal total (3.6).
- Office and corporate monthly budgets with yearly Board approval.
- Budget box on every approval screen.
- Reports: monthly spend, vendor balances, forecast.
- Remove the old event budget and expense routes and tables.

Finance enters the 2027 office and corporate budgets as soon as 1b is live, and January spend is matched against them then.

### Phase 2

- Event P&L: revenue read from HubSpot deals and KonfHub, overheads shared by the Staff Portal percentage, salary cost total from HR.
- Staff Portal sync extended for the overhead percentage.
- External **vendor portal**: vendors see payment status and proof, upload invoices when asked, and get an email when paid (built on the existing vendor portal login).
- Free-form report builder.

### Later

- Amount thresholds (e.g. finance approves small amounts alone).
- Board routing by expense type.
- Policy-limit checks for travel and gym claims.
- One yearly approval for subscriptions in place of every renewal.
- WhatsApp notifications.
- Export to, or sync with, accounting software.
- Moving the Staff Portal into EventPilot.

---

## 8. How we'll know each phase works

Run on a throwaway event with test staff (no real emails sent, cleaned up afterwards), then confirm with finance.

### Release 1a checks

1. A staff member with no roles can raise a request and sees only their own requests and files.
2. A venue request for DFS goes to Vimal; a paid-ads request goes to Fouzan; a Bengaluru rent request goes to Charan (rules work, most specific wins).
3. Vimal raising a venue request skips straight to the finance check.
4. A request Charan would see twice (internal and finance) asks him once.
5. An internal approver who does nothing for 2 working days: the request moves to the finance reviewer and the log says why.
6. One Board member approves: the others see who approved and have no Approve button. Another Board member then Holds: it is held, everyone is notified.
7. Shameem's own request cannot be approved by Shameem on the Board.
8. A request approved by Tuesday 5:59 pm is in Wednesday's run; one approved at 6:01 pm is in the next week's run.
9. Marking paid without proof is refused. With proof, the requester is notified and the request locks.
10. An advance and a balance for one vendor show "paid so far" and "balance due" correctly.
11. A request in AED and one in INR show correct USD totals using the month's rates.
12. A subscription renewing on 20 January creates a renewal request on 6 January.
13. Thursday, Friday and Monday emails go to the right people with the right items (checked in a test mailbox).
14. Every action above appears in the audit log with old and new values. No delete exists anywhere.
15. Calling any finance API without the right role returns "not allowed" (test each route directly, not just through the screens).
16. Every 1a report opens in the portal and downloads as a formatted spreadsheet whose totals match the screen.
17. No salary or payroll data is reachable from any `/finance` page or `/api/finance` route.

**Finance sign-off:** Shameem and Charan run one real week (raise, approve, pay) and confirm they could prepare the Wednesday run from the portal alone.

### Release 1b checks

1. An event whose breakdown does not add up to its Staff Portal total shows a warning.
2. The budget box on an approval shows budget, committed, paid, this request and remaining, and turns red when over budget.
3. A revised office budget shows the original and the revised figure, and the revision waits for the Board.
4. Monthly spend, vendor balances and forecast reports match the underlying requests exactly.
5. The forecast for one event and month adds up the four layers correctly.

**Board sign-off:** a Board member confirms the budget box gives them what they need to decide.

---

## 9. Boundaries and handover to Fouzan

Madhu builds Releases 1a and 1b (as much as possible) in Claude Code. Fouzan then takes over improvements, working with the finance team and each department.

### Before handover (Madhu)

1. **Test database.** EventPilot uses one Supabase project today (`app/lib/supabase.ts`). Create a separate Supabase project (`eventpilot-test`), copy the live database **structure only** (no data) into it, and add a fake-data script in the repo (`supabase/finance_portal_test_seed.sql`): fake staff, Board members, approvers, offices, events, vendors and requests.
2. **Fouzan's local setup** points only at the test project. He gets **no** live database keys, **no** Staff Portal key (its feed includes salaries), no live email-sending credentials, and a separate test file-storage location. Other modules may not work on his machine; that is expected.
3. **Pull request pipeline** (as done for Khalifa):
   - `.github/workflows/pr-safety-summary.yml`: run for Fouzan's GitHub login as well as `khalifa-branding`.
   - `.github/scripts/pr-safety-summary.js`: make the "Safe" folder list depend on the author. Fouzan's Safe folders: `app/finance/`, `app/api/finance/`, `supabase/finance_portal_*.sql`. Everything else is "Review closely".
   - `app/lib/github/dev-approvals-access.ts`: add Fouzan's email to the view-only list. Decisions stay with Madhu only.
4. **Handoff files** (same pattern as the Task Manager): `FINANCE_PORTAL_HANDOFF.md` at the repo root, and `AGENTS.md` in `app/finance/` and `app/api/finance/`.
5. **Live app access for Fouzan:**
   - He may change **Operations Hub vendor** features and data (pull requests touching them are labelled "Review closely").
   - He may run the **Staff Portal sync** in the People module. Today that button requires admin or HR (`requireAdminOrHr`). Add a separate permission for running the sync only; do **not** make him an admin or HR user.
   - He is the internal approver for Marketing and Event tech, but **cannot** change approval rules, roles or expense types.

### Rules for anyone working on this module after handover

- **Database changes** are written as `supabase/finance_portal_*.sql` files and applied to the live database by Madhu only, after review.
- **Salary and payroll** stay in the restricted HR area. The portal may only ever read a monthly total (Phase 2). Never add salary data to finance tables, screens, exports or the test seed.
- Shared code (`middleware.ts`, `app/lib/` outside `app/lib/finance-portal/`, email and notification plumbing, the Staff Portal sync, the registry) changes only through a "Review closely" pull request approved by Madhu.
- The overhead percentage is entered in the Staff Portal by whoever does it today. It is not part of this module's work.

---

## 10. Open questions

| # | Question | Who answers |
|---|---|---|
| 1 | What is the cut-off for a request to be in Thursday's Board batch? (Proposed: finance-checked by Wednesday 11:59 pm.) | Finance (Shameem) |
| 2 | Which role does Isaac need: finance viewer, finance reviewer as backup, or finance admin without payment rights? | Finance (Shameem) / Madhu |
| 3 | Who approves Admin and Finance-type expenses for Manipal, Mangaluru and Dubai? (Charan named for Bengaluru.) | Finance / Madhu |
| 4 | Who is the per-event approver for Speakers and guests on each upcoming event? | Event project managers |
| 5 | Confirm the full list of Board members for the Board approver role. | Madhu |
| 6 | Can the Staff Portal export the per-event overhead percentage in its sync API? | Staff Portal team |
| 7 | Is the Staff Portal event `budget` filled in for all upcoming events, and in which currency? | Event project managers / Staff Portal team |
| 8 | Who in finance enters the subscription register and the 2027 office/corporate budgets, and by when? | Finance (Shameem) |
| 9 | Release timing: Release 1a live by 1 January and 1b during January (assumed in this PRD). Confirm. | Madhu |
| 10 | Should Shameem's draft payment memo be issued to staff alongside the portal launch, updated to describe the portal process? | Finance (Shameem) / Madhu |
