// Single source of truth for "what per-event, gate-able items exist" —
// read by the Access UI (app/admin/access/RolesTab.tsx) to
// render module/item checkboxes when authoring a role, and used to
// validate access_role_permissions.permission_key at write time. A plain
// TypeScript constant, not a DB table — permission_key isn't FK'd, deliberately,
// same "single source of truth in code" pattern already used by ./modules.tsx
// for module keys. Must stay importable from client components (no
// supabaseAdmin/server-only imports here), same constraint as modules.tsx.
//
// Module keys reuse the exact strings modules.tsx already uses as
// moduleAccessKey ('sae', 'website-builder', 'market-intel', 'brand-studio',
// 'commercial') rather than inventing a parallel naming scheme.

export type AccessItem = {
  key: string          // dot-namespaced: '<module>.<area>.<action>'
  label: string
  description?: string
  // Whether a real enforcement check exists for this key yet. Unenforced
  // items still render in the Roles editor (so a role's full intended shape
  // can be defined today) but are inert — the UI shows a "not yet enforced"
  // hint rather than implying a guarantee nothing backs yet.
  enforced: boolean
}
export type AccessModule = { key: string; label: string; items: AccessItem[] }

export const ACCESS_REGISTRY: AccessModule[] = [
  {
    key: 'sae', label: 'Stakeholder Hub / Announcement Engine',
    items: [
      { key: 'sae.stakeholders.view',      label: 'View speakers, sponsors & partners',              enforced: true },
      { key: 'sae.stakeholders.edit',      label: 'Add / edit speaker & partner records',            enforced: true },
      { key: 'sae.stakeholders.delete',    label: 'Delete / archive records',                        enforced: true },
      { key: 'sae.submissions.view',       label: 'View the Submissions Inbox',                      enforced: true },
      { key: 'sae.submissions.process',    label: 'Process a submission into a stakeholder record',  enforced: true },
      { key: 'sae.submissions.reject',     label: 'Reject a submission',                             enforced: true },
      { key: 'sae.approvals.approve',      label: 'Approve a record for announcement',               enforced: true },
      { key: 'sae.emails.send_bulk',       label: 'Send one email to more than 50 people (Emails)',    enforced: true },
      { key: 'sae.announcements.generate', label: 'Generate announcement creatives',                 enforced: false },
      // Deliberately distinct from sae.approvals.approve above — that one
      // gates approving a STAKEHOLDER RECORD's data as ready for SAE to
      // generate from; these two gate approving/publishing the generated
      // ANNOUNCEMENT (creative + post copy) itself, a later, separate step
      // in the pipeline (2026-08-16, publishing/scheduling UI build-out).
      { key: 'sae.announcements.approve',  label: 'Approve an announcement for scheduling/publishing', enforced: true },
      { key: 'sae.announcements.publish',  label: 'Schedule or post announcements directly, without requiring approval', enforced: true },
      // Extension points for later phases (email templates / invite workflow)
      // — keys exist now so a Producer role can be pre-provisioned with
      // them; no route enforces them yet.
      // Speaker Badges (2026-10-02) — bulk print badges for an event's confirmed speakers. view = see batches and
      // previews; manage = create/edit/render a batch; approve = approve a batch for print and generate/download the
      // real print PDF (deliberately separate: the person who adjusts badges isn't necessarily who releases to the vendor).
      // Session Videos (2026-11-16): upload a session recording, name the voices, review and approve the title, description, chapters and tags. Nothing is published from here.
      { key: 'sae.videos.manage',          label: 'Upload and prepare session videos (transcript, title, description)', enforced: true },
      { key: 'sae.badges.view',            label: 'View speaker badge batches',                      enforced: true },
      { key: 'sae.badges.manage',          label: 'Create and edit speaker badge batches',           enforced: true },
      { key: 'sae.badges.approve',         label: 'Approve badges for print and download the print file', enforced: true },
      // Speaker Mementos (2026-10-21) — the photo hand-off to the memento vendor. view = see the Mementos list, batches and
      // each speaker's status; manage = name a batch, pick speakers, create / edit / push it to Ops, record "shared before".
      { key: 'sae.mementos.view',          label: 'View speaker memento batches and status',         enforced: true },
      { key: 'sae.mementos.manage',        label: 'Create memento batches and push them to Ops',     enforced: true },
      { key: 'sae.invites.send',           label: 'Send speaker/stakeholder invite emails',          enforced: true },
      { key: 'sae.forms.manage',           label: 'Customize onboarding form fields',                enforced: true },
      // Sensitive Documents (2026-09-04) — Passport/National ID, stored
      // natively (see app/lib/events/sensitive-storage.ts). Superseded the
      // old "producer's own Drive" model (sae.secure_documents.manage +
      // the HubSpot secure_document mapping type + event_secure_folders —
      // removed 2026-09-10, never used in practice; see the Communications
      // tab work in HANDOFF.md for context). Deliberately kept to individual staff assignment
      // only, per Madhu — this is not meant to be granted department/team-
      // wide the way some other roles are; whoever assigns it picks named
      // people one at a time via this same Assignments tab (it has no
      // bulk/department-grant option to begin with, so this is enforced by
      // the tool's own shape, not a special-cased rule here).
      { key: 'sae.sensitive_documents.view',   label: 'View Passport / National ID documents',                       enforced: true },
      { key: 'sae.sensitive_documents.manage', label: 'Upload, replace or delete Passport / National ID documents',  enforced: true },
      { key: 'sae.messaging.use',          label: 'Use the Messaging module for this event',         enforced: false },
      // Reference Documents (2026-09-10) — uploading a document to an
      // UMBRELLA event changes every child event's effective document set
      // at once, so it's gated behind this higher permission rather than
      // sae.forms.manage; a regular (non-umbrella) event's own documents
      // still only need sae.forms.manage. See app/api/events/stakeholders/
      // messaging/route.ts POST.
      { key: 'sae.messaging.umbrella_manage', label: 'Upload/manage reference documents on an umbrella event (affects every child event)', enforced: true },
      // Integrations (2026-09-05) — the new consolidated per-event page for
      // KonfHub/HubSpot/Postiz/Client Approval Contact config, replacing
      // the scattered inline-edit panels and the Website Builder's own
      // "KonfHub Integration" card. Delegatable the same way Producer and
      // Sensitive Documents are — admins today, a named person tomorrow.
      // SAE setup approval (2026-10-15) — approving an event's setup (fixed lines, reference documents, rules) before generation is
      // allowed. Deliberately admin-only: the approve route checks the platform-admin session, not this key, so it is granted to
      // nobody; it exists so the Access screen documents the rule.
      { key: 'sae.setup.approve',          label: 'Approve an event’s SAE setup (platform admins only — not delegatable)', enforced: true },
      { key: 'sae.integrations.manage',    label: 'Manage KonfHub/HubSpot/social channel integration settings for this event', enforced: true },
      // Agenda Builder (2026-09-15) — the new track/session editor with a
      // real speaker-picker, replacing the old free-text event_agenda tab.
      // Separate key from sae.integrations.manage: that one gates the
      // KonfHub *structure* fetch/reconcile card on the Integrations page,
      // this one gates actually authoring session content.
      { key: 'sae.agenda.manage',          label: 'Edit the event Agenda (tracks, sessions, speaker assignments)', enforced: true },
      // Unifies the Creative Templates Admin Console (layer/variant editor,
      // deliberately narrow — branding team) into this same per-event
      // permission-key system (2026-08-16) — previously gated separately
      // through the older, global 2-tier module_access table's 'admin'
      // tier (app/lib/access/module-access.ts). See
      // app/admin/events/[id]/creative-templates/admin/layout.tsx.
      { key: 'sae.admin.access',           label: 'Admin Console — everything (all areas below)', enforced: true },
      // The console split into areas (2026-10-26) so one team can be given just its own part: the on-site marketing managers
      // only need Stage Speaker Pic. 'sae.admin.access' above still means all of them, so existing roles are unchanged.
      { key: 'sae.admin.variants',         label: 'Admin Console › Variants — build and edit creative variants (layer stacks)', enforced: true },
      { key: 'sae.admin.stage_screens',    label: 'Admin Console › Stage Speaker Pic — how the stage-screen graphics look (panel, fonts, sizes, background)', enforced: true },
      { key: 'sae.admin.access_control',   label: 'Admin Console › Access Control — who has access to this tool', enforced: true },
      // Stage Screens (Stakeholder Hub): the per-session graphics for the LED stage screens and the AV download links.
      // Separate from sae.stakeholders.* so an on-site marketing manager can run the screens without being able to edit speaker records.
      { key: 'sae.screens.view',           label: 'Stage Screens — view the screens and AV links', enforced: true },
      { key: 'sae.screens.manage',         label: 'Stage Screens — generate screens, edit text for a session, manage AV links', enforced: true },
      // Show Caller (2026-10-31): the live run-of-show sheet for the person calling the show (MC, screen, mic, lights, seats, actual times).
      // The show caller themself uses a private link; these keys are for the producers who open the sheet in EventPilot and make that link.
      { key: 'sae.showcall.view',          label: 'Show Caller — open the live sheet and download it', enforced: true },
      { key: 'sae.showcall.manage',        label: 'Show Caller — edit the sheet, add rows, manage the show caller link', enforced: true },
      // PR Content Studio (2026-09-17) — press release research-chat +
      // generate + versioned drafts. Mirrors the sae.announcements.* split:
      // .generate covers research + drafting, .approve gates moving a draft
      // to 'approved' — deliberately separate so a PR Team role can hold
      // one without the other. .view gates just opening the workspace,
      // same base-entry pattern as website-builder.view / market-intel.view.
      { key: 'sae.content_studio.press_release.view',     label: 'View the Press Release workspace for this event',        enforced: true },
      { key: 'sae.content_studio.press_release.generate', label: 'Research and generate press release drafts',             enforced: true },
      { key: 'sae.content_studio.press_release.approve',  label: 'Approve a press release draft',                          enforced: true },
    ],
  },
  {
    key: 'website-builder', label: 'Website Builder',
    items: [
      // 2026-08-16 (Phase 3): flipped enforced true — layout now checks
      // hasEventPermission instead of the global tool_grants.website_builder
      // flag. See app/admin/events/[id]/website/layout.tsx.
      { key: 'website-builder.view',    label: 'View the site builder',        enforced: true },
      { key: 'website-builder.edit',    label: 'Edit sections & content',      enforced: true },
      { key: 'website-builder.publish', label: 'Publish live / manage domain', enforced: true },
    ],
  },
  {
    key: 'brand-studio', label: 'Brand Studio',
    items: [
      // 2026-08-16 (Phase 3): see app/admin/events/[id]/brand/layout.tsx.
      { key: 'brand-studio.view', label: 'View brand assets',                  enforced: true },
      { key: 'brand-studio.edit', label: 'Upload brand doc / generate assets', enforced: true },
    ],
  },
  {
    key: 'market-intel', label: 'Market Intelligence',
    items: [
      // 2026-08-16 (Phase 3): see app/admin/events/[id]/market-intel/layout.tsx.
      { key: 'market-intel.view', label: 'View market intelligence reports', enforced: true },
      { key: 'market-intel.edit', label: 'Generate / edit reports',          enforced: true },
    ],
  },
  {
    // Operations Hub (2026-09-24) — per-event ops tooling. First tool is
    // speaker licence procurement (Phase 2/3); Phase 1 is the shared Vendor
    // Directory. Ops staff who also need to see Passport/National ID files
    // hold sae.sensitive_documents.view alongside these (granted the same
    // individual-assignment way, per that module's own rule).
    key: 'ops', label: 'Operations',
    items: [
      { key: 'ops.view',           label: 'Open the Operations workspace for this event',                 enforced: true },
      { key: 'ops.vendors.manage', label: 'Add / edit vendors and their contacts, assign vendors to this event', enforced: true },
      { key: 'ops.licenses.view',   label: 'View the Speaker Licences list and batches',                enforced: true },
      { key: 'ops.licenses.manage', label: 'Create, send, extend, revoke and reopen licence batches; upload licences',                         enforced: true },
      // Badge Printing (2026-10-02): the Ops section that reviews an approved speaker-badge print file, sends it to the
      // print vendor and sees it confirmed printed. A person ASSIGNED to the section (Ops > Access) gets access without
      // holding these keys — see app/lib/ops/section-access.ts.
      { key: 'ops.badges.view',     label: 'View the Badge Printing list and print batches',            enforced: true },
      { key: 'ops.badges.manage',   label: 'Review badge print files, send them to the print vendor, revoke or resend',                        enforced: true },
      // Mementos (2026-10-20): the Ops section that receives a producer's batch of speakers' Cleaned Photos, sends it to the memento
      // vendor and sees it confirmed. Assignment (Ops > Access) works without these keys, like Badge Printing.
      { key: 'ops.mementos.view',   label: 'View the Mementos list and batches',                         enforced: true },
      { key: 'ops.mementos.manage', label: 'Review memento batches, send them to the memento vendor, revoke or resend', enforced: true },
      // Booth Artwork (2026-12-30): exhibitors send booth artwork through a private link per booth. Assignment (Ops > Access) works without these keys.
      { key: 'ops.booths.view',     label: 'View exhibitor booths and download their artwork',           enforced: true },
      { key: 'ops.booths.manage',   label: 'Add booths, share upload links, approve artwork or ask for changes', enforced: true },
      // Speaker Doc Request (2026-10-12): Ops sees every confirmed speaker's Passport / National ID STATUS (never the files — that stays
      // sae.sensitive_documents.view) and reminds the producer from the assigned Ops person's own mailbox.
      { key: 'ops.speakers.view',   label: 'See confirmed speakers and their Passport / National ID status',  enforced: true },
      { key: 'ops.speakers.manage', label: 'Send document reminders to producers',                           enforced: true },
      // Who handles what: assigning ops staff to sections (Speaker Licences, Badge Printing …). For the Ops Lead / Project Manager / Coordinator.
      { key: 'ops.access.manage',   label: 'Assign operations staff to Operations sections',           enforced: true },
      // Vendor Portal accounts (2026-09-25): creating vendor logins, sending
      // invite/reset links, disabling accounts. Deliberately its own key —
      // it controls who from OUTSIDE Trescon can reach the portal at all.
      // Real event days (2026-09-25) — drive when Passport/National ID documents are auto-deleted.
      { key: 'ops.event_days.manage', label: 'Set the real event days (drives when Passport / National ID documents are deleted)', enforced: true },
      { key: 'ops.vendor_accounts.manage', label: 'Create and manage Vendor Portal logins (invite, reset link, disable)', enforced: true },
    ],
  },
  {
    // PR & Media (2026-10-21): the event's PR person sees which speakers are open to media interviews and when, assigns PR contacts and sets the
    // event days/hours the speaker form offers. Asking speakers is done from the Stakeholder Hub (sae.stakeholders.edit). A person ASSIGNED as the
    // event's PR contact gets in without these keys.
    key: 'pr', label: 'PR & Media',
    items: [
      { key: 'pr.view',   label: 'See media interview requests and answers', enforced: true },
      { key: 'pr.manage', label: 'Assign PR contacts, set media days and hours, send reminders, keep PR notes', enforced: true },
    ],
  },
  {
    key: 'commercial', label: 'Commercial P&L',
    items: [
      { key: 'commercial.view',    label: 'View budget, deals & expenses', enforced: false },
      { key: 'commercial.edit',    label: 'Add / edit deals & expenses',   enforced: false },
      { key: 'commercial.approve', label: 'Approve budget allocations',    enforced: false },
    ],
  },
  {
    key: 'overview', label: 'Event Overview & Team',
    items: [
      { key: 'overview.view', label: 'View event overview & checklist', enforced: false },
      { key: 'overview.edit', label: 'Edit event details & team roster', enforced: false },
    ],
  },
  // Platform-wide items — genuinely not event-scoped (no event context at
  // all), unlike every module above. Checked via hasPlatformPermission()
  // (app/lib/access/event-access.ts), not hasEventPermission() — it looks
  // across ALL of a staffer's role assignments regardless of event_id
  // (event-scoped or global), since a platform tool like this doesn't
  // vary by which event happened to trigger the grant. This lets the
  // same HRMS role_type → access-role auto-mapping (Phase 2) reach a
  // genuinely platform-wide permission even though every auto-grant it
  // writes is tied to a real event_id (whichever event the person is
  // allocated to in Staff Portal) — see app/admin/branding/fonts/
  // layout.tsx, 2026-08-16.
  {
    key: 'platform', label: 'Platform Administration',
    items: [
      { key: 'platform.branding.manage', label: 'Manage brand fonts (Font Library)', enforced: true },
      { key: 'platform.content.manage', label: 'Edit Brand & Content: Content pages (style guide, company profile)', enforced: true },
    ],
  },
]

// Also accepts wildcard keys ('<module>.*', or a future deeper
// '<module>.<area>.*' once a module grows that structure) — see
// app/lib/access/permission-match.ts for how these are matched at
// permission-check time. A wildcard validates if its prefix names a real
// module, or is an ancestor of at least one real item key.
export function isKnownPermissionKey(key: string): boolean {
  if (key.endsWith('.*')) {
    const prefix = key.slice(0, -2)
    return ACCESS_REGISTRY.some(m => m.key === prefix || m.items.some(i => i.key.startsWith(`${prefix}.`)))
  }
  return ACCESS_REGISTRY.some(m => m.items.some(i => i.key === key))
}
