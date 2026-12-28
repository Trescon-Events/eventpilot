# Smart Data in EventPilot: Product Requirements (PRD)

**Version:** 1.0 final · **Date:** 28 December 2026 · **Owner:** Madhu (Madhukar Dudda)
**Built by:** Madhu in Claude Code
**Source:** Madhu's answers on 28 December 2026; a study of Smart Data, Lead Finder and EventPilot code; the Smart Data post-mortem; the Apollo and Lusha accounts. Evidence and figures: Claude project doc `smart-data-study.md`.

Madhu's decisions are listed in section 12. Items marked *(default)* are settled for the build and can be changed later in Settings or by Madhu.

---

## 0. Before you build (Claude Code: read this first)

1. Run `git fetch origin`, read `HANDOFF.md`, and create a worktree: `git worktree add ../EventPilot-smart-data -b feat/smart-data origin/main`. Copy this file (`/Users/madhu/EventPilot/docs/build_suggestions/smart-data.md`) into it and commit it first; it is not in git yet.
2. **Target: complete on 29 December 2026.** Work through section 10 in order without waiting between steps, except at the stops listed there. The order puts the most useful parts first, so if time runs short, whatever is finished still works. Never skip a check in section 11 to save time. Tell Madhu plainly what is not finished.
3. This is a **new module**. Do not revive the old `sd_*` tables or the Smart Data code removed on 22 October 2026.
4. Three codebases matter. Clone the last two outside the EventPilot folder and treat them as read-only:
   - **EventPilot** (`Trescon-Events/eventpilot`): where this is built.
   - **Smart Data** (`Trescon-Events/smartdata`): the Lovable app being replaced.
   - **Lead Finder** (`Trescon-Events/leadfinder`): a different stack. Port its server logic, not its screens.
5. New SQL files are named `supabase/smart_data_*.sql`. Tables start with `ld_`. Test each on a throwaway local Postgres first.
6. `APOLLO_API_KEY` and `LUSHA_API_KEY` are on the retired list in `app/lib/registry/credentials.ts`, and CI fails if a retired key is read. Move them, and any new key, back into the live registry in the same change.
7. **Going live: ask Madhu once per release.** Show the check results, then ask for one yes covering that release's database changes and push to `main`. Do neither before that yes.
8. **Live tests: up to 1,000 provider credits in total**, Apollo and Lusha combined. Keep a running count. Use saved sample responses for everything else. Ask before going over.
9. **HubSpot tests:** reading is fine. For the first live write, use up to 5 contacts that Madhu approves by name.
10. Suresh and the DRT are on holiday until next week. Send every question to Madhu, and send no notifications or tasks to staff while testing.

---

## 1. Goals and what is out of scope

### Goals

1. **One route from request to HubSpot.** Marketing asks for data, DRT produces it, the requester approves it, and it lands in HubSpot in a named list.
2. **Better accuracy.** Every email is verified. The app never presents a guess as a fact.
3. **Lower cost.** Check what Trescon already has before paying, show the cost before each paid step, and set limits.
4. **Less manual work.** No Excel round trips between tools.
5. **Contacts people can use.** Nothing reaches HubSpot without its category, tags and source.

### Where things stand today

| Measure | Today |
|---|---|
| Contacts in Smart Data | 60,084 (44,947 companies) |
| Contacts with an email / a phone | 74% / 71% |
| Emails rated good / risky | 58% / 36% |
| Companies with an industry / an L2 | 38% / 14% |
| Contacts last enriched over 180 days ago | 46% |
| Lookups in the last 30 days | 3,036, by 47 people |
| Lead Finder jobs that reached export (old Smart Data version) | 2 of 38 |
| Apollo credits used, 11 Sep to 10 Dec | 153,283 of 180,000 released each quarter |

### Success looks like

- Every bulk data request goes through EventPilot, and its status is visible without asking DRT.
- Every contact sent to HubSpot has all the required fields (section 5).
- The credit cost of each request and each event is known.
- The Lovable app is switched off.

### Out of scope for now

- Event-specific contact research and outreach from a user's own inbox (later, separate discussion).
- Soult users and Soult lookups.
- Sending campaigns. HubSpot does that.
- Automated scraping of LinkedIn or Sales Navigator.
- Turnaround targets. Measure first, then decide.

---

## 2. Users and roles

### 2.1 Use what EventPilot already has

**Nothing about staff, events or sign-in is created here.** Staff and events come from Staff Portal through the existing sync (`app/lib/staff-portal/run-sync.ts`). This module only stores links to those records.

| Need | Use | Do not |
|---|---|---|
| Sign-in | Microsoft SSO and the signed session (`app/lib/access/session.ts`) | Add another login or password |
| People | `staff_members`, stored by `id` (active, `account_type = 'internal'`) | Type or copy names and emails |
| Department | `staff_members.department`, synced from Staff Portal | Keep a separate marketing list |
| Events | `events`, stored as `event_id` | Create an event, or accept a typed event name |
| Umbrella events | `event_umbrellas`, stored as `umbrella_id` | Treat an umbrella as an event |
| Event dates | `app/lib/events/event-days.ts` | Use the Staff Portal project span as event days |
| Tasks | `task_manager_tasks`, with its existing `event_id` | Build a second task list |
| Alerts | `notifyStaff` and EventPilot's system email | Add another notification system |
| HubSpot event | `events.hubspot_event_id` | Create or edit HubSpot Events |
| Menu and access | Module registry and existing gates | Hard-code links |

- **Event picker:** searches EventPilot's own events, upcoming first, with past events behind a toggle. A request belongs to one event or one umbrella. "No event" is allowed only for general data, with a reason.
- When an event's name or date changes in Staff Portal, requests show the change, because they hold a link and not a copy.
- **Someone who leaves** loses access through the sync. Their open requests and tasks appear in a "Needs a new owner" list for the DRT lead and backup manager.
- The event workspace gets a small "Data requests" link that lists the requests for that event.
- Being a delegate prospect is not attendance. Do not link these contacts to the HubSpot Event as speakers or sponsors; use the event tag.

### 2.2 Roles

Roles are stored in the module's own table (`ld_roles`, keyed by `staff_id`), because `module_access` only has two levels. Every API route checks the role on the server. Vendor accounts never have access.

| Role | Who | What they can do |
|---|---|---|
| **Lookup user** | Today's active Smart Lookup users, except Soult | Look up one person at a time, within a daily limit. See their own history. |
| **Requester** | Everyone in the Marketing department (automatic), plus people an admin adds | All of the above, plus raise bulk requests and approve their own. |
| **DRT member** | Ramesh Samprathi, Ramlingesh AH | Work on requests assigned to them. Use all tools. |
| **DRT lead** | Suresh | All of the above, plus assign work, approve clean-ups, and manage categories. |
| **Backup manager** | Fouzan at launch | Everything the DRT lead can do, plus approve in place of a requester who is away. |
| **Module admin** | Madhu, others he names | Everything, plus roles, limits, providers and costs. |

- **Backup manager** is a setting, not a name in the code. An admin can choose anyone and change it at any time. An "away" switch on the DRT lead sends new requests straight to the backup. The backup can also step in without it.
- When the backup approves for a requester, the history shows who approved and for whom.
- Resolve named people and the exact Marketing department value from `staff_members`. If a name matches nobody or more than one person, ask Madhu.
- Match Smart Data's lookup users to staff by email. Leave out Soult and anyone without an active staff record, and show Madhu the unmatched list.
- Sales and production staff who need bulk data ask marketing, who raise the request.

---

## 3. The main flow: a data request

### 3.1 Steps

| # | Stage | Who | What happens |
|---|---|---|---|
| 1 | **Submitted** | Requester | Fills in the form (3.2). A task is created for the DRT lead in Task Manager. |
| 2 | **Assigned** | DRT lead | Keeps it or assigns it to a team member. |
| 3 | **Building the list** | DRT | Adds companies and people from any source (section 6). The app removes duplicates and exclusions. |
| 4 | **List approval** | Requester | Sees the companies, people count, a sample and the estimated credits. Approves, or sends it back with a note. |
| 5 | **Enriching** | App | Runs in the background (section 4). DRT can leave the page. |
| 6 | **DRT review** | DRT | Sees only the exceptions: missing fields, conflicts, low confidence. |
| 7 | **Final approval** | Requester | Sees totals, completeness and a sample. Approves. |
| 8 | **Delivered** | App | Sends contacts to HubSpot, creates the lists, and gives the requester the links. |

Side states: Sent back, On hold, Cancelled (with a reason). Nothing is deleted.

*(default)* Stage 4 is skipped when the requester supplied the exact list of people and the estimate is under the request limit (section 8).

### 3.2 Request form

- **Event or umbrella** (picked from EventPilot, 2.1) and **purpose**: delegate, speaker, sponsor, partner, other.
- **What they have:** a company list, a directory link, a file (Excel, CSV, PDF, Word), LinkedIn links, or only a description.
- **Who they want:** sectors (L1/L2), job titles, seniorities, countries, company size.
- **Each uploaded list must be labelled:** "Find people **at** these companies", "**Exclude** these companies", or "Find companies **similar to** these". There is no default. Mixing these up was the main cause of failed jobs in the old Lead Finder.
- **How many contacts**, **needed by**, and **are phone numbers needed?** (off by default, with the reason they cost more).
- Notes.

After the form is filled in, the app shows a plain summary, **generated from the saved filters** and not written freely by AI. The requester confirms it.

### 3.3 Task Manager link

- Submitting creates one task with the new type **Data Request**, assigned to Suresh (or the backup manager if he is marked away), with the same `event_id` and a link to the request.
- **The request owns the status; the task mirrors it.** Submitted and Assigned = Not-Started. Everything up to final approval = In-Progress. Delivered or Cancelled = Completed.
- Reassigning works from either place and updates both.
- Completing, archiving or deleting the task never changes or deletes the request. If a live request loses its task, the app offers to recreate it.
- Stages, files, contacts and costs stay in the module's own tables. A task has only three statuses, is archived the day after completion, and can be bulk-deleted.
- Task Manager is also Khalifa's area. Keep the change there small: the new type, an "Open data request" link, and a locked status on linked tasks. Madhu decides on these changes; tell Khalifa in the handoff note.
- Notifications use EventPilot's bell and email: assigned, waiting for approval, sent back, delivered, failed.

---

## 4. The enrichment engine

One shared engine serves lookups and bulk requests. It replaces the separate logic in today's tools.

### 4.1 Order of work for each person

1. **Clean the input.** Convert encoded Sales Navigator links to normal profile links (port Lead Finder's link fixer; it converted 82% of 26,862). Links that cannot be converted go to exceptions.
2. **Check HubSpot**, by email, then LinkedIn link.
3. **Check Smart Data's own records.** Reuse details verified in the last 90 days *(default)*.
4. **Apollo** for identity, job, company and email.
5. **Lusha** for email, only if Apollo has none.
6. **Verify the email** (4.2).
7. **Phone, only if asked for:** Lusha first, then Apollo.
8. **Company details:** website, industry, country, L1 and L2, set once per company.

Stop as soon as the required fields are filled. Never pay twice for the same detail within the reuse period.

### 4.2 Email rules (agreed by Madhu, 28 December)

| Result | Meaning | What happens |
|---|---|---|
| **Good** | Confirmed deliverable | Goes to HubSpot. |
| **Risky** | Mostly company servers that accept every address, so it cannot be confirmed | Goes to HubSpot, tagged, and kept out of bulk sends by default. |
| **Unknown** | The check did not finish | Re-checked up to 3 times *(default)*. If still unknown, it stays in Needs completion. |
| **Invalid** | Will bounce | The address is not uploaded. The app looks for another. |

Keep today's order: MillionVerifier, then ZeroBounce for the ones it cannot settle. Put each behind one interface so it can be replaced after the accuracy test (section 10).

### 4.3 L1 and L2 categories

- Start from Smart Data's live L1 and L2 lists (originally about 35 L1 and 229 L2). Read HubSpot's L1 and L2 options and compare. HubSpot's values win where they differ, because existing contacts already use them. Show Madhu the differences once.
- L1 always follows from the chosen L2.
- AI may only choose from the list. It must give a confidence and the page it used. Low confidence goes to DRT review.
- A company can hold several L2s. The contact inherits those relevant to the request.
- The DRT lead manages the list. Renames and merges are logged and apply everywhere.

### 4.4 Company websites

Port Lead Finder's four-round website finder, with these rules from the post-mortem:

- **If verification fails, the answer is "Not found".** Never return the best guess.
- Block directories, data brokers, news sites and social networks.
- Always use the country as context.
- Remember results, including "not found".

### 4.5 Provider facts that shape the build

- **Apollo people search:** use `/api/v1/mixed_people/api_search`. Lead Finder still calls the old `mixed_people/search`. The new one is free but leaves out LinkedIn links and full last names, so those need paid enrichment.
- **Apollo bulk enrichment:** up to 10 people per call. Phone numbers arrive later, by webhook or by polling (`poll_only=true`). Use polling *(default)*, which avoids a public endpoint. Confirm it works on Trescon's account.
- **Apollo cost:** 1 credit for an email, 8 for a phone.
- **Lusha:** V3 only; V2 was retired on 30 November 2026. Search first, which shows what is available and the cost, then reveal up to 100 people per call. Its published example is 5 credits for a phone, 1 for an email and 1 for the request. Confirm the account's real prices through Lusha's Account API.
- **Lusha returns a do-not-call flag.** Store it, show it, and send it to HubSpot.
- **HubSpot:** up to 100 records per batch call. Partial updates are **not** supported when upserting by email. Look up record IDs first, then use separate batch create and batch update calls.

### 4.6 Background jobs

- Bulk work never runs inside a web request. Today's freezes come from a two-minute function limit.
- Use the pattern of the session-video worker: a job table, a worker that claims jobs, a heartbeat, and automatic requeue of stale jobs. Run it as its own Railway service (`data-worker`), so data jobs and video jobs cannot slow each other.
- Each person is a separate work item with its own status and attempts. A restart continues from where it stopped and never repeats a paid call that already succeeded.
- Respect provider rate limits, slow down on errors, and pause the job when a provider is out of credits. Tell DRT why.

---

## 5. What a contact needs before HubSpot

### 5.1 Fields

| Field | Required? | Notes |
|---|---|---|
| First and last name | Yes | |
| Email, rated good or risky | Yes | |
| Email status and date checked | Yes, automatic | |
| Job title | Yes | |
| Company name and website | Yes | |
| Country | Yes | |
| LinkedIn profile link | Yes | Normal link, not a Sales Navigator one |
| L1 and L2 | Yes | From the company |
| Event, purpose and request tags | Yes, automatic | |
| Source and enrichment date | Yes, automatic | |
| Industry | Filled where found | Separate from L1/L2; does not block |
| Phone, type and do-not-call flag | Optional | Only if requested |
| Seniority, company size, city | Optional | |

A contact missing a required field waits in **Needs completion** with the reason shown. DRT can fix it, retry it or drop it. The rest of the request is not held up.

### 5.2 Writing to HubSpot

HubSpot is the master. Match by email first, then LinkedIn link.

| Case | Rule |
|---|---|
| New person | Create, and link to the company (matched by website domain). |
| Person exists, field empty | Fill it. |
| Person exists, field differs | Update with the newer verified value and keep the old value in our log. |
| Our value is empty | Never blank a HubSpot field. |
| Tags, L1, L2, events | Add to what is there. Never replace. |
| Same LinkedIn link, different email | Do not change the email automatically. Send to DRT review as a possible job change. |
| Owner, lifecycle stage, subscription and consent | Never touched. |
| Unsubscribed, bounced or do-not-contact | Not enriched, and left out of the lists. Shown in the totals. |

- **Two lists per request:** `[Event] | [Request name] | Ready` for good emails, and `[Event] | [Request name] | Risky - do not bulk send`.
- Before sending, show a preview: how many will be created, updated, skipped, and why.
- Each send is logged per contact, so failures can be retried without duplicates.
- Undo is limited: the app can remove contacts from the lists and restore logged values. It does not delete HubSpot contacts.
- Today's `app/lib/hubspot/crm-sync.ts` sends one contact at a time, matches on email only, and overwrites any field that has a value. Reuse its client and property mapping, but write a separate bulk sender with the rules above.
- Creating lists is new to EventPilot. Check that the HubSpot key has list permissions.
- **Field mapping:** read all contact and company properties from HubSpot, find the ones used for L1, L2, industry, source and event tags, and check how well each is filled. Show Madhu one mapping table for a yes. If a field is missing, propose it; do not create HubSpot properties without that yes.

---

## 6. Ways to build a list

| Source | Release | Notes |
|---|---|---|
| Pasted or uploaded LinkedIn links | 1b | DRT's main method today |
| Excel or CSV of people or companies | 1b | Column matching, with a preview |
| HubSpot search | 2 | Always offered before Apollo |
| Apollo company and people search | 2 | From filters or a plain-English brief |
| Similar companies | 2 | From seed companies, with a step to remove poor matches |
| Exhibitor directory link | 2 | Including detail pages |
| PDF, Word or image | 2 | |

Rules for search (Release 2):

- A plain-English brief becomes visible filters. The user edits the filters, not the AI's text.
- The free preview shows the count for each filter and why each sample person matches.
- **A search with no results must explain itself:** which filter removed everyone, and a button to loosen it with the number recovered.
- Resolve sectors to Apollo's real industry tags. If none exists, use keywords, and tell the user which was used.
- Exclusions apply across the whole event: companies, domains and LinkedIn links.
- One clear button: "Add all N people to this request".

---

## 7. Screens

The module lives at **`/smart-data`**, not under `/admin`, because `middleware.ts` limits `/admin` pages to admins unless a path is exempted. It uses the shared left-panel layout from the marketing area. Every page needs its registry entry and `PageHeader`, or CI fails.

| Screen | Who | What it does |
|---|---|---|
| **Lookup** | All roles | Paste a LinkedIn link, or name and company. Email first; phone is a separate button that shows its cost. Shows status, source, date, and lookups left today. |
| **Requests** | Requester, DRT | Mine, waiting for me, all (DRT). |
| **New request** | Requester, DRT | The form in 3.2. |
| **Request page** | Requester, DRT | Stage, companies, people, exceptions, costs, HubSpot results, history. |
| **Tools** | DRT | Link fixer, website finder, email check, category finder, for one-off jobs. Same engine. |
| **Records** | DRT | Search contacts and companies held in the module. Paged on the server. |
| **Clean-up** | DRT lead | Monthly clean-up review (section 9). |
| **Usage and cost** | DRT lead, admin | Credits by provider, person, request and event. |
| **Settings** | Admin | Roles, limits, categories, providers, HubSpot field mapping. |

A lookup is **Found**, **Partly found** or **Not found**. Today every lookup is marked complete even when nothing was found.

---

## 8. Cost control

- **Cost before action.** Every paid step shows an estimate and needs a click.
- **Every paid call is logged** with provider, credits, person, request and event. Use the figure the provider returns, not an assumed one.
- **Limits *(default)*, all changeable in Settings:**

| Limit | Default |
|---|---|
| Lookups per person per day | 25 |
| Phone reveals per person per day | 5 |
| Credits per request before the DRT lead must approve | 5,000 |
| Alerts on quarterly Apollo credits | 70% and 90% used |

- At 90%, lookups and approved requests continue; new bulk phone reveals need the module admin.
- **Phones are the main cost to watch.** Last quarter Apollo charged 57,086 credits for them, roughly 7,000 numbers at 8 credits each. The same number through Lusha at 6 credits would need about 43,000 Lusha credits a quarter. Lusha had 21,654 left on 28 December, and its cycle ends on 8 February 2027. Madhu will buy more when needed: alert him at 5,000 left, and if Lusha runs out, use Apollo for phones and say so on the request.

---

## 9. Data, clean-up and security

### 9.1 Where data is kept

- Working data goes in new `ld_` tables, **separate from** `crm_contacts` and `crm_companies`. Those hold real speakers and sponsors, allow one record per email, and are read by the HubSpot pull job. Adding 60,000 leads would swamp them.
- Main tables: `ld_requests`, `ld_request_items`, `ld_contacts`, `ld_companies`, `ld_emails`, `ld_phones`, `ld_categories`, `ld_exclusions`, `ld_jobs`, `ld_lookups`, `ld_credit_log`, `ld_hubspot_log`, `ld_roles`, `ld_audit`.
- Emails and phones have their own rows, each with source, status and date checked.
- A person is matched by LinkedIn link, then email, then name with company domain. The last type of match is only suggested, never merged automatically.

### 9.2 Moving the existing data

The only copy of these contacts is in Lovable, whose workspace is out of credits and may be paused. **Copy the data out first, before building anything.** This copy is also the backup.

1. Madhu exports the tables from Lovable (Cloud > Database). At least: contacts, companies, phone reveals, L1 and L2 categories, lookup history and credit log. Give him the exact table names from the `smartdata` repo.
2. Check the row counts against 60,084 contacts and 44,947 companies (28 December figures). Keep the files outside the git repo; they hold personal data.
3. Leave out Soult records.
4. Merge duplicates: about 1,656 extra rows by email and 1,999 by name and company. The newest verified value wins.
5. Import with original dates and sources. Nothing imported is sent to HubSpot automatically.
6. Show Madhu the counts before and after.

### 9.3 Periodic clean-up

A monthly job **proposes** a clean-up; the DRT lead or backup manager approves it. It covers duplicates, old details, contacts already safe in HubSpot, and incomplete leftovers. *(default)* Working contacts are removed 12 months after they were last used. The credit log and the record of what was sent to HubSpot are kept.

### 9.4 Security

- Every route and job checks sign-in and role. Several of today's bulk functions have no sign-in check in their code.
- Provider keys stay on the server. Create a new Apollo key named `eventpilot`; switch off the three existing keys only when the apps using them are retired.
- Downloads are limited to DRT and admins, and are logged.
- Lookup users cannot browse the full database.

---

## 10. Build plan

### Step 1: preparation

**Madhu does:**

- [ ] Export the Lovable tables (9.2). This comes first.
- [ ] Add the Apollo, Lusha, MillionVerifier and ZeroBounce keys where Claude Code says. Never paste them into chat. Create a new Apollo key named `eventpilot`.
- [ ] Confirm the HubSpot field mapping and the category differences.
- [ ] Say yes to the new Railway service (`data-worker`) and its variables.

**Claude Code does, without waiting for the above where possible:**

- [ ] Read-only check of HubSpot: fields, L1/L2 options, list permission.
- [ ] Build the accuracy test set (below).

### The accuracy test set

Take it from HubSpot, not from the DRT.

1. Look at marketing emails sent in the last 90 days, newest first.
2. Choose 50 contacts who **clicked**, and who also have a LinkedIn link, job title and company. Opens do not count; mail apps can open emails automatically.
3. Company security software can also click links. Prefer people who clicked in two or more emails, or who also replied, filled in a form or registered. Leave out clicks within seconds of delivery, and HubSpot's marked bot activity.
4. Mix them: at least 5 countries, at least 30 companies, no Trescon staff, nobody unsubscribed.
5. Hide the known email, and give the engine only the LinkedIn link, then only the name and company. Compare its answers with HubSpot.
6. **A click proves the email, not the phone.** Judge phones only against numbers the person gave in a form or registration. If there are fewer than 15 of those, report phone results as "found", not "correct".
7. Checking email and phone on both services costs up to about 800 credits (Apollo 9 and Lusha 7 per person). Run emails first, then phones, within the 1,000 limit.
8. Report per provider: found, correct, wrong, cost per correct result. Use this to set the provider order in Settings. Keep the 50 as a saved test in a private table, not in git.

For a DRT-style input, turn the same 50 people into an Excel list and a list of LinkedIn links.

### Release 1a: engine and Lookup

Tables, roles, backup manager, background worker, provider connections, email verification, credit log, Lookup screen, limits, usage page, data import. **Stop: Madhu's yes to go live.**

### Release 1b: requests to HubSpot

Request form with the event picker, Task Manager link, LinkedIn links and Excel input, link fixer, website finder, enrichment, categories, review, approvals, HubSpot sending and lists, notifications. **Stop: Madhu's yes to go live.** With 1a and 1b live, the DRT can run its main process in EventPilot.

### Release 2: finding companies and people

In this order: directories and documents, exclusions, HubSpot and Apollo search, plain-English brief, zero-result recovery, similar companies. **Stop: Madhu's yes to go live.** Directories come first because the DRT will not have the old app for them.

### Release 3: clean-up and email finder

- Monthly clean-up. It proposes only, so the first run is safe.
- **Email finder:** suggests an address from verified patterns at the same company, then verifies it. A suggestion is only used if the check says good, and it never replaces an existing email. On catch-all domains it cannot be confirmed, so it is not used.
- **Stop: Madhu's yes to go live.**

### Finish

- Update `HANDOFF.md`, the registry and the credentials list.
- Write a one-page guide for Suresh's team in plain English.
- Lovable and Lead Finder are switched off by Madhu, once Release 2 is live and the import counts are confirmed. Do not delete either.

### Code to reuse

| From | What | How |
|---|---|---|
| Lead Finder | `resolver.server.ts`, link fixer, `peopleSearchRelaxed`, `funnelProbe`, `findOrgFamily`, `brief.server.ts`, `getHubspotContactsForCompanies` | Port the logic; change the Apollo people search |
| Smart Data | `emailVerification.ts`, `zeroBounceVerify.ts`, `apolloReveal.ts`, `l2-finder`, directory and document extraction | Port the rules; replace Lovable's AI gateway with EventPilot's Gemini key |
| EventPilot | Session-video job pattern, `crm-client.ts`, `notifyStaff`, `MarketingShell` | Reuse directly |
| Leave behind | Fixed 7-credit phone logging, "always complete" lookups, chat-only Lead Finder, Soult code, Email Guesser | |

---

## 11. How we'll know each release works

### Release 1a

- [ ] A lookup user can look up a person, sees the correct status, and is stopped at the daily limit.
- [ ] Looking up the same person twice costs nothing the second time.
- [ ] A vendor account and a signed-out visitor are refused by every page and API route.
- [ ] Credits logged for a test batch match the change shown in Apollo and Lusha.
- [ ] Killing the worker mid-job loses nothing and repeats no paid call.
- [ ] Imported counts match the Lovable export after the agreed merges.
- [ ] On the 50 HubSpot contacts, no wrong email is rated good, and the results are shown to Madhu.
- [ ] Changing the backup manager in Settings takes effect without a code change.
- [ ] No staff, event or login table was created. Every `ld_` table links to `staff_members` and `events`.

### Release 1b

- [ ] A marketing user picks a Staff Portal event and raises a request; the DRT lead gets a task with the same event; it is reassigned; both places agree.
- [ ] With the DRT lead marked away, the task goes to the backup manager, who can assign and approve.
- [ ] Someone outside Marketing without an added role cannot raise a request.
- [ ] Deleting or completing the task does not affect the request.
- [ ] A 2,500-row job finishes without anyone keeping the page open.
- [ ] Each email rule in 4.2 behaves as written, using one test contact per result.
- [ ] A contact missing its L2 cannot be sent to HubSpot.
- [ ] Updating an existing HubSpot contact fills gaps, blanks nothing, keeps existing tags, and leaves owner, lifecycle stage and consent unchanged.
- [ ] Sending the same request twice creates no duplicates.
- [ ] Both HubSpot lists exist with the right members.
- [ ] The website finder returns "Not found" for "Samsung India Electronics" rather than an unrelated site, or finds the real one.

### Release 2

- [ ] The three list labels (at, exclude, similar to) each give the right result with the same 134-company file type that failed before.
- [ ] A search with no results names the filter responsible and offers a fix.
- [ ] The summary always matches the filters used.

### Release 3

- [ ] No clean-up runs without approval.
- [ ] No unverified suggested email reaches HubSpot.

---

## 12. Madhu's decisions (28 December 2026)

There are no open questions. If something new comes up, ask Madhu.

| Topic | Decision |
|---|---|
| Existing contacts | Export from Lovable first, then move all of them. |
| Lovable | No top-up. It is replaced by this module. |
| DRT | Suresh leads; Ramesh Samprathi and Ramlingesh AH are members. |
| Who can raise requests | Everyone in Marketing, plus people an admin adds. |
| Cover | A backup manager set in the module; Fouzan at launch. |
| Test data | From HubSpot contacts who clicked in recent campaigns. |
| Test spend | Up to 1,000 credits in total. |
| Going live | One yes per release. |
| Lusha | Stays. More credits are bought when needed. |
| Risky emails | Uploaded, tagged, and kept out of bulk sends by default. |
| Target date | 29 December 2026. |

**For later, not blocking the build:**

- LinkedIn's terms ban automated export of profiles, so the account used to export Sales Navigator links carries that risk. The module only accepts links; it does not collect them.
- Trescon holds personal data from several countries. Have whoever is responsible for data protection confirm the 12-month working period and the basis for contacting people.
