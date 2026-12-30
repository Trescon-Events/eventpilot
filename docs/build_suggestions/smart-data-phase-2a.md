# Smart Data phase 2A: tags, field sync, credits, speakers (PRD)

**Version:** 1.0 · **Date:** 30 December 2026 · **Owner:** Madhu (Madhukar Dudda)
**Built by:** Madhu in Claude Code
**Builds on:** `docs/build_suggestions/smart-data.md` (phase 1, live). Its rules still apply unless this file changes them.
**Later:** 2B (target audience plan, database strength) and 2C (sourcing plan, sponsor signals) get their own PRDs.

Items marked *(default)* are proposals. Build them unless Madhu changes them.

---

## 0. Before you build (Claude Code: read this first)

1. Run `git fetch origin`, read `HANDOFF.md`, and work in a new worktree from `origin/main` (`feat/smart-data-2a`). Commit this file first if it is not in git.
2. **Never write to a HubSpot field's value list except through the safe steps in 3.3.** HubSpot replaces the whole list on update. A partial list would delete values used by hundreds of lists and workflows.
3. Reuse what exists: `staff_members`, `events`, `event_umbrellas`, `notifyStaff`, `app/lib/smart-data/*`, `app/lib/proposals/*`. Create no new staff, event, series or login list.
4. New SQL goes in `supabase/smart_data_2a_*.sql`, additive only. Test on a throwaway Postgres first.
5. Going live: one yes from Madhu per release. Any first write to a HubSpot field's value list needs its own yes, with the before and after shown.
6. Live tests: stay within what is left of the 1,000 test credits already allowed (about 617 used on 29 December). Ask before going over.
7. Send no notifications, tasks or emails to staff while testing.

---

## 1. What this phase fixes

| Problem today | Result wanted |
|---|---|
| New contacts reach HubSpot without the target fields that marketing builds lists from. The old Smart Data required them; phase 1 missed this. | Every lead carries an event and the right target. |
| People looked up in Lookup never reach HubSpot. | They go automatically, or to a DRT list if something is missing. |
| L1, L2 and target values are typed by hand in two places. | Edit once in EventPilot; HubSpot follows. |
| Country goes to a different HubSpot field from the one lists use. | The "Country-list" dropdown is filled too. |
| Only Apollo and Lusha balances are visible. | One page for every paid tool, with alerts. |
| Client-approved speakers are re-sent to DRT by hand. | One button. |

### Out of scope

- Target audience plan, database strength, sourcing plan, Staff Portal targets (2B and 2C).
- Outreach by email or LinkedIn, and assigning inquiries. The commercial team assigns inquiries by hand for now.
- Blocking one team from contacting another team's prospect. The app shows a notice; it does not block.

---

## 2. Event and target on every lead

### 2.1 How a target works

A **target** is a HubSpot target field plus a value, such as Delegate Target: WAIS Jakarta. Values are per series and city, **not per year**.

- Each event (or umbrella) is linked **once per role** to its target value. Next year's edition reuses it.
- When an event has no link yet, suggest one: first from other events with the same `staff_portal_series_id` and city, then by similar name. A person confirms. If nothing fits, they create a new value, which goes to HubSpot through 3.3.
- Who may link or create: DRT, Marketing, module admins. If a lookup user picks an unlinked event, they choose from suggestions or press **Ask DRT to set this up**. *(default)* They are not left stuck: the lookup runs, and the lead waits in the DRT list until the link exists.
- The **edition** (the event itself) is stored with every tag, so "found for 2027" can be answered while HubSpot keeps the shared value.

### 2.2 Which target each team sees

Department comes from `staff_members.department`. Keep this table in Settings, not in code.

| Department | Target |
|---|---|
| Delegate Sales | Delegate Target; Bespoke Delegate target for bespoke events |
| Sponsorship Sales | Vendor Target (vendor = potential sponsor) |
| Production | Speaker Target |
| Media & PR | Media Target |
| Partnership | Partnership Target |
| Investor Connect | Investor Target |
| Marketing, DRT, Inside Sales, any other department with access | They choose, one or more |

Before building, read HubSpot (read only) and confirm: the internal name of each field above, whether Partnership and Investor targets exist, and which `events.type` value means bespoke. Show Madhu anything that does not match.

### 2.3 Lookup

1. **Event** is compulsory and remembered from last time.
2. **Target** is filled from event and department. The person can see it; only those who "choose" can change the field.
3. **Other events** are optional and never pre-ticked. Offer useful groups, such as other events in the same series. Each extra event adds its own target value.
4. The search button stays off until event and target are set. The server checks this too.
5. If the person already has tags or was looked up in the last 30 days, say so: which events, by whom, when. Information only.
6. Someone found in our records still gets the new tag. Tags are added, never replaced.
7. The cost belongs to the main event.
8. When a company is tagged for certain events, suggest the same events for the next person there.

### 2.4 Requests

- Purpose becomes: delegate, bespoke delegate, speaker, sponsor, partner, media, investor, startup. "Other" stays only if the requester picks a target field.
- The "No event, general data" option is removed. Every lead belongs to an event or umbrella.
- The target is filled from event and purpose, shown in the summary, and written to HubSpot with each contact. The two lists per request stay as they are.

### 2.5 Phone numbers

First contact is by email or LinkedIn, and people who inquire give their number themselves. Last quarter phones took 57,086 of 153,283 Apollo credits. So:

- Phones stay off by default everywhere.
- Asking for phones on a request needs a short reason. *(default)*
- Lookup keeps its separate phone button and daily limit. Review after one month of use.

### 2.6 Sending lookup leads to HubSpot

- After a lookup, the worker sends the person to HubSpot if the phase 1 required fields are complete and the email is **good** or **risky**. Risky people are marked as in phase 1 and stay out of "Ready" lists.
- Lookup must therefore also find the company's L1 and L2, using the existing category finder.
- Anything missing or uncertain goes to a **DRT "To finish" list** showing what is missing, who looked it up and for which event. Once fixed, it is sent.
- Same safety rules as phase 1: match on email then LinkedIn, never blank a field, never touch owner, lifecycle stage or consent, skip anyone unsubscribed or bounced.
- The person who looked it up sees one line: Sent to HubSpot, With DRT to finish, or Not sent, with the reason.
- Send in small batches through the worker with retry. A repeated lookup never creates a second record.
- Before switching this on, report how many contacts HubSpot's plan allows and how many are used. Recent lookups run at about 3,000 a month. If this cannot be read by API, ask Madhu to look.
- **Kill switch** in Settings to pause automatic sending.

---

## 3. One place for dropdown values

### 3.1 Which fields

Manage only the fields this module uses, not all 969.

| Field | Edited in EventPilot? |
|---|---|
| Delegate, Bespoke Delegate, Vendor, Speaker, Media, Partnership, Investor, Startup targets | Yes |
| L1 (`industry_sector_l1` on contacts, `industry_sector` on companies) | Yes |
| L2 (`sub_industry_l2` on contacts and companies) | Yes |
| Industry (`industry_field`) | Yes, if HubSpot allows it |
| Country-list | Read from HubSpot and matched; not edited |
| Seniority and other HubSpot built-in fields | Read and matched; not edited |

First, list each field's internal name, type, values and how many contacts use each value, and show Madhu the table. Contacts and companies must have the same L1 list; report the differences.

### 3.2 The Fields and values page

At `/smart-data/fields`, for module admins and the DRT lead. It replaces the Categories page.

- Add a value, change its label, move an L2 to another L1, **retire** a value, bring it back.
- **Nothing is ever deleted.** A retired value is hidden from new choices and stays on every contact that has it. In HubSpot, set the option to hidden.
- The internal value never changes after creation. Changing a label must not change the value.
- Merging two values is a suggestion list only in this phase. Moving contacts between values is not included.
- Each value shows its HubSpot state: in sync, waiting, failed, or changed in HubSpot.
- Every change is logged with who and when.

### 3.3 Writing a value list to HubSpot safely

Follow all steps, every time, one field at a time under a lock:

1. Read the live list from HubSpot.
2. Save a dated copy of it.
3. Compare it with the list we last saw. If HubSpot has values we did not know, bring them in first. Never drop them.
4. Build the new list by starting from the **live** list and applying only our change.
5. **Stop** if the new list has fewer values than the live one, or if any existing internal value is missing or changed.
6. Read the live list once more just before sending; if it changed, start again. Send the whole list, read it back and compare. If a value is missing, add it back from the saved copy **on top of the live list**, never by sending the old copy over it, and alert the module admins.

Write tests for steps 3 to 6 with a fake HubSpot, including a value added in HubSpot between steps 1 and 6. The HubSpot key needs permission to edit contact and company fields; check this first.

### 3.4 Nightly check

- Compare each managed field with HubSpot. Values added there are brought in and flagged for review. Labels changed there are shown side by side, and the DRT lead chooses which to keep.
- Email the DRT lead only when something needs a decision.
- `syncCrmPropertyDefinitions` copies HubSpot definitions into `crm_properties`. Leave it alone, but do not let it and this page both be the master for the same field. Report any overlap.

### 3.5 First-time setup

1. Import today's values as they are. Change nothing in HubSpot.
2. Suggest links between existing target values and EventPilot events. Someone confirms them in one sitting, upcoming events first. Old events can stay unlinked.
3. Imported Smart Data tags such as "delegate: WAIS KL - Free" become proper tags where the value matches exactly. List the rest.
4. The three L2 values missing from HubSpot (Translation & Localization, Publishing, Wellness & Health Retreats) are the first real test of 3.3, with Madhu's yes.

### 3.6 Country

Fill both HubSpot's country text and the "Country-list" dropdown, using one matching table (for example UAE and United Arab Emirates). If a country has no match, leave the dropdown empty and list it for DRT.

---

## 4. Credits page

At `/admin/credits`, for super admins, module admins and the DRT lead, with a menu entry. It covers all of EventPilot, because several tools are shared by modules.

### 4.1 What it shows

For each tool: what it does, which modules use it, credits left, used in this cycle, average use per day, **estimated date it runs out**, renewal or expiry date, who tops it up, and a link to the billing page.

| Tool | How the balance is read |
|---|---|
| Apollo, Lusha | Already built in `credits.ts` |
| ZeroBounce | `GET https://api.zerobounce.net/v2/getcredits` |
| MillionVerifier | Has a credits call; confirm the address in its documentation. Needs its key first. |
| Firecrawl | `GET https://api.firecrawl.dev/v2/team/credit-usage` |
| Serper | `GET https://google.serper.dev/account`; seen in third-party sources only, so confirm it works |
| Gemini, OpenAI | No balance; show spend if it can be read, otherwise by hand |
| fal, Audo, PhotoRoom, CloudConvert and other paid tools | Check each. If there is no balance call, entered by hand |

- **By hand** means someone enters the balance and date, and the page shows how old it is. It reminds them monthly. *(default)*
- Never guess a balance. "Could not be read" is shown as that, with the time of the last good reading.
- Save one reading per tool per day, so the page can show a trend.
- Count Serper and Firecrawl calls by module through one shared wrapper, so usage can be explained.
- Balance checks must be free calls and must never expose a key to the browser.

### 4.2 Alerts

By bell and email to the person who tops up that tool, plus a backup. Each alert is sent once, and again only after a top-up or new cycle.

| Alert *(default levels, changeable)* | When |
|---|---|
| Low | Less than 14 days left at the current rate, or below a set number |
| Urgent | Less than 3 days left, or a job paused because credits ran out |
| Renewal | 30 days before a contract or credits expire |
| Cannot read | No successful reading for 2 days |

Keep the existing Apollo and Lusha warnings, moved onto this page. **Set up first:** ZeroBounce, because it checks every email alone until the MillionVerifier key is added.

---

## 5. Approved speakers to DRT

In Speaker Proposals (`/admin/events/[id]/stakeholders/speaker-proposals/[batchId]`):

- When at least one speaker has a client decision of **approved** (`speaker_proposal_decisions`), the owner sees **Send approved speakers to DRT**, with the number not yet sent.
- It creates one Smart Data request: purpose speaker, this event, its Speaker Target, and each speaker's name, company, title, country and LinkedIn link.
- The client has already approved the list, so list approval is skipped if the estimate is under the normal limit. Final approval stays with the producer.
- HubSpot and our records are checked first, so speakers we already know cost nothing.
- Pressing it again sends only speakers approved since. Nobody is sent twice.
- Each card shows its state to the producer: Not sent, With DRT, Contact details ready, Not found. Email and phone appear to the producer only. **They must never be in the client's view**, so do not store them in `card`.
- A speaker rejected later is taken out of the request if work has not started; otherwise DRT is told.
- Events that do not use client approval are not covered in this phase.

**Fix first:** the "All speakers actioned" notice in `app/lib/proposals/review.ts` has "Dubai Police" written into the text. Use the event's client name, or "The client" if there is none. Check the rest of the module for the same mistake.

---

## 6. New tables *(default)*

| Table | Holds |
|---|---|
| `ld_fields` | Managed HubSpot fields, whether editable, last checked |
| `ld_field_values` | Values: internal value, label, L1 parent for L2, active, HubSpot state |
| `ld_field_backups` | The list before every write |
| `ld_event_targets` | Event or umbrella + role → value |
| `ld_contact_targets` | Contact + value + event, main or extra, who, when |
| `tool_accounts`, `tool_balances` | Tool owner, renewal, alert levels; daily readings |

`ld_lookups.event_id` already exists; start filling it. Move `ld_categories` into `ld_field_values` without breaking requests in progress.

---

## 7. Build order

Stop after each release for Madhu's yes.

**Release A: safety and visibility.** Credits page and alerts, ZeroBounce first. Fix the "Dubai Police" text. Read-only report on HubSpot fields (2.2 and 3.1).

**Release B: fields and values.** The page, the import, the safe writer, the nightly check, countries, event links.

**Release C: tags everywhere.** Lookup and request changes, targets sent to HubSpot, speakers to DRT.

**Release D: automatic sending from Lookup.** Built and tested, switched on by Madhu. It comes last because it writes to HubSpot without a person checking.

**Before staff use Release C:** complete the first real HubSpot send, still outstanding from phase 1, with up to 5 contacts Madhu names. Include a target field in that test.

---

## 8. How we'll know it works

### Release A
- [ ] Every tool shows a real balance, a dated manual entry, or "could not be read".
- [ ] Forcing a low level sends one alert, not repeated ones.
- [ ] No API key appears in any browser response.

### Release B
- [ ] After import, value counts match HubSpot for every managed field.
- [ ] The three missing L2 values are added and **every other value is still there**, by count and by internal value.
- [ ] A simulated short list is refused. After a failed write, missing values are put back without losing newer ones.
- [ ] A value added directly in HubSpot appears the next day and is not lost by our next write.
- [ ] Retiring a value leaves it on the contacts that have it.

### Release C
- [ ] A Delegate Sales user cannot look anyone up without an event, and sees only Delegate Target.
- [ ] The server refuses a lookup or request without a target, even if the page is bypassed.
- [ ] Tagging one person for two events writes both values and keeps the older ones.
- [ ] A contact sent to HubSpot appears in an existing marketing list built on that target.
- [ ] Two editions of the same event share one target value, and the edition is still known.
- [ ] Sending approved speakers twice creates no duplicates. The client's page contains no email or phone.

### Release D
- [ ] A complete lead reaches HubSpot once. An incomplete one appears in "To finish" with the reason.
- [ ] An unsubscribed person is not sent.
- [ ] The kill switch stops sending at once, and nothing is lost.

---

## 9. Madhu's decisions

| Topic | Decision |
|---|---|
| Values are edited in | EventPilot, then sent to HubSpot |
| Target values | One per series and city, not per year |
| Event and target | Compulsory for every lookup and request |
| What people see | Only their team's target field |
| Several events in one lookup | Allowed |
| Lookup leads | Go to HubSpot automatically |
| Phones | Not needed for first contact |
| Who gets an inquiry | Decided by hand by the commercial team, for now |
| Commercial Lead | Same as Commercial Director |
| Target audience plan (2B) | Marketing Manager proposes; Commercial Director and Producer approve; the client also approves for managed events |

**Settled when the build reaches them:** the HubSpot field report (Release A), the first value-list write (Release B), the HubSpot contact limit (Release D).
