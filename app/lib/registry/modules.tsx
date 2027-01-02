import { sectionBySlug } from '@/app/components/websites/sections'
import type { ReactNode } from 'react'

/*
  Single source of truth for "what modules/tools exist in EventPilot."
  Ported 1:1 from app/components/PlatformMenu.tsx's buildSections() and
  app/admin/toolkit/page.tsx's TOOLS array — same copy, same icons, same
  visibility rules as before. This file is imported directly by client
  components (PlatformMenu, the Toolkit hub) for rendering, so it must
  never import anything server-only (no supabaseAdmin, no service-role
  client) — access CHECKING logic lives in ./access.ts instead.

  A few modules are shown under different titles/gating depending on which
  surface renders them today (e.g. /hr is "HR Admin", admin-only, in
  PlatformMenu, but "HR Portal", grant-or-admin, in the Toolkit hub) — that
  divergence already existed before this registry; it's preserved via the
  optional per-surface overrides below rather than silently picked one way.
*/

export type ModuleAccess =
  | { kind: 'always' }                                        // any authenticated user
  | { kind: 'admin_only'; grantKey?: string; moduleAccessKey?: string }
  | { kind: 'module_access'; moduleKey: string; minTier: 'user' | 'admin' }
  | { kind: 'tool_grant'; grantKey: string | null; moduleAccessKey?: string; orWebsiteApprover?: true }
    // null grantKey = admin-only, no grant key (matches TOOL_GRANT_KEY convention).
    // moduleAccessKey, when set, is the module_access.module_key this tool ALSO
    // accepts as sufficient for entry — i.e. granting someone a tier (user or
    // admin) via this tool's own Settings→Access tab is enough to get in, not
    // just the People-module tool_grants toggle. Not always equal to `key`
    // (docuhub's module_access rows use 'dochub', a pre-existing DB naming
    // mismatch) — set explicitly per module, never derived from `key`.
    // orWebsiteApprover: anyone who approves at least one website gets in too (website_admin_approvers), and no longer when the last one ends.
    // Only for the Websites entries; what a person may do on a website is decided per website by websiteRole().
  | { kind: 'role_or_admin'; roles: string[] }                 // e.g. hr access_roles
  | { kind: 'dept_or_admin'; dept: string; grantKey?: string }  // e.g. Marketing dept
  | { kind: 'role_or_dept_or_admin'; roles: string[]; dept: string; grantKey?: string }  // e.g. finance role OR Finance dept OR admin
  | { kind: 'role_or_dept_not_admin'; roles: string[]; dept: string } // same, but admins see a separate Administration-section tile instead
  | { kind: 'has_reports_or_admin' }
  | { kind: 'smart_data'; need: 'lookup' | 'request' | 'drt' | 'lead' | 'link' }              // its own roles table (ld_roles), see app/lib/smart-data/access.ts
  | { kind: 'event_permission'; permissionKey: string }
    // Per-event RBAC (event_access_assignments / access_role_permissions,
    // see app/lib/access/event-access.ts). Requires an eventId at check
    // time — checkAccess() callers that can't supply one (e.g. a surface
    // resolving keys with no event in context) should treat this kind as
    // "not resolvable there" rather than false. 2026-08-17: introduced so
    // event-scoped tools have a path off the legacy tool_grant kind onto
    // the same system that already gates the workspace hub and SAE — see
    // that migration's own history in creative-templates/layout.tsx.
    // Adopted per-tool, independently; a tool staying on 'tool_grant' for
    // now is not a bug, just not yet migrated.
    // permissionKey ending '.*' (e.g. 'sae.*') means "any permission under
    // this module prefix" (checked via hasAnyModulePermission) rather than
    // one exact leaf key (hasEventPermission) — use this for a module-wide
    // gate whose real check is itself "any permission in this module,"
    // not a single named permission.
  // `grantKey`, where present on admin_only / dept_or_admin / role_or_dept_or_admin,
  // is purely ADDITIVE — a tool_grants.<key> === true (or, once wired, a
  // module_access row) grants entry on TOP OF the existing role/dept/admin
  // condition, never replacing or narrowing it. Lets the People-module
  // "Tool Permissions" drawer (or a tool's own Settings→Access tab) grant a
  // specific person access without changing their role or department.

export type ModuleHrefCtx = { staffId?: string; eventId?: string; umbrellaId?: string; siteId?: string; section?: string }

// Closed union, deliberately not `string` — only these five sections exist
// in the new persistent sidebar as of 2026-08-17. Adding a 6th (e.g.
// un-parking Finance once Staff Portal absorbs it) is a one-line type edit
// that immediately makes every switch/case over SidebarSection fail to
// typecheck until it's handled — that's the actual enforcement mechanism,
// not a comment asking someone to remember.
export type SidebarSection = 'home' | 'events' | 'pilots' | 'admin' | 'toolkit' | 'brand'

type Feature = { icon: string; label: string; detail: string }

export type ModuleDef = {
  key: string
  label: string
  description: string
  icon: ReactNode
  color: string
  href: string | ((ctx: ModuleHrefCtx) => string)
  needsEvent?: boolean
  access: ModuleAccess

  platformMenu?: {
    section: string
    label?: string
    description?: string
    color?: string
    access?: ModuleAccess
  }
  toolkitHub?: {
    category: string
    badge: string
    features?: Feature[]
    label?: string
    description?: string
    color?: string
    /** The Toolkit hub's original tool id, when it differs from `key` (e.g. 'hr' here vs legacy 'hr-portal') —
     *  ResumeSidebar's draft-resume feature matches saved drafts against this exact legacy id, so it must be
     *  preserved rather than silently changed to the registry key. */
    legacyId?: string
    access?: ModuleAccess
  }

  /**
   * Override for AppShellNav's own page-badge rendering, when it differs
   * from the PlatformMenu tile appearance (top-level icon/color/label).
   * This genuinely happens in the pre-existing code — e.g. Chat's own nav
   * badge is a teal chat-bubble (MOD_TRESCI) while its "Talk to Pilot"
   * PlatformMenu tile is a purple bolt; KB's page badge is grey while its
   * menu tile is teal-blue. Falls back to the top-level fields if omitted.
   */
  pageBadge?: {
    icon?: ReactNode
    color?: string
    label?: string
  }

  /**
   * Breadcrumb derivation hints — only needed for the handful of entries
   * whose `href` is a ctx-function AND whose PATH (not just querystring)
   * varies at runtime, e.g. event-scoped tools. Most ctx-function entries
   * (dashboard, messages, etc.) only vary the querystring, so plain
   * pathname-prefix matching against `href({})` already works for those —
   * see app/lib/nav/breadcrumbs.ts.
   */
  /** Path template with `:param` placeholders, matched against the current
   *  pathname segment-by-segment (e.g. '/admin/events/:eventId/website'). */
  /** Opt-in: the crumb's name from the address, for one registered page that serves several named tools (/admin/websites/<id>/seo -> "SEO"). */
  crumbLabel?: (params: Record<string, string>) => string | undefined
  breadcrumbPattern?: string
  /** Registry key of this entry's breadcrumb ancestor — a single explicit
   *  hop, used when the pattern's own path can't be prefix-matched to find
   *  one automatically. */
  breadcrumbParent?: string

  /**
   * Persistent sidebar placement (2026-08-17). Absent = does NOT render in
   * the new sidebar — this is the entire "parked module" mechanism (HR
   * Portal, Finance Portal, Timesheets, Commercial P&L, Smart Data, etc.
   * simply never get this tag). Deliberately a SEPARATE field from
   * breadcrumbParent, which answers "how did the user get to this page" —
   * this answers "where does this entry's own tree node live," and the two
   * can legitimately differ. `parent`, when set, must be another entry's
   * `key` that itself carries a `sidebar` tag in the SAME section.
   */
  sidebar?: {
    section: SidebarSection
    parent?: string
    /** Sub-heading the entry sits under inside its section (Brand & Content: 'Brand' | 'Content'). */
    group?: string
    order?: number
    /** Sidebar-specific label/icon override — falls back to the top-level
     *  fields when omitted, same convention as pageBadge above. */
    label?: string
    icon?: ReactNode
  }
}

/* ── Shared icons (kept identical to PlatformMenu.tsx / NavBar.tsx) ── */
const I = {
  dashboard: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>,
  library: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>,
  message: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>,
  bolt: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>,
  doc: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>,
  docLines: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>,
  people: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>,
  clock: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>,
  grid: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>,
  bank: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>,
  pen: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>,
  check: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>,
  boat: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>,
  target: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>,
  layers: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>,
  gear: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>,
  wrench: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>,
  browser: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M9 21V9"/></svg>,
}

/** Brand colour of the Marketing area (Email Senders + Domains); the shared left-panel shell reads it from here. */
export const MARKETING_COLOR = '#0291DB'
/** Same for the Websites area. */
export const WEBSITES_COLOR = '#009C89'
/** Same for Keys & Credentials. */
export const KEYS_COLOR = MARKETING_COLOR

export function getModuleRegistry(): ModuleDef[] {
  return [
    /* ── Learning ── */
    {
      key: 'dashboard', label: 'My Dashboard',
      description: 'Your starting point — jump straight into the modules you use most',
      icon: I.dashboard, color: '#009D8D',
      href: '/dashboard',
      access: { kind: 'always' },
      platformMenu: { section: 'Learning' },
      sidebar: { section: 'home', order: 1 },
    },
    {
      key: 'my-learning', label: 'My Learning',
      description: 'Your AI Readiness Score, learning track, and recommended courses',
      icon: I.dashboard, color: '#009D8D',
      href: ctx => ctx.staffId ? `/learning?id=${ctx.staffId}` : '/learning',
      access: { kind: 'always' },
      sidebar: { section: 'home', order: 1.5 },
    },
    {
      key: 'course-library', label: 'Course Library',
      description: 'Browse all published courses across every tier and department',
      icon: I.library, color: '#5A9E00',
      href: ctx => ctx.staffId ? `/dashboard/library?id=${ctx.staffId}` : '/dashboard/library',
      access: { kind: 'always' },
      platformMenu: { section: 'Learning' },
      sidebar: { section: 'home', order: 2 },
    },
    {
      key: 'ai-community', label: 'AI Community',
      description: 'Share prompts, use cases, and automation ideas with your team',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>,
      color: '#F15516',
      href: ctx => ctx.staffId ? `/community?id=${ctx.staffId}` : '/community',
      access: { kind: 'always' },
      platformMenu: { section: 'Learning' },
      sidebar: { section: 'home', order: 3 },
    },
    {
      key: 'pilot-ai', label: 'Talk to Pilot',
      description: 'AI assistant for learning questions and course guidance',
      icon: I.bolt, color: '#A478FF',
      href: '/chat',
      access: { kind: 'always' },
      platformMenu: { section: 'Learning' },
      // /chat's own nav badge (MOD_TRESCI) is a teal chat-bubble, not this
      // tile's purple bolt — a genuine pre-existing divergence, not a bug.
      pageBadge: { icon: I.message, color: '#00A5A3', label: 'Pilot AI' },
      sidebar: { section: 'home', order: 5 },
    },

    /* ── Team & Organisation ── */
    {
      key: 'my-hr', label: 'My HR',
      description: 'Leave requests, attendance, event assignments and your HR records',
      icon: I.people, color: '#EC4899',
      href: '/my-hr',
      access: { kind: 'always' },
      platformMenu: { section: 'Team & Organisation' },
      // /my-hr's own nav badge uses MOD_PEOPLE (green), not this tile's pink.
      pageBadge: { color: '#5A9E00', label: 'People & Org' },
      sidebar: { section: 'home', order: 7 },
    },
    {
      key: 'timesheets', label: 'Timesheets',
      description: 'Log daily hours per event or project, view weekly summaries and approvals',
      icon: I.clock, color: '#0291DB',
      href: '/timesheets',
      access: { kind: 'always' },
      platformMenu: { section: 'Team & Organisation' },
      toolkitHub: {
        category: 'Operations', badge: 'Operations',
        description: 'Staff log daily hours per event or project. Managers approve submissions. Approved hours automatically calculate staff cost per event and feed into the Commercial P&L.',
        features: [
          { icon: '◷', label: 'Daily time logging', detail: 'Staff log hours by event, project, or internal task — with notes' },
          { icon: '◉', label: 'Manager approval', detail: 'Managers review and approve/reject team timesheets weekly' },
          { icon: '▰', label: 'Utilisation tracking', detail: 'See billable vs internal vs bench time per staff and department' },
          { icon: '◈', label: 'P&L integration', detail: 'Approved hours x salary rate = staff cost per event, auto-fed to Commercial P&L' },
        ],
      },
    },
    {
      key: 'team-dashboard', label: 'Team Dashboard',
      description: 'AIRS overview, completion rates, and progress for your direct team',
      icon: I.people, color: '#A172F2',
      href: ctx => ctx.staffId ? `/team?manager_id=${ctx.staffId}&staff_id=${ctx.staffId}` : '/team',
      access: { kind: 'has_reports_or_admin' },
      platformMenu: { section: 'Team & Organisation' },
      // /team's own nav badge uses MOD_PEOPLE (green), not this tile's purple.
      pageBadge: { color: '#5A9E00', label: 'People & Org' },
      sidebar: { section: 'home', order: 8 },
    },
    {
      key: 'hr', label: 'HR Portal',
      description: 'Complete human resources management — staff directory, recruitment pipeline with AI screening, leave management, attendance tracking, onboarding/offboarding workflows, and HR alerts.',
      icon: I.grid, color: '#A172F2',
      href: '/hr',
      access: { kind: 'admin_only' },
      // PlatformMenu only ever showed this to admins ("HR Admin"); the
      // Toolkit hub shows it to admins OR anyone with the hr_portal grant.
      // Both preserved as-is rather than silently unified.
      platformMenu: { section: 'Team & Organisation', label: 'HR Admin', description: 'Leave approvals, onboarding, offboarding and org management', color: '#E95391' },
      toolkitHub: {
        category: 'Operations', badge: 'Operations', legacyId: 'hr-portal', access: { kind: 'tool_grant', grantKey: 'hr_portal', moduleAccessKey: 'hr' },
        features: [
          { icon: '◉', label: 'Staff directory & profiles', detail: 'Full employee profiles with 11 tabs — attendance, salary, documents, assets, performance' },
          { icon: '⊞', label: 'Recruitment pipeline', detail: 'Job requisitions, AI-scored applications, structured interviews, automated hire-to-onboard' },
          { icon: '◷', label: 'Leave & attendance', detail: 'Leave requests with approval, daily attendance tracking, WFH monitoring' },
          { icon: '≡', label: 'Onboarding & offboarding', detail: 'Template-based checklists, 30-day plans, exit management with knowledge transfer' },
        ],
      },
    },

    /* ── Finance ── */
    {
      key: 'finance', label: 'Finance Portal',
      description: 'Payment requests, approvals, payment runs and subscriptions',
      icon: I.bank, color: '#3D8EEA',
      href: '/finance',
      // Every signed-in staff member can raise a payment request; what else they see depends on their Finance Portal role.
      access: { kind: 'always' },
      platformMenu: { section: 'Finance' },
      toolkitHub: {
        category: 'Finance', badge: 'Finance', legacyId: 'finance-portal', access: { kind: 'always' },
        description: 'One place for payment requests, approvals, the Wednesday payment run, subscriptions and spend reports. (Being rebuilt; salary and payroll are now in the restricted HR area.)',
        features: [
          { icon: '◉', label: 'Payment requests', detail: 'Raise vendor payments, reimbursements and upcoming-payment notices' },
          { icon: '⊞', label: 'Approvals and payment runs', detail: 'Internal, finance and Board approval, then the weekly Wednesday run' },
          { icon: '▣', label: 'Subscriptions and reports', detail: 'Renewals raised ahead of the charge; upcoming payments and pending approvals' },
        ],
      },
    },

    /* ── Content & Marketing ── */
    {
      key: 'content', label: 'Content Hub',
      description: 'Create and manage social media campaigns across all events',
      icon: I.pen, color: '#A78BFA',
      href: '/content',
      access: { kind: 'dept_or_admin', dept: 'Marketing' },
      platformMenu: { section: 'Content & Marketing' },
      toolkitHub: {
        category: 'Data', badge: 'Marketing', label: 'Content Engine', color: '#F59E0B', legacyId: 'outreach', access: { kind: 'tool_grant', grantKey: 'content', moduleAccessKey: 'content' },
        description: 'AI-powered social media and article generation, visual content calendar, direct publishing to LinkedIn, Meta, and X — with manager approval before anything goes live.',
        features: [
          { icon: '✎', label: 'AI content generation', detail: 'Social posts + long-form articles generated from your event brief and brand voice' },
          { icon: '◷', label: 'Visual content calendar', detail: 'Drag-and-drop calendar to schedule and reschedule posts across platforms' },
          { icon: '▰', label: 'Multi-platform publishing', detail: 'Direct publish to LinkedIn, Facebook, Instagram, X — with scheduled auto-publishing' },
          { icon: '◉', label: 'Approval workflow', detail: 'Manager reviews and approves content before it goes live. Email notifications on approve/reject' },
        ],
      },
    },
    {
      key: 'content-approvals', label: 'Approval Queue',
      description: 'Review and approve posts submitted by the marketing team',
      icon: I.check, color: '#05A070',
      href: '/content?tab=approvals',
      access: { kind: 'has_reports_or_admin' },
      platformMenu: { section: 'Content & Marketing' },
    },

    /* ── Pilot Projects ──
       NOTE: PlatformMenu's original comment claimed this is "shown when user
       is in any pilot project" but the code never actually checked
       pilot_project_members — it was pushed unconditionally for every user.
       Preserved as-is (access: always) per Phase 1's port-1:1 rule; flagged
       here as a known pre-existing discrepancy, not fixed in this pass. */
    {
      key: 'my-pilots', label: 'My Pilot Projects',
      description: 'View your assigned Pilot Projects and complete your pre-build checklist',
      icon: I.layers, color: '#A172F2',
      href: '/pilots',
      access: { kind: 'always' },
      platformMenu: { section: 'Pilot Projects' },
      sidebar: { section: 'pilots', order: 1 },
    },

    /* ── Administration (PlatformMenu, admin-only) ── */
    {
      key: 'admin-pilots', label: 'Pilot Projects',
      description: 'Track all Pilot Projects — checklists, build status, responsible Pilots',
      icon: I.layers, color: '#A172F2',
      href: '/admin/pilots',
      access: { kind: 'admin_only' },
      platformMenu: { section: 'Administration' },
      sidebar: { section: 'pilots', order: 2, label: 'Manage Pilot Projects' },
    },
    {
      key: 'admin', label: 'Admin Dashboard',
      description: 'Manage staff, run imports, view org-wide AI readiness',
      icon: I.gear, color: '#5A9E00',
      href: '/admin',
      access: { kind: 'admin_only' },
      platformMenu: { section: 'Administration' },
      // The Admin Dashboard's own nav badge has always shown a 2x2-square
      // grid icon + "Platform Admin" (teal), not the gear/#3D6B00 used for
      // its PlatformMenu tile — a genuine pre-existing divergence, same
      // pattern as kb/my-hr/team-dashboard/pilot-ai above.
      pageBadge: {
        color: '#009D8D', label: 'Platform Admin',
        icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>,
      },
      sidebar: { section: 'admin', order: 1, label: 'Overview' },
    },
    {
      key: 'crm-admin', label: 'CRM Admin',
      description: 'Cross-event Contact/Company directory and property registry — the shared identity layer behind HubSpot form mapping',
      icon: I.people, color: '#009D8D',
      href: '/admin/crm',
      access: { kind: 'admin_only' },
      platformMenu: { section: 'Administration' },
      sidebar: { section: 'admin', order: 2, label: 'CRM Admin' },
    },
    // The next three entries exist purely to give the breadcrumb resolver
    // (app/lib/nav/breadcrumbs.ts) an accurate parent chain for the Access
    // & Permissions hub and its pages (2026-08-16, per Madhu: the trail
    // was showing "Admin Dashboard > Access Center" with no "People" step,
    // even though every real path there goes through the People tab).
    // 'admin-people' never renders in any menu (a plain-string href with a
    // query param doesn't prefix-match anything else, so it can't become
    // any OTHER page's "deepest" match either) — it exists solely to be
    // walked via breadcrumbParent, same "page-badge-only" pattern already
    // used by eventpilot/insights/admin-reviews above.
    {
      key: 'admin-people', label: 'People',
      description: 'Staff directory, roles, and tool access — a tab of the Admin Dashboard, not its own route.',
      icon: I.gear, color: '#12C9BD',
      href: '/admin?tab=people',
      access: { kind: 'admin_only' },
      breadcrumbParent: 'admin',
      sidebar: { section: 'admin', parent: 'admin', order: 2 },
    },
    {
      key: 'admin-review-queue', label: 'Review Queue',
      description: 'Approve or reject AI-drafted courses from Learning Lab before they publish to the library. Super-admin only.',
      icon: I.check, color: '#05A070',
      href: '/admin?tab=review',
      access: { kind: 'admin_only' },
      breadcrumbParent: 'admin',
      sidebar: { section: 'admin', parent: 'admin', order: 3 },
    },
    {
      key: 'admin-security', label: 'Security',
      description: "Login audit — today's logins/failures, currently-locked accounts, recent login activity. Super-admin only.",
      icon: I.gear, color: '#E55F5F',
      href: '/admin?tab=security',
      access: { kind: 'admin_only' },
      breadcrumbParent: 'admin',
      sidebar: { section: 'admin', parent: 'admin', order: 4 },
    },
    {
      key: 'admin-access-center', label: 'Access & Permissions',
      description: 'Index of every access-management surface — platform, per-tool, and per-event.',
      icon: I.gear, color: '#12C9BD',
      href: '/admin/access-center',
      access: { kind: 'admin_only' },
      breadcrumbParent: 'admin-people',
      sidebar: { section: 'admin', parent: 'admin', order: 5 },
    },
    {
      key: 'admin-org-wide-access', label: 'Organization-Wide Access',
      description: 'Assign a role across every event at once, and map Staff Portal role types to auto-grant access.',
      icon: I.gear, color: '#12C9BD',
      href: '/admin/access',
      access: { kind: 'admin_only' },
      breadcrumbParent: 'admin-access-center',
    },
    {
      key: 'admin-google-connection', label: 'Google Connection',
      description: 'The one shared Google account (GA4 + Search Console) used for every event\'s Site Registry. Connect/disconnect and fetch-and-select GA4 accounts or Search Console sites.',
      icon: I.gear, color: '#12C9BD',
      href: '/admin/settings/google',
      access: { kind: 'admin_only' },
      breadcrumbParent: 'admin',
      sidebar: { section: 'admin', parent: 'admin', order: 7 },
    },
    {
      key: 'signals', label: 'Signals',
      description: 'Notices from Google, Cloudflare, GitHub, HubSpot and other services, read from the shared mailbox. Most are handled automatically; the rest are assigned to the owner of their section.',
      icon: I.gear, color: '#12C9BD',
      href: '/admin/signals',
      breadcrumbPattern: '/admin/signals', breadcrumbParent: 'admin',
      // Real gate is signals/layout.tsx (platform admin, module_access 'signals', or a named section owner/backup).
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'signals' },
      sidebar: { section: 'admin', parent: 'admin', order: 7.5 },
    },
    {
      key: 'signals-section', label: 'Signals section',
      description: 'The log of one Signals section: what came in, what was handled automatically, and what waits for a person.',
      icon: I.gear, color: '#12C9BD',
      href: '/admin/signals',
      breadcrumbPattern: '/admin/signals/:section', breadcrumbParent: 'signals',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'signals' },
    },
    {
      key: 'signals-settings', label: 'Signals settings',
      description: 'Module admins, the owner and backup for each section, automatic playbook switches, and the mailbox Signals reads.',
      icon: I.gear, color: '#12C9BD',
      href: '/admin/signals/settings',
      breadcrumbPattern: '/admin/signals/settings', breadcrumbParent: 'signals',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-global-integrations', label: 'Global Integrations',
      description: 'Credentials shared across every event, not scoped to one of them — e.g. the HubSpot CRM Sync Service Key. Paste-once here instead of a Railway env var, with a visible configured/not-configured status.',
      icon: I.gear, color: '#12C9BD',
      href: '/admin/settings/integrations',
      access: { kind: 'admin_only' },
      breadcrumbParent: 'admin',
      sidebar: { section: 'admin', parent: 'admin', order: 8 },
    },
    {
      key: 'admin-keys', label: 'Keys & Credentials',
      description: 'Every platform and key the app depends on — which login owns it, the direct console link, how to rotate it, and when it was last rotated. Names and links only, no secret values. Super-admin only.',
      icon: I.gear, color: '#E55F5F',
      href: '/admin/settings/keys',
      access: { kind: 'admin_only' },
      breadcrumbParent: 'admin',
      sidebar: { section: 'admin', parent: 'admin', order: 9 },
    },
    {
      key: 'admin-keys-all', label: 'All Keys',
      description: 'The full list of keys and accounts: what each is for, when it expires and who owns it.',
      icon: I.gear, color: '#E55F5F',
      href: '/admin/settings/keys/all',
      breadcrumbPattern: '/admin/settings/keys/all', breadcrumbParent: 'admin-keys',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-keys-one', label: 'Key Details',
      description: 'One key: when it expires, who owns the account, where it is kept and how to renew it.',
      icon: I.gear, color: '#E55F5F',
      href: '/admin/settings/keys/all/:id',
      breadcrumbPattern: '/admin/settings/keys/all/:id', breadcrumbParent: 'admin-keys-all',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-keys-subscriptions', label: 'Paid Subscriptions',
      description: 'What EventPilot pays for, how often, and with which account.',
      icon: I.gear, color: '#E55F5F',
      href: '/admin/settings/keys/subscriptions',
      breadcrumbPattern: '/admin/settings/keys/subscriptions', breadcrumbParent: 'admin-keys',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-keys-guide', label: 'How to Renew a Key',
      description: 'The right order for renewing a key, and what the labels mean.',
      icon: I.gear, color: '#E55F5F',
      href: '/admin/settings/keys/guide',
      breadcrumbPattern: '/admin/settings/keys/guide', breadcrumbParent: 'admin-keys',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-keys-retired', label: 'Retired Key Names',
      description: 'Variables EventPilot no longer uses and that can be deleted from Railway.',
      icon: I.gear, color: '#E55F5F',
      href: '/admin/settings/keys/retired',
      breadcrumbPattern: '/admin/settings/keys/retired', breadcrumbParent: 'admin-keys',
      access: { kind: 'admin_only' },
    },
    {
      key: 'credits', label: 'Credits',
      description: 'What is left with every paid tool EventPilot uses, when it runs out, who tops it up, and when to warn them.',
      icon: I.gear, color: '#E55F5F',
      href: '/admin/credits',
      // Real gate: app/admin/credits/layout.tsx and /api/admin/credits.
      access: { kind: 'smart_data', need: 'lead' },
      breadcrumbPattern: '/admin/credits', breadcrumbParent: 'admin',
      sidebar: { section: 'admin', parent: 'admin', order: 10 },
    },
    {
      key: 'dev-approvals', label: 'PR Approvals',
      description: 'Review and approve Khalifa\'s Task Manager pull requests from inside EventPilot — friendly summary, live CI status, one-click approve & ship or send back.',
      icon: I.check, color: '#166534',
      href: '/admin/dev-approvals',
      access: { kind: 'admin_only' },
      sidebar: { section: 'admin', parent: 'admin', order: 6 },
    },
    {
      key: 'vendor-accounts', label: 'Vendor Accounts',
      description: 'Manage external agency logins (e.g. Cactus, Pixelate) — create/disable accounts and choose which modules each one can see. Restricted to a deny-by-default allow-list, not the normal staff access model.',
      icon: I.gear, color: '#7C5CFC',
      href: '/admin/vendor-accounts',
      access: { kind: 'admin_only' },
      sidebar: { section: 'admin', parent: 'admin', order: 6 },
    },
    /* ── Brand & Content (2026-10-16) — standards: what Trescon follows. Everyone signed in can open every page;
       editing is gated per page/API (platform.branding.manage for Brand, platform.content.manage for Content,
       approvals super admin only). Docs: docs/build_suggestions/brand-and-content-section.md ── */
    {
      key: 'bc-home', label: 'Brand & Content',
      description: 'The Brand & Content workspace: brand book, fonts, creative standards, the content style guide and the company profile.',
      icon: I.layers, color: '#A172F2',
      href: '/brand-content',
      breadcrumbPattern: '/brand-content', breadcrumbParent: 'admin',
      access: { kind: 'always' },
    },
    {
      key: 'bc-brand-book', label: 'Brand book',
      description: 'The Trescon brand book: guidelines, logos and brand assets.',
      icon: I.layers, color: '#A172F2',
      href: '/brand-content/brand/book',
      breadcrumbPattern: '/brand-content/brand/book', breadcrumbParent: 'bc-home',
      access: { kind: 'always' },
      sidebar: { section: 'brand', group: 'Brand', order: 1 },
    },
    {
      key: 'bc-fonts', label: 'Font library',
      description: 'Platform-wide brand fonts for stakeholder announcement creatives.',
      icon: I.doc, color: '#A172F2',
      href: '/brand-content/brand/fonts',
      breadcrumbPattern: '/brand-content/brand/fonts', breadcrumbParent: 'bc-home',
      access: { kind: 'always' },
      sidebar: { section: 'brand', group: 'Brand', order: 2 },
    },
    {
      key: 'bc-creative-standards', label: 'Creative standards',
      description: 'Logo handling, speaker photo handling and creative placeholders: the rules every creative follows.',
      icon: I.target, color: '#A172F2',
      href: '/brand-content/brand/creative-standards',
      breadcrumbPattern: '/brand-content/brand/creative-standards', breadcrumbParent: 'bc-home',
      access: { kind: 'always' },
      sidebar: { section: 'brand', group: 'Brand', order: 3 },
    },
    {
      key: 'bc-style-guide', label: 'Content style guide',
      description: 'The Trescon-wide content style guide and the rules EventPilot checks.',
      icon: I.docLines, color: '#009C89',
      href: '/brand-content/content/style-guide',
      breadcrumbPattern: '/brand-content/content/style-guide', breadcrumbParent: 'bc-home',
      access: { kind: 'always' },
      sidebar: { section: 'brand', group: 'Content', order: 4 },
    },
    {
      key: 'bc-company-profile', label: 'Company profile',
      description: 'The approved About Trescon texts and the company figures they quote.',
      icon: I.library, color: '#009C89',
      href: '/brand-content/content/company-profile',
      breadcrumbPattern: '/brand-content/content/company-profile', breadcrumbParent: 'bc-home',
      access: { kind: 'always' },
      sidebar: { section: 'brand', group: 'Content', order: 5 },
    },
    {
      key: 'platform-api-tokens', label: 'AI Access',
      description: 'Scoped, read-only API tokens for external AI tools — event data, public documents, speakers/partners, press coverage. Excludes staff and financial data.',
      icon: I.gear, color: '#009D8D',
      href: '/admin/settings/ai-access',
      access: { kind: 'admin_only' },
      platformMenu: { section: 'Administration' },
    },
    {
      key: 'email-templates', label: 'Email Templates',
      description: 'Workspace-level email templates — rich-text editor, AI rewrite, and "send as" delivery via Microsoft Graph.',
      icon: I.message, color: '#F16A7A',
      href: '/admin/email-templates',
      access: { kind: 'admin_only' },
      platformMenu: { section: 'Administration' },
      sidebar: { section: 'admin', parent: 'admin', order: 7 },
    },
    {
      key: 'form-templates', label: 'Form Templates',
      description: 'Default onboarding form fields for speakers, sponsors, and partners — applies to every event unless customized per event.',
      icon: I.doc, color: '#3FAE8C',
      href: '/admin/form-templates',
      access: { kind: 'admin_only' },
      platformMenu: { section: 'Administration' },
      sidebar: { section: 'admin', parent: 'admin', order: 8 },
    },
    {
      key: 'toolkit', label: 'Toolkit',
      description: 'Smart Data, Website Builder, Market Intelligence, Brand Studio, Outreach and TresAgent',
      icon: I.wrench, color: '#009C89',
      href: '/admin/toolkit',
      access: { kind: 'admin_only' },
      platformMenu: { section: 'Administration' },
    },
    {
      key: 'site-builder', label: 'Site Builder',
      description: 'Pick an event and a template — Event Pilot creates the GitHub repo and deploys the site automatically.',
      icon: I.browser, color: '#0493E2',
      href: '/admin/sites',
      access: { kind: 'admin_only' },
      platformMenu: { section: 'Administration' },
      sidebar: { section: 'admin', parent: 'admin', order: 9, label: 'Site Builder Templates' },
    },
    {
      key: 'changelog', label: "What's Fixed",
      description: 'See all reported issues and what the team has resolved',
      icon: I.check, color: '#05A070',
      href: '/changelog',
      access: { kind: 'admin_only' },
      platformMenu: { section: 'Administration' },
      sidebar: { section: 'admin', parent: 'admin', order: 10 },
    },
    {
      key: 'docs', label: 'Platform Docs',
      description: 'Internal documentation — scoring guide, playbook, questionnaire',
      icon: I.docLines, color: '#5E8FC2',
      href: '/docs',
      access: { kind: 'admin_only' },
      platformMenu: { section: 'Administration' },
      sidebar: { section: 'admin', parent: 'admin', order: 11 },
    },

    /* ── Toolkit-only: Knowledge ──
       Moved out of PlatformMenu (formerly Learning/Team & Organisation,
       access: 'always') into Toolkit-only, tool_grant-gated tools — per
       Madhu's 15 Jul redesign request. Real pages live nested under
       /admin/toolkit/knowledge-base and /admin/toolkit/docuhub now (see
       their layout.tsx server-side access gates), not the old top-level
       /knowledge and /docuhub — those paths now 404 without the middleware
       redirect that forwards them here. Note: these grantKeys are
       deliberately distinct token strings from module_access.module_key
       ('kb' / 'dochub', a separate table governing what a granted user can
       DO once inside — e.g. KB admin tier — not whether they can enter at
       all). Registry `key` stays 'kb'/'docuhub' unchanged so isKbAdmin(),
       AppShellNav pageBadges, and other existing 'kb'/'docuhub' references
       don't need to change. */
    {
      key: 'kb', label: 'Knowledge Base',
      description: 'Browse company policies, past event reports, and reference documents — plus ingest new documents and manage BD proposal intelligence.',
      icon: I.dashboard, color: '#1296BA',
      href: '/admin/toolkit/knowledge-base',
      access: { kind: 'tool_grant', grantKey: 'knowledge_base', moduleAccessKey: 'kb' },
      // The page's own nav badge (formerly MOD_KNOWLEDGE) is grey, not the
      // tile's teal-blue — a genuine pre-existing divergence, preserved.
      pageBadge: { color: '#5591BE' },
      sidebar: { section: 'toolkit', order: 1 },
      toolkitHub: {
        category: 'Knowledge', badge: 'Knowledge',
        description: 'Company knowledge base — policies, past event reports, and BD proposal intelligence, with a self-learning ingest pipeline and admin console for document review.',
        features: [
          { icon: '◉', label: 'Search & browse documents', detail: 'Company policies, past event reports, and reference documents, filterable by department' },
          { icon: '↓', label: 'Document ingest', detail: 'Upload a document — AI classifies, summarises, and flags gaps before publishing' },
          { icon: '◈', label: 'BD proposal intelligence', detail: 'Structured proposal workspace per client, feeding the Knowledge Assistant' },
          { icon: '≡', label: 'Version history', detail: 'Every published revision stays downloadable, with a full change log' },
        ],
      },
    },
    {
      key: 'docuhub', label: 'DocuHub',
      description: 'Upload and share post-event reports, proposals, and policies with a permanent link',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>,
      color: '#D97706',
      href: '/admin/toolkit/docuhub',
      access: { kind: 'tool_grant', grantKey: 'docuhub', moduleAccessKey: 'dochub' },
      sidebar: { section: 'home', order: 4 },
      toolkitHub: {
        category: 'Knowledge', badge: 'Knowledge',
        description: 'Upload and share post-event reports, proposals, and policies with a permanent link — with per-document access control and a full audit log.',
        features: [
          { icon: '↓', label: 'Upload & bulk upload', detail: 'Single or batch document upload, tagged by type and client' },
          { icon: '⊙', label: 'Permanent links', detail: 'Every document gets a stable, shareable link that never breaks' },
          { icon: '◉', label: 'Access control', detail: 'Grant view/edit access per person, per document type' },
          { icon: '≡', label: 'Audit log', detail: 'Every view, edit, and download tracked for compliance' },
        ],
      },
    },
    {
      key: 'knowledge-assistant', label: 'Knowledge Assistant',
      description: 'AI assistant that answers questions about company knowledge — proposals, policies, and past event reports — grounded only in ingested documents.',
      icon: I.bolt, color: '#0899BC',
      href: '/admin/toolkit/knowledge-assistant',
      access: { kind: 'tool_grant', grantKey: 'knowledge_assistant', moduleAccessKey: 'knowledge-assistant' },
      sidebar: { section: 'toolkit', order: 3 },
      toolkitHub: {
        category: 'Knowledge', badge: 'Knowledge',
        features: [
          { icon: '◈', label: 'Grounded Q&A', detail: 'Answers only from ingested Knowledge Base and DocuHub documents — no guessing' },
          { icon: '◉', label: 'BD proposal recall', detail: 'Ask about any client, event platform, or past proposal by name' },
          { icon: '◷', label: 'Daily usage cap', detail: '20 messages a day per person, unlimited for super admins' },
        ],
      },
    },

    /* ── Toolkit-only: Event Tools ── */
    {
      key: 'website-builder', label: 'Website Builder',
      description: 'Build and publish fully custom event websites end-to-end. Start from a template, design every section, load your brand, and go live with a single click — including custom domain via Cloudflare.',
      icon: I.wrench, color: '#009D8D',
      href: ctx => `/admin/events/${ctx.eventId}/website`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/website', breadcrumbParent: 'toolkit',
      // 2026-08-17: was stale — website/layout.tsx's real gate is already
      // hasEventPermission(..., 'website-builder.view') (2026-08-16 RBAC
      // migration), but this registry entry still described the legacy
      // tool_grant it used to check. Corrected to match the real gate —
      // same drift class as the stakeholders/creative-templates-admin
      // entries fixed alongside it.
      access: { kind: 'event_permission', permissionKey: 'website-builder.view' },
      sidebar: { section: 'events', parent: 'events' },
      toolkitHub: {
        category: 'Events', badge: 'Event Tool',
        // Toolkit hub tile visibility has no single event in context, so it
        // can't use the (per-event) base access above — explicit override
        // preserves today's real event-agnostic check (does this person
        // hold the legacy grant anywhere), unchanged behavior.
        access: { kind: 'tool_grant', grantKey: 'website_builder', moduleAccessKey: 'website-builder' },
        features: [
          { icon: '◻', label: 'Drag-and-drop section builder', detail: 'Hero, stats, speakers, agenda, sponsors, media and more' },
          { icon: '◈', label: 'Brand system', detail: 'Logos, colour palette, fonts — applied across the whole site' },
          { icon: '▣', label: 'Live preview', detail: 'See your site on desktop, tablet and mobile before publishing' },
          { icon: '⊙', label: 'Custom domain', detail: 'Automated Cloudflare DNS — domain live in under a minute' },
          { icon: '◷', label: 'Draft & publish versioning', detail: 'Edit safely. Live site stays untouched until you publish. One-click rollback.' },
        ],
      },
    },
    {
      key: 'market-intel', label: 'Market Intelligence',
      description: 'AI-powered research engine for any event. Surface the right speakers, understand your competitive landscape, and identify the companies that belong in the room.',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>,
      color: '#7A7DF3',
      href: ctx => `/admin/events/${ctx.eventId}/market-intel`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/market-intel', breadcrumbParent: 'toolkit',
      // 2026-08-17: corrected to match market-intel/layout.tsx's real gate
      // (hasEventPermission(..., 'market-intel.view'), 2026-08-16 RBAC
      // migration) — same drift as website-builder above.
      access: { kind: 'event_permission', permissionKey: 'market-intel.view' },
      sidebar: { section: 'events', parent: 'events' },
      toolkitHub: {
        category: 'Events', badge: 'Event Tool',
        // Event-agnostic override — see website-builder's identical comment above.
        access: { kind: 'tool_grant', grantKey: 'intelligence', moduleAccessKey: 'market-intel' },
        features: [
          { icon: '◉', label: 'Competitor event analysis', detail: 'Understand what competing events are doing and where gaps exist' },
          { icon: '◈', label: 'Speaker discovery & scoring', detail: 'Find top voices in your sector ranked by relevance and reach' },
          { icon: '⊞', label: 'Company & industry mapping', detail: 'Map target companies, sectors, and decision-maker profiles' },
          { icon: '↓', label: 'Exportable reports', detail: 'Download intelligence as structured reports for your team' },
        ],
      },
    },
    {
      key: 'press-releases', label: 'Press Release Studio',
      description: 'Research a story with a grounded AI chat, then generate a press release draft — with full version history and an approval step, scoped to this event.',
      icon: I.docLines, color: '#E26262',
      href: ctx => `/admin/events/${ctx.eventId}/press-releases`,
      needsEvent: true,
      // Chains through the event workspace like every other pure event-
      // internal tool (Stakeholder Hub, Access, Content Check) — NOT
      // 'toolkit', which is only for tools also independently listed as
      // standalone Toolkit products (website-builder, market-intel, etc).
      breadcrumbPattern: '/admin/events/:eventId/press-releases', breadcrumbParent: 'admin-event-workspace',
      access: { kind: 'event_permission', permissionKey: 'sae.content_studio.press_release.view' },
      sidebar: { section: 'events', parent: 'events' },
      toolkitHub: {
        category: 'Events', badge: 'Event Tool',
        access: { kind: 'event_permission', permissionKey: 'sae.content_studio.press_release.view' },
        features: [
          { icon: '◈', label: 'Grounded research chat', detail: 'Ask clarifying questions before drafting, grounded in this event\'s style guide, messaging and facts' },
          { icon: '✎', label: 'Generate from research', detail: 'Turns the research conversation into a headline/dateline/body/boilerplate draft' },
          { icon: '◷', label: 'Version history', detail: 'Every generation is a new immutable version — nothing overwrites a prior draft' },
          { icon: '◉', label: 'Approval step', detail: 'A separate approve permission gates moving a draft to approved' },
        ],
      },
    },
    {
      key: 'booth-artwork', label: 'Booth Artwork',
      description: 'Operations — a private upload link for each exhibitor booth, the artwork they sent and who is still missing something.',
      icon: I.docLines, color: '#D9822B',
      href: ctx => `/admin/events/${ctx.eventId}/operations/booths`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/operations/booths', breadcrumbParent: 'operations',
      access: { kind: 'event_permission', permissionKey: 'ops.booths.view' },
    },
    {
      key: 'operations', label: 'Operations',
      description: 'Event operations workspace — vendors today, with speaker licence procurement and other ops tools to follow.',
      icon: I.docLines, color: '#D9822B',
      href: ctx => `/admin/events/${ctx.eventId}/operations`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/operations', breadcrumbParent: 'admin-event-workspace',
      access: { kind: 'event_permission', permissionKey: 'ops.view' },
      sidebar: { section: 'events', parent: 'events' },
      toolkitHub: {
        category: 'Events', badge: 'Event Tool',
        access: { kind: 'event_permission', permissionKey: 'ops.view' },
        features: [
          { icon: '◈', label: 'Vendor directory', detail: 'Shared list of outside vendors and their contacts, assigned per event' },
        ],
      },
    },
    {
      key: 'pr-media', label: 'PR & Media',
      description: 'Media interview requests to speakers and their availability, for the event’s PR team.',
      icon: I.docLines, color: '#D9822B',
      href: ctx => `/admin/events/${ctx.eventId}/pr-media`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/pr-media', breadcrumbParent: 'admin-event-workspace',
      access: { kind: 'event_permission', permissionKey: 'pr.view' },
      sidebar: { section: 'events', parent: 'events' },
      toolkitHub: {
        category: 'Events', badge: 'Event Tool',
        access: { kind: 'event_permission', permissionKey: 'pr.view' },
        features: [
          { icon: '◈', label: 'Media interview availability', detail: 'Which speakers are open to media bites, and when' },
        ],
      },
    },
    {
      key: 'brand-studio', label: 'Brand Studio',
      description: 'Upload a brand document and extract the full identity — colours, fonts, tone of voice. Then generate on-brand visual assets using Imagen 3 for any event.',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>,
      color: '#A78BFA',
      href: ctx => `/admin/events/${ctx.eventId}/brand`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/brand', breadcrumbParent: 'toolkit',
      // 2026-08-17: corrected to match brand/layout.tsx's real gate
      // (hasEventPermission(..., 'brand-studio.view'), 2026-08-16 RBAC
      // migration) — same drift as website-builder above.
      access: { kind: 'event_permission', permissionKey: 'brand-studio.view' },
      sidebar: { section: 'events', parent: 'events' },
      toolkitHub: {
        category: 'Events', badge: 'Event Tool',
        // Event-agnostic override — see website-builder's identical comment above.
        access: { kind: 'tool_grant', grantKey: 'brand_studio', moduleAccessKey: 'brand-studio' },
        features: [
          { icon: '◈', label: 'AI brand extraction', detail: 'Upload a PDF — colours, fonts and key messages pulled automatically' },
          { icon: '▣', label: 'Imagen 3 asset generation', detail: 'Generate hero images, social banners and key visuals on-brand' },
          { icon: '◉', label: 'Logo management', detail: 'Primary, white, dark and horizontal variants in one place' },
          { icon: '◻', label: 'Colour & typography system', detail: 'Define the palette and fonts that flow into the website builder' },
        ],
      },
    },

    /* ── Toolkit-only: Marketing / Data ── */
    {
      key: 'smart-excel', label: 'SmartExcel',
      description: 'Conversational, AI-assisted spreadsheet and document-to-spreadsheet jobs. Describe what you need in plain English — clarify, plan, sample, run, and refine, with a human approval step before anything runs at scale.',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></svg>,
      color: '#3A9F3F',
      href: '/smartexcel',
      breadcrumbParent: 'toolkit',
      access: { kind: 'tool_grant', grantKey: 'smart_excel' },
      toolkitHub: {
        category: 'Data', badge: 'Data Intelligence',
        features: [
          { icon: '◈', label: 'Conversational job builder', detail: 'Describe the transform in plain English — no formulas required' },
          { icon: '◷', label: 'Governed execution loop', detail: 'Clarify → plan → approve → sample → approve → full run → refine' },
          { icon: '↓', label: 'Any source, any format', detail: 'Spreadsheets and documents (CSV, XLSX, PDF) in, structured output out' },
          { icon: '⊞', label: 'Reusable recipes', detail: 'Turn a successful job into a one-click recipe for next time' },
        ],
      },
    },
    {
      key: 'tresagent', label: 'TresAgent',
      description: 'AI-powered voice and WhatsApp outreach agent. Automates delegate acquisition at scale — makes calls, sends follow-ups, and tracks every conversation across multiple events simultaneously.',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>,
      color: '#EC4899',
      href: 'https://trescon-reach.vercel.app',
      access: { kind: 'tool_grant', grantKey: 'tresagent' },
      toolkitHub: { category: 'AI', badge: 'AI Agent' },
    },

    /* ── Toolkit-only: Academy ── */
    {
      key: 'ai-course-gen', label: 'AI Course Generator',
      description: 'Describe a skill gap or topic — Gemini AI designs a complete course with reading content, hands-on tasks, and a 10-question quiz. Bulk-seed courses per department in one click.',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>,
      color: '#A78BFA',
      href: '/admin?tab=ai-learning&sub=course-generator',
      access: { kind: 'admin_only' },
      sidebar: { section: 'toolkit', order: 4 },
      toolkitHub: {
        category: 'Academy', badge: 'Academy', access: { kind: 'tool_grant', grantKey: null },
        features: [
          { icon: '◈', label: 'AI-powered course design', detail: 'Type a topic — get a full course with content, tasks, and quiz in seconds' },
          { icon: '⊞', label: 'Department seeding', detail: 'Generate 1-3 courses for any department in one go' },
          { icon: '◉', label: 'Personalised tasks', detail: 'Hands-on tasks auto-adapt to each staff member\'s role and department' },
          { icon: '◷', label: 'Review before publish', detail: 'Edit everything before going live — nothing publishes without your approval' },
        ],
      },
    },
    {
      key: 'course-manager', label: 'Course Manager',
      description: 'Review, edit, and publish courses. Manage the draft queue from AI-generated and manually created courses. Full editor for content, tasks, questions, and department targeting.',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>,
      color: '#0EA5E9',
      href: '/admin/courses',
      // Confirmed: /admin/courses is NOT in middleware's tool-route allowlist,
      // so it already requires full admin at the route level regardless of
      // any grant. Toolkit hub already hides it from non-admins too
      // (TOOL_GRANT_KEY['course-manager'] = null excludes it from the
      // non-admin filter) — both preserved as admin_only, not a gap.
      access: { kind: 'admin_only' },
      sidebar: { section: 'toolkit', order: 5 },
      toolkitHub: {
        category: 'Academy', badge: 'Academy', access: { kind: 'tool_grant', grantKey: null },
        features: [
          { icon: '≡', label: 'Draft review queue', detail: 'All AI-generated and manual drafts in one place for review' },
          { icon: '?', label: 'Full course editor', detail: 'Edit content, tasks, quiz questions, departments, and settings' },
          { icon: '⊞', label: 'Publish controls', detail: 'Save as draft or publish directly — mandatory flag, department targeting' },
          { icon: '◷', label: 'Course catalogue', detail: 'View and manage all published courses with search and filters' },
        ],
      },
    },

    /* ── Toolkit-only: Operations ── */
    {
      key: 'bespoke-tracker', label: 'Bespoke Tracker',
      description: 'End-to-end bespoke event lifecycle management. From client brief to invoice — track projects, manage 53 SOP tasks across 4 phases, and monitor delegate pipelines with full Kanban and table views.',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>,
      color: '#E0670B',
      href: '/admin/bespoke',
      breadcrumbParent: 'toolkit',
      access: { kind: 'tool_grant', grantKey: 'bespoke', moduleAccessKey: 'bespoke-tracker' },
      toolkitHub: {
        category: 'Operations', badge: 'Operations',
        features: [
          { icon: '◷', label: 'Project pipeline', detail: 'Track bespoke events from brief through execution to close-out' },
          { icon: '≡', label: '53-task SOP template', detail: 'Auto-generated task checklist from the Bespoke Events SOP' },
          { icon: '◉', label: 'Delegate management', detail: 'Full delegate pipeline with bulk import, status tracking and notes' },
          { icon: '⊞', label: 'Kanban + table views', detail: 'Switch between visual pipeline board and detailed table view' },
        ],
      },
    },

    {
      key: 'task-manager', label: 'Task Manager',
      description: 'Shared task tracker for the branding/creative team — assign tasks, track deadlines and priority, run a per-task timer, and switch between table and Kanban views.',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>,
      color: '#6366F1',
      href: '/admin/task-manager',
      breadcrumbParent: 'toolkit',
      // 2026-08-19: opened to every authenticated staff member, not gated by
      // an individual tool_grant — Madhu's call, this is a general team
      // utility everyone should be able to use. The separate task-manager-admin
      // entry below is the one still gated, for Khalifa's reporting console.
      access: { kind: 'always' },
      sidebar: { section: 'home', order: 9 },
      toolkitHub: {
        category: 'Operations', badge: 'Operations',
        features: [
          { icon: '≡', label: 'Table + Kanban views', detail: 'Switch between a spreadsheet-style table and a drag-and-drop board' },
          { icon: '◷', label: 'Per-task timer', detail: 'Start/pause/stop time tracking, auto-flips a task to In Progress' },
          { icon: '◉', label: 'Real staff assignment', detail: 'Assignees bind to actual EventPilot staff accounts, not free text' },
          { icon: '⊞', label: 'CSV export', detail: 'Export the full task list for reporting or backup' },
        ],
      },
    },
    {
      key: 'task-manager-admin', label: 'Task Manager — Admin Console',
      description: 'Reports and oversight across every task in Task Manager — overdue/stale tasks, per-assignee workload, and reassignment tools. For team leads managing the module, not general task-tracking users.',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M18.7 8l-5.1 5.1-2.8-2.8L7 14"/></svg>,
      color: '#4F46E5',
      href: '/admin/task-manager/console',
      breadcrumbParent: 'task-manager',
      access: { kind: 'tool_grant', grantKey: 'task_manager_admin', moduleAccessKey: 'task-manager-admin' },
      toolkitHub: {
        category: 'Operations', badge: 'Operations',
        features: [
          { icon: '⚠', label: 'Stale + overdue reports', detail: 'Surface tasks pending too long or past their deadline' },
          { icon: '◉', label: 'Per-assignee workload', detail: 'See how tasks are distributed across the team' },
          { icon: '⇄', label: 'Reassign & take action', detail: 'Change status, priority, or assignee directly from the report' },
        ],
      },
    },

    /* ── Toolkit-only: Finance ── */
    {
      key: 'commercial', label: 'Commercial P&L',
      description: 'Full event profitability tracking — revenue pipelines, direct costs, staff costs from timesheets, overhead allocations, and multi-level approval workflows. Executive dashboard with margin analysis.',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>,
      color: '#009C89',
      href: '/admin/commercial',
      breadcrumbParent: 'toolkit',
      // Was admin_only with no real route enforcement at all (no layout.tsx
      // existed; middleware's generic /admin/* rule applied by default, and
      // the toolkitHub tool_grant below only ever controlled Toolkit-hub tile
      // visibility). Now enforced for real via app/admin/commercial/layout.tsx
      // + requireModuleAccess('commercial') + middleware.ts's isToolRoute.
      access: { kind: 'admin_only', grantKey: 'commercial', moduleAccessKey: 'commercial' },
      toolkitHub: {
        category: 'Finance', badge: 'Finance', access: { kind: 'tool_grant', grantKey: 'commercial', moduleAccessKey: 'commercial' },
        features: [
          { icon: '◈', label: 'Revenue pipeline', detail: 'Track sponsorship, exhibition, delegate revenue with inventory management' },
          { icon: '◉', label: 'Cost tracking', detail: 'Direct expenses, staff costs from timesheets, overhead allocation models' },
          { icon: '▣', label: 'Executive dashboard', detail: 'Real-time P&L with gross/net margins, weekly snapshots, trend analysis' },
          { icon: '⊙', label: 'Approval workflows', detail: '4-step approval chain — BU Head, Commercial Director, Finance, CEO' },
        ],
      },
    },

    /* ── Page-badge-only entries ──
       Not real navigable modules — no platformMenu/toolkitHub tags, so they
       never appear in either menu. These exist purely so AppShellNav has a
       registry entry to resolve for pages whose nav badge (a NavBar MOD_*
       constant) has no corresponding PlatformMenu tile or Toolkit tool. */
    {
      key: 'eventpilot', label: 'Event Pilot',
      description: 'Generic platform identity — shown on pages with no more specific module.',
      icon: I.bolt, color: '#009D8D',
      href: '/dashboard',
      access: { kind: 'always' },
    },
    {
      key: 'insights', label: 'Intelligence',
      description: 'Management-ready insights from all staff submissions.',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>,
      color: '#A478FF',
      href: '/admin/insights',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-reviews', label: 'Platform Reviews',
      description: 'Staff feedback on platform tools — issues, bugs, and suggestions.',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>,
      color: '#E55F5F',
      href: '/admin/reviews',
      access: { kind: 'admin_only' },
    },
    {
      key: 'per-creator', label: 'PER Creator',
      description: 'Generates a post-event report from submitted event data, pulling in past editions and Trescon credentials.',
      icon: I.dashboard, color: '#60A5FA',
      href: '/admin/tools/per-creator',
      breadcrumbParent: 'kb',
      access: { kind: 'tool_grant', grantKey: 'knowledge_base' },
    },
    {
      key: 'proposal-creator', label: 'Proposal Creator',
      description: 'Generates a client proposal from a prospect brief, pulling in Trescon commercial models and historical proposals.',
      icon: I.dashboard, color: '#A172F2',
      href: '/admin/tools/proposal-creator',
      breadcrumbParent: 'kb',
      access: { kind: 'tool_grant', grantKey: 'knowledge_base' },
    },
    {
      key: 'commercial-event', label: 'Commercial Tracker',
      description: 'Per-event commercial P&L workspace — not independently navigable, reached only via the Commercial Tracker tool.',
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/commercial/${ctx.eventId}`,
      needsEvent: true,
      breadcrumbPattern: '/admin/commercial/:eventId', breadcrumbParent: 'toolkit',
      access: { kind: 'admin_only' },
    },
    {
      // Sidebar section root / event switcher — the Events tree's actual
      // per-user event list is data (getAccessibleEventIds / GET
      // /api/events/access/my-events), not registry rows; this entry only
      // holds the section's own framing (label/icon/order) and a fallback
      // href. No platformMenu/toolkitHub tag — not surfaced anywhere but
      // the new sidebar.
      key: 'events', label: 'Events',
      description: 'Event workspaces you have access to.',
      icon: I.dashboard, color: '#009C89',
      href: '/admin?tab=events',
      access: { kind: 'always' },
      sidebar: { section: 'events', order: 0 },
    },
    {
      key: 'admin-umbrellas', label: 'Umbrellas',
      description: 'Umbrella events (groupings such as Dubai Future Finance Week).',
      icon: I.dashboard, color: '#009C89',
      href: '/admin/umbrellas',
      breadcrumbPattern: '/admin/umbrellas', breadcrumbParent: 'admin',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-umbrella-workspace', label: 'Umbrella Workspace',
      description: 'Workspace for one umbrella event — details, reference documents and Operations. The trail shows its real name.',
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/umbrellas/${ctx.umbrellaId}`,
      breadcrumbPattern: '/admin/umbrellas/:umbrellaId', breadcrumbParent: 'admin-umbrellas',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-umbrella-operations', label: 'Operations',
      description: 'Umbrella-level Operations — vendors and speaker-licence processing for every event in the umbrella. Real gate: app/admin/umbrellas/[id]/operations/layout.tsx.',
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/umbrellas/${ctx.umbrellaId}/operations`,
      breadcrumbPattern: '/admin/umbrellas/:umbrellaId/operations', breadcrumbParent: 'admin-umbrella-workspace',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-umbrella-operations-vendors', label: 'Vendors',
      description: 'Umbrella Operations — vendor directory.',
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/umbrellas/${ctx.umbrellaId}/operations/vendors`,
      breadcrumbPattern: '/admin/umbrellas/:umbrellaId/operations/vendors', breadcrumbParent: 'admin-umbrella-operations',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-umbrella-operations-licenses', label: 'Licences',
      description: 'Umbrella Operations — speaker-licence batches.',
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/umbrellas/${ctx.umbrellaId}/operations/licenses`,
      breadcrumbPattern: '/admin/umbrellas/:umbrellaId/operations/licenses', breadcrumbParent: 'admin-umbrella-operations',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-umbrella-details', label: 'Event Details',
      description: "Umbrella workspace — name, client, status, dates, content approval, event days and the dates of each event.",
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/umbrellas/${ctx.umbrellaId}/details`,
      breadcrumbPattern: '/admin/umbrellas/:umbrellaId/details', breadcrumbParent: 'admin-umbrella-workspace',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-umbrella-reference-docs', label: 'Reference Documents',
      description: "Umbrella workspace — style guide, messaging document and production pack shared by every event, plus the copy checker.",
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/umbrellas/${ctx.umbrellaId}/reference-docs`,
      breadcrumbPattern: '/admin/umbrellas/:umbrellaId/reference-docs', breadcrumbParent: 'admin-umbrella-workspace',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-umbrella-access', label: 'Access',
      description: "Umbrella workspace — assign a role across every event in the umbrella.",
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/umbrellas/${ctx.umbrellaId}/access`,
      breadcrumbPattern: '/admin/umbrellas/:umbrellaId/access', breadcrumbParent: 'admin-umbrella-workspace',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-umbrella-operations-badges', label: 'Badge Printing',
      description: "Umbrella Operations — speaker badge print hand-offs across the events of the umbrella.",
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/umbrellas/${ctx.umbrellaId}/operations/badges`,
      breadcrumbPattern: '/admin/umbrellas/:umbrellaId/operations/badges', breadcrumbParent: 'admin-umbrella-operations',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-umbrella-operations-mementos', label: 'Mementos',
      description: "Umbrella Operations — speaker photo batches pushed for the memento vendor, across the events of the umbrella.",
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/umbrellas/${ctx.umbrellaId}/operations/mementos`,
      breadcrumbPattern: '/admin/umbrellas/:umbrellaId/operations/mementos', breadcrumbParent: 'admin-umbrella-operations',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-umbrella-operations-speakers', label: 'Speaker Doc Request',
      description: "Umbrella Operations — confirmed speakers and the status of their Passport / National ID, with producer reminders.",
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/umbrellas/${ctx.umbrellaId}/operations/speakers`,
      breadcrumbPattern: '/admin/umbrellas/:umbrellaId/operations/speakers', breadcrumbParent: 'admin-umbrella-operations',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-umbrella-operations-access', label: 'Access',
      description: "Umbrella Operations — who handles each Operations section.",
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/umbrellas/${ctx.umbrellaId}/operations/access`,
      breadcrumbPattern: '/admin/umbrellas/:umbrellaId/operations/access', breadcrumbParent: 'admin-umbrella-operations',
      access: { kind: 'admin_only' },
    },
    {
      key: 'admin-event-workspace', label: 'Event Workspace',
      description: 'Per-event workspace — checklist, details, and links into the event-scoped tools.',
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/events/${ctx.eventId}`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId', breadcrumbParent: 'admin',
      // Real gate is app/admin/events/[id]/layout.tsx's hasAnyEventAccess
      // (ANY role on this event, not one specific permission key) — doesn't
      // fit event_permission's single-key shape, so left as admin_only here
      // (a known under-representation for non-admins, not a regression —
      // see the Stage 2 sidebar endpoint, which computes this section's
      // real visibility directly via hasAnyEventAccess, not by reading this
      // field). Same reasoning applies to plan/execution/brief below.
      access: { kind: 'admin_only' },
      sidebar: { section: 'events', parent: 'events', order: 1, label: 'Overview' },
    },
    {
      key: 'admin-event-plan', label: 'Planning Board',
      description: 'Per-event task planning kanban/table board.',
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/events/${ctx.eventId}/plan`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/plan', breadcrumbParent: 'admin-event-workspace',
      access: { kind: 'admin_only' },
      sidebar: { section: 'events', parent: 'events', order: 2 },
    },
    {
      key: 'admin-event-execution', label: 'Execution Flow',
      description: 'Per-event execution timeline and checkpoint tracking.',
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/events/${ctx.eventId}/execution`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/execution', breadcrumbParent: 'admin-event-workspace',
      access: { kind: 'admin_only' },
      sidebar: { section: 'events', parent: 'events', order: 3 },
    },
    {
      key: 'admin-event-brief', label: 'Event Brief',
      description: 'Per-event intelligence brief.',
      icon: I.dashboard, color: '#009C89',
      href: ctx => `/admin/events/${ctx.eventId}/brief`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/brief', breadcrumbParent: 'admin-event-workspace',
      access: { kind: 'admin_only' },
      sidebar: { section: 'events', parent: 'events', order: 4 },
    },
    {
      key: 'admin-event-details', label: 'Event Details',
      description: 'Common Details (public name, dates/venue, socials) and the Messaging Doc — upload, draft review, chat-edit, and approve.',
      icon: I.doc, color: '#009C89',
      href: ctx => `/admin/events/${ctx.eventId}/details`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/details', breadcrumbParent: 'admin-event-workspace',
      access: { kind: 'admin_only' },
      sidebar: { section: 'events', parent: 'events', order: 5 },
    },
    {
      key: 'admin-event-stakeholders', label: 'Stakeholder Hub',
      description: 'Speakers, sponsors, and stakeholder announcements for this event.',
      icon: I.people, color: '#F0AB3C',
      href: ctx => `/admin/events/${ctx.eventId}/stakeholders`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/stakeholders', breadcrumbParent: 'admin-event-workspace',
      // 2026-08-17: corrected to match stakeholders/layout.tsx's real gate
      // (hasEventPermission(..., 'sae.stakeholders.view')) — same drift
      // class as website-builder/market-intel/brand-studio above.
      access: { kind: 'event_permission', permissionKey: 'sae.stakeholders.view' },
      sidebar: { section: 'events', parent: 'events', order: 6 },
    },
    {
      key: 'agenda-builder', label: 'Agenda',
      description: 'Build the event agenda on a day timeline — stages, sessions, speakers with roles, draft/publish. Times are in the event timezone.',
      icon: I.clock, color: '#0291DB',
      href: ctx => `/admin/events/${ctx.eventId}/agenda`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/agenda', breadcrumbParent: 'admin-event-workspace',
      // Matches agenda/layout.tsx's real gate.
      access: { kind: 'event_permission', permissionKey: 'sae.agenda.manage' },
      sidebar: { section: 'events', parent: 'events', order: 6.5 },
    },
    {
      key: 'session-videos', label: 'Session Videos',
      description: 'Upload a recorded session, name the voices, and get the transcript, titles, description with chapters and tags to review. Nothing is published from here.',
      icon: I.doc, color: '#0291DB',
      href: ctx => `/admin/events/${ctx.eventId}/session-videos`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/session-videos', breadcrumbParent: 'admin-event-stakeholders',
      // Gate matches layout.tsx: any sae.* permission suffices.
      access: { kind: 'event_permission', permissionKey: 'sae.stakeholders.view' },
      sidebar: { section: 'events', parent: 'events', order: 6.7 },
    },
    {
      key: 'showcall', label: 'Show Caller',
      description: 'The live run-of-show sheet for the show caller — built from the Agenda, editable on the day, with a private link and an Excel download.',
      icon: I.clock, color: '#0291DB',
      href: ctx => `/admin/events/${ctx.eventId}/showcall`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/showcall', breadcrumbParent: 'admin-event-workspace',
      // Matches showcall/layout.tsx's real gate.
      access: { kind: 'event_permission', permissionKey: 'sae.showcall.view' },
      sidebar: { section: 'events', parent: 'events', order: 6.6 },
    },
    {
      key: 'website-admin', label: 'Website',
      description: 'The website this event belongs to, and whether this event is its current edition. The website itself is managed under Websites, outside any one event workspace.',
      icon: I.gear, color: '#009C89',
      href: ctx => `/admin/events/${ctx.eventId}/website-admin`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/website-admin', breadcrumbParent: 'admin-event-workspace',
      access: { kind: 'always' },
      sidebar: { section: 'events', parent: 'events', order: 7.2 },
    },
    {
      key: 'websites', label: 'Websites',
      description: 'Every website run through EventPilot (SEO, banners, tracking, alerts, daily summary, ads), managed outside any one event workspace and pointing at the edition it currently serves.',
      icon: I.browser, color: '#009C89',
      href: '/admin/websites',
      breadcrumbPattern: '/admin/websites', breadcrumbParent: 'admin',
      // Real gate is websites/[id]/layout.tsx (admin, this site's approver, or module_access 'website-admin'); the list only shows sites the person can open.
      access: { kind: 'tool_grant', grantKey: 'website_admin', moduleAccessKey: 'website-admin', orWebsiteApprover: true },
      sidebar: { section: 'home', order: 9.6 },
    },
    {
      key: 'website-setup', label: 'Set up a website',
      description: 'Guided setup of an event website (World AI Show) in seven steps: website, cookie banner, forms, Google, ads, people, go live. An approver does it alone; EventPilot checks the live website at the end.',
      icon: I.browser, color: '#009C89',
      href: '/admin/websites/new',
      breadcrumbPattern: '/admin/websites/new', breadcrumbParent: 'websites',
      // Real gate is websites/new/layout.tsx: anyone who may use Website Admin, and the approvers of the series page.
      access: { kind: 'tool_grant', grantKey: 'website_admin', moduleAccessKey: 'website-admin', orWebsiteApprover: true },
    },
    {
      key: 'websites-all', label: 'All websites',
      description: 'Every website you can open, the event it serves now, and what waits for a person.',
      icon: I.browser, color: '#009C89',
      href: '/admin/websites/all',
      breadcrumbPattern: '/admin/websites/all', breadcrumbParent: 'websites',
      access: { kind: 'tool_grant', grantKey: 'website_admin', moduleAccessKey: 'website-admin', orWebsiteApprover: true },
    },
    {
      key: 'websites-post-event', label: 'Post-event',
      description: 'Archive a finished edition at its own address with one click and start the next edition.',
      icon: I.browser, color: '#009C89',
      href: '/admin/websites/post-event',
      breadcrumbPattern: '/admin/websites/post-event', breadcrumbParent: 'websites',
      access: { kind: 'tool_grant', grantKey: 'website_admin', moduleAccessKey: 'website-admin', orWebsiteApprover: true },
    },
    {
      key: 'website-workspace', label: 'Website',
      description: 'One website: Overview and current edition, SEO, banners, ads, tracking, traffic alerts, daily summary, content check, access, activity and history.',
      icon: I.browser, color: '#009C89',
      href: ctx => `/admin/websites/${ctx.siteId}`,
      breadcrumbPattern: '/admin/websites/:siteId', breadcrumbParent: 'websites',
      access: { kind: 'tool_grant', grantKey: 'website_admin', moduleAccessKey: 'website-admin', orWebsiteApprover: true },
    },
    {
      key: 'website-tool', label: 'Website tool',
      description: 'One tool of one website: SEO, forms, banners, tracking, ads, alerts, daily summary, content check, access, code access, activity or history.',
      icon: I.browser, color: '#009C89',
      href: ctx => `/admin/websites/${ctx.siteId}/${ctx.section}`,
      breadcrumbPattern: '/admin/websites/:siteId/:section', breadcrumbParent: 'website-workspace',
      crumbLabel: p => sectionBySlug(p.section)?.label,
      access: { kind: 'tool_grant', grantKey: 'website_admin', moduleAccessKey: 'website-admin', orWebsiteApprover: true },
    },
    {
      key: 'marketing', label: 'Marketing',
      description: 'The Marketing workspace: Email Senders (mailboxes, warmup, health, approvals) and Domains (registry, renewals, DNS, onboarding).',
      icon: I.message, color: '#0291DB',
      href: '/dashboard/marketing',
      breadcrumbPattern: '/dashboard/marketing', breadcrumbParent: 'admin',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
      sidebar: { section: 'home', order: 9.7 },
    },
    {
      key: 'smart-data', label: 'Smart Data',
      description: 'Find one person\'s verified business email, and on request their phone, with the cost shown.',
      icon: I.target, color: '#0291DB',
      href: '/smart-data',
      breadcrumbPattern: '/smart-data', breadcrumbParent: 'admin',
      // Real gate: app/smart-data/layout.tsx and every /api/smart-data route.
      access: { kind: 'smart_data', need: 'lookup' },
      platformMenu: { section: 'Content & Marketing' },
    },
    {
      key: 'smart-data-requests', label: 'Data requests',
      description: 'Ask the Data Research Team for contacts for an event, and follow each request until it is in HubSpot.',
      icon: I.target, color: '#0291DB',
      href: '/smart-data/requests',
      breadcrumbPattern: '/smart-data/requests', breadcrumbParent: 'smart-data',
      access: { kind: 'smart_data', need: 'request' },
    },
    {
      key: 'smart-data-new-request', label: 'New data request',
      description: 'The request form for contacts: event, who is needed, lists and dates.',
      icon: I.target, color: '#0291DB',
      href: '/smart-data/requests/new',
      breadcrumbPattern: '/smart-data/requests/new', breadcrumbParent: 'smart-data-requests',
      access: { kind: 'smart_data', need: 'request' },
    },
    {
      key: 'smart-data-tools', label: 'Smart Data tools',
      description: 'LinkedIn link fixer, website finder, category finder and email check for the Data Research Team.',
      icon: I.target, color: '#0291DB',
      href: '/smart-data/tools',
      breadcrumbPattern: '/smart-data/tools', breadcrumbParent: 'smart-data',
      access: { kind: 'smart_data', need: 'drt' },
    },
    {
      key: 'smart-data-records', label: 'Smart Data records',
      description: 'Contacts and companies held in Smart Data.',
      icon: I.target, color: '#0291DB',
      href: '/smart-data/records',
      breadcrumbPattern: '/smart-data/records', breadcrumbParent: 'smart-data',
      access: { kind: 'smart_data', need: 'drt' },
    },
    {
      key: 'smart-data-fields', label: 'Smart Data fields and values',
      description: 'The dropdown values used in HubSpot: targets, L1, L2 and industry. Edited here, followed by HubSpot.',
      icon: I.gear, color: '#0291DB',
      href: '/smart-data/fields',
      breadcrumbPattern: '/smart-data/fields', breadcrumbParent: 'smart-data',
      access: { kind: 'smart_data', need: 'lead' },
    },
    {
      key: 'smart-data-event-targets', label: 'Events and targets',
      description: 'Which HubSpot target value belongs to each event.',
      icon: I.target, color: '#0291DB',
      href: '/smart-data/event-targets',
      breadcrumbPattern: '/smart-data/event-targets', breadcrumbParent: 'smart-data',
      access: { kind: 'smart_data', need: 'link' },
    },
    {
      key: 'smart-data-hubspot-fields', label: 'Smart Data field mapping',
      description: 'Which Apollo and Lusha details are kept, which HubSpot field each one goes to, and the approval.',
      icon: I.gear, color: '#0291DB',
      href: '/smart-data/hubspot-fields',
      breadcrumbPattern: '/smart-data/hubspot-fields', breadcrumbParent: 'smart-data',
      access: { kind: 'smart_data', need: 'lead' },
    },
    {
      key: 'smart-data-clean-up', label: 'Smart Data clean-up',
      description: 'The monthly proposal of records to remove or join, for the DRT lead to approve.',
      icon: I.gear, color: '#0291DB',
      href: '/smart-data/clean-up',
      breadcrumbPattern: '/smart-data/clean-up', breadcrumbParent: 'smart-data',
      access: { kind: 'smart_data', need: 'lead' },
    },
    {
      key: 'smart-data-usage', label: 'Usage and cost',
      description: 'Smart Data credits by provider, person and event.',
      icon: I.target, color: '#0291DB',
      href: '/smart-data/usage',
      breadcrumbPattern: '/smart-data/usage', breadcrumbParent: 'smart-data',
      access: { kind: 'smart_data', need: 'lead' },
    },
    {
      key: 'smart-data-settings', label: 'Smart Data settings',
      description: 'Roles, backup manager and limits.',
      icon: I.gear, color: '#0291DB',
      href: '/smart-data/settings',
      breadcrumbPattern: '/smart-data/settings', breadcrumbParent: 'smart-data',
      access: { kind: 'smart_data', need: 'lead' },
    },
    {
      key: 'email-senders', label: 'Email Senders',
      description: 'Every domain and mailbox we send email from: where it is hosted, what it is for, warmup progress and send-ready dates. Admin-only; health checks and event mapping follow.',
      icon: I.message, color: '#0291DB',
      href: '/admin/marketing/email-senders',
      breadcrumbPattern: '/admin/marketing/email-senders', breadcrumbParent: 'marketing',
      // Real gate: email-senders/layout.tsx (platform admins only in Phase 1).
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
      // (reached through the Marketing hub, not listed in the sidebar itself)
    },
    {
      key: 'email-senders-domains', label: 'Email Domains',
      description: 'All sending domains, filterable by tenant and kind.',
      icon: I.message, color: '#0291DB',
      href: '/admin/marketing/email-senders/domains',
      breadcrumbPattern: '/admin/marketing/email-senders/domains', breadcrumbParent: 'email-senders',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
    },
    {
      key: 'email-senders-domain', label: 'Email Domain',
      description: 'One sending domain: hosting, purpose and mailboxes.',
      icon: I.message, color: '#0291DB',
      href: ctx => `/admin/marketing/email-senders/domains/${ctx.siteId}`,
      breadcrumbPattern: '/admin/marketing/email-senders/domains/:id', breadcrumbParent: 'email-senders-domains',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
    },
    {
      key: 'email-senders-events', label: 'Email Sender Events',
      description: 'Which senders serve which event, with readiness; assign or retire a sender for an event.',
      icon: I.message, color: '#0291DB',
      href: '/admin/marketing/email-senders/events',
      breadcrumbPattern: '/admin/marketing/email-senders/events', breadcrumbParent: 'email-senders',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
    },
    {
      key: 'email-senders-alerts', label: 'Email Sender Alerts',
      description: 'Open and resolved problems with sending domains and mailboxes, each with plain-language fix steps.',
      icon: I.message, color: '#0291DB',
      href: '/admin/marketing/email-senders/alerts',
      breadcrumbPattern: '/admin/marketing/email-senders/alerts', breadcrumbParent: 'email-senders',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
    },
    {
      key: 'email-senders-warmup', label: 'Email Warmup Calendar',
      description: 'Warmup progress and send-ready date for each mailbox.',
      icon: I.message, color: '#0291DB',
      href: '/admin/marketing/email-senders/warmup',
      breadcrumbPattern: '/admin/marketing/email-senders/warmup', breadcrumbParent: 'email-senders',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
    },
    {
      key: 'email-senders-capacity', label: 'Email Capacity Planner',
      description: 'How many emails a day we can safely send, week by week, as mailboxes finish warming up.',
      icon: I.message, color: '#0291DB',
      href: '/admin/marketing/email-senders/capacity',
      breadcrumbPattern: '/admin/marketing/email-senders/capacity', breadcrumbParent: 'email-senders',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
    },
    {
      key: 'domains', label: 'Domains',
      description: 'Every domain we own or manage: expiry, renewals, DNS health fixes and onboarding. Email Senders uses these domains for sending.',
      icon: I.message, color: '#0291DB',
      href: '/admin/domains',
      breadcrumbPattern: '/admin/domains', breadcrumbParent: 'marketing',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'domains' },
      sidebar: { section: 'home', order: 9.8 },
    },
    {
      key: 'domains-all', label: 'All Domains',
      description: 'The full table of every domain: expiry, auto-renew, yearly cost, what uses it, and the admin Stop or Keep decision.',
      icon: I.message, color: '#0291DB',
      href: '/admin/domains/all',
      breadcrumbPattern: '/admin/domains/all', breadcrumbParent: 'domains',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'domains' },
    },
    {
      key: 'domains-settings', label: 'Domains Settings',
      description: 'Who can use Domains, the monthly renewal reviewers and the alert thresholds.',
      icon: I.message, color: '#0291DB',
      href: '/admin/domains/settings',
      breadcrumbPattern: '/admin/domains/settings', breadcrumbParent: 'domains',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'domains' },
    },
    {
      key: 'domains-onboarding', label: 'Domain Onboarding',
      description: 'Set a new domain up step by step: DNS, DKIM, tenant, event and more. EventPilot does what it can.',
      icon: I.message, color: '#0291DB',
      href: '/admin/domains/onboarding',
      breadcrumbPattern: '/admin/domains/onboarding', breadcrumbParent: 'domains',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'domains' },
    },
    {
      key: 'domains-onboarding-wizard', label: 'Domain Onboarding Checklist',
      description: 'The live setup checklist for one domain.',
      icon: I.message, color: '#0291DB',
      href: '/admin/domains/onboarding/:id',
      breadcrumbPattern: '/admin/domains/onboarding/:id', breadcrumbParent: 'domains-onboarding',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'domains' },
    },
    {
      key: 'domains-dns-fixes', label: 'Domain DNS Fixes',
      description: 'Proposed fixes for domain email-authentication records, applied by an admin or automatically, with one-click undo.',
      icon: I.message, color: '#0291DB',
      href: '/admin/domains/dns-fixes',
      breadcrumbPattern: '/admin/domains/dns-fixes', breadcrumbParent: 'domains',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'domains' },
    },
    {
      key: 'domains-tasks', label: 'Domain Tasks',
      description: 'Step-by-step tasks for what only a person can do for a domain (DKIM signing, renewals, new domains); tracked and auto-closed.',
      icon: I.message, color: '#0291DB',
      href: '/admin/domains/tasks',
      breadcrumbPattern: '/admin/domains/tasks', breadcrumbParent: 'domains',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'domains' },
    },
    {
      key: 'email-senders-tasks', label: 'Email Sender Tasks',
      description: 'Step-by-step tasks for what only a person can do (DKIM signing, renewals, new domains, weekly readings); tracked and auto-closed.',
      icon: I.message, color: '#0291DB',
      href: '/admin/marketing/email-senders/tasks',
      breadcrumbPattern: '/admin/marketing/email-senders/tasks', breadcrumbParent: 'email-senders',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
    },
    {
      key: 'email-senders-licences', label: 'Email Licences',
      description: 'Microsoft 365 licences in use and spare, per tenant.',
      icon: I.message, color: '#0291DB',
      href: '/admin/marketing/email-senders/licences',
      breadcrumbPattern: '/admin/marketing/email-senders/licences', breadcrumbParent: 'email-senders',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
    },
    {
      key: 'domains-renewal-review', label: 'Monthly Domain Renewal Review',
      description: 'Each month the team decides keep or discard for the domains expiring next month; the admins then act.',
      icon: I.message, color: '#0291DB',
      href: '/admin/domains/review',
      breadcrumbPattern: '/admin/domains/review', breadcrumbParent: 'domains',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'domains' },
    },
    {
      key: 'email-senders-settings', label: 'Email Sender Settings',
      description: 'Who can use Email Senders (user and admin tiers).',
      icon: I.message, color: '#0291DB',
      href: '/admin/marketing/email-senders/settings',
      breadcrumbPattern: '/admin/marketing/email-senders/settings', breadcrumbParent: 'email-senders',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
    },
    {
      key: 'email-senders-changes', label: 'Email Sender Changes',
      description: 'Propose a DNS or Microsoft-setting change for a sending domain; a different admin approves it before anyone makes it.',
      icon: I.message, color: '#0291DB',
      href: '/admin/marketing/email-senders/changes',
      breadcrumbPattern: '/admin/marketing/email-senders/changes', breadcrumbParent: 'email-senders',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
    },
    {
      key: 'event-email-senders', label: 'Email senders',
      description: 'The domains and mailboxes that send email for this event, their readiness, and the mail health of the domains involved.',
      icon: I.message, color: '#0291DB',
      href: ctx => `/admin/events/${ctx.eventId}/email-senders`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/email-senders', breadcrumbParent: 'admin-event-workspace',
      // Real gate: email-senders/layout.tsx (platform admins only in Phase 1).
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
      sidebar: { section: 'events', parent: 'events', order: 7.3 },
    },
    {
      key: 'email-senders-mailboxes', label: 'Email Mailboxes',
      description: 'All sending mailboxes with warmup day, send-ready date and daily limit.',
      icon: I.message, color: '#0291DB',
      href: '/admin/marketing/email-senders/mailboxes',
      breadcrumbPattern: '/admin/marketing/email-senders/mailboxes', breadcrumbParent: 'email-senders',
      access: { kind: 'tool_grant', grantKey: null, moduleAccessKey: 'email-senders' },
    },
    {
      key: 'admin-event-integrations', label: 'Integrations',
      description: 'KonfHub, HubSpot Forms, social channels, and Client Approval Contacts config for this event.',
      icon: I.gear, color: '#009C89',
      href: ctx => `/admin/events/${ctx.eventId}/integrations`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/integrations', breadcrumbParent: 'admin-event-workspace',
      // No nested layout.tsx for this route — its only real gate is
      // EventWorkspaceLayout's broad hasAnyEventAccess, same as
      // plan/execution/brief/details above (sae.integrations.manage only
      // gates the manage UI/APIs within the page, not the page itself).
      access: { kind: 'admin_only' },
      sidebar: { section: 'events', parent: 'events', order: 7 },
    },
    {
      key: 'admin-event-content-check', label: 'Content Check',
      description: 'Paste hand-written copy and check it against this event\'s deterministic validation rules (banned terms, style rules, proximity checks) before it goes out.',
      icon: I.doc, color: '#F0AB3C',
      href: ctx => `/admin/events/${ctx.eventId}/content-check`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/content-check', breadcrumbParent: 'admin-event-workspace',
      // Deliberately broad — "so Fouzan, Khalifa and anyone else can paste
      // hand-written copy and check it" (Reference Documents spec, Stage 3).
      access: { kind: 'admin_only' },
      sidebar: { section: 'events', parent: 'events', order: 8 },
    },
    {
      key: 'admin-event-access', label: 'Access',
      description: 'Define roles and assign staff access to this event\'s modules.',
      icon: I.gear, color: '#8C8C8C',
      href: ctx => `/admin/events/${ctx.eventId}/access`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/access', breadcrumbParent: 'admin-event-workspace',
      // Genuinely admin_only — no RBAC path grants entry here (deliberate,
      // this is the assignment-management page itself; middleware excludes
      // it from the tool-route allowlist that fronts every other event page).
      access: { kind: 'admin_only' },
      sidebar: { section: 'events', parent: 'events', order: 8 },
    },
    {
      // 2026-08-18 (SAE-into-Hub merge, step 5): this used to be SAE's own
      // main workspace tile. That workspace is retired — the route now
      // just client-redirects into the Stakeholder Hub (see
      // creative-templates/page.tsx) — so no sidebar entry any more (it
      // would just be a second, dead-ending path to the Hub). The registry
      // entry itself stays, only so old bookmarks/deep-links still resolve
      // a breadcrumb for the split-second before the redirect fires, and
      // so Admin Console/Queue below have somewhere real to point their own
      // breadcrumbParent at if that ever changes back.
      key: 'admin-event-creative-templates', label: 'Stakeholder Announcement Engine',
      description: 'Retired workspace — redirects to the Stakeholder Hub, where announcements now live per-speaker/partner.',
      icon: I.layers, color: '#F0AB3C',
      href: ctx => `/admin/events/${ctx.eventId}/creative-templates`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/creative-templates', breadcrumbParent: 'admin-event-stakeholders',
      access: { kind: 'event_permission', permissionKey: 'sae.*' },
    },
    {
      // Not its own sidebar/Toolkit tile — reached via the "Admin Console →"
      // link on the Stakeholder Hub's own header (2026-08-18: moved there
      // from SAE's now-retired workspace header, along with Queue below).
      // Separate registry entry purely so it gets its own breadcrumb + a
      // STRICTER server-side gate (admin-tier module_access, not just any
      // tier) than the Hub itself.
      key: 'admin-event-creative-templates-admin', label: 'Admin Console',
      description: 'Branding-team console for the Stakeholder Announcement Engine — build and edit creative variants (layer stacks), manage who has access to this tool.',
      icon: I.layers, color: '#F0AB3C',
      href: ctx => `/admin/events/${ctx.eventId}/creative-templates/admin`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/creative-templates/admin', breadcrumbParent: 'admin-event-stakeholders',
      // 2026-08-17: corrected to match creative-templates/admin/layout.tsx's
      // real gate (hasEventPermission(..., 'sae.admin.access')) — the old
      // module_access-tier kind it described was stale.
      access: { kind: 'event_permission', permissionKey: 'sae.admin.access' },
    },
    {
      // Same "reached via a header link, not its own sidebar tile" pattern
      // as Admin Console above — Queue is reached from the Stakeholder
      // Hub's header (2026-08-18). Registry entry exists purely so it gets
      // a correct breadcrumb; it had none before this (an actual gap, not
      // a pre-existing one carried forward).
      key: 'admin-event-creative-templates-queue', label: 'Queue',
      description: 'Every announcement for this event, in one filterable, sortable list.',
      icon: I.layers, color: '#F0AB3C',
      href: ctx => `/admin/events/${ctx.eventId}/creative-templates/queue`,
      needsEvent: true,
      breadcrumbPattern: '/admin/events/:eventId/creative-templates/queue', breadcrumbParent: 'admin-event-stakeholders',
      access: { kind: 'event_permission', permissionKey: 'sae.*' },
    },
    {
      key: 'leaderboard', label: 'Leaderboard',
      description: 'Weekly learning leaderboard ranked by course completions.',
      icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M18 20V10"/><path d="M12 20V4"/><path d="M6 20v-6"/></svg>,
      color: '#00A5A3',
      href: '/leaderboard',
      access: { kind: 'always' },
      sidebar: { section: 'home', order: 6 },
    },
  ]
}
