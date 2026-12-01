/*
  Central, visible opt-out list for the nav/branding CI gate
  (scripts/check-nav-branding.ts). Mirrors AuthedShellGate.tsx's
  EXACT_NO_SHELL/PREFIX_NO_SHELL pattern (a page's path decides whether it's
  exempt), with one deliberate addition: every entry carries a `reason`.
  AuthedShellGate gets away with a bare Set because one file-level comment
  covers its handful of pre-auth pages; this list will be extended by many
  different people for many different reasons over time, so each opt-out
  needs to justify itself inline rather than relying on institutional memory.

  Three independent checks, three independent exemption lists — a page can
  be legitimately exempt from one and not the others:
  - REGISTRY_EXEMPT(_PREFIXES): page has no app/lib/registry/modules.tsx
    entry that resolves to it (no breadcrumb / no nav representation).
  - PAGEHEADER_EXEMPT(_PREFIXES): page doesn't render <PageHeader/> (e.g. a
    full-bleed builder canvas or a hub page with its own custom hero).
  - GATE_EXEMPT(_PREFIXES): page resolves to an event_permission registry
    entry but is intentionally gated outside this codebase's usual
    hasEventPermission/hasAnyEventAccess/hasAnyModulePermission/
    requireModuleAccess call pattern (2026-08-17) — e.g. a signed-token
    external-approver flow with no EventPilot session to check permissions
    against in the first place.

  Start empty. Do NOT pre-populate with today's non-conforming pages — those
  are tracked separately in scripts/nav-branding-baseline.json as a frozen,
  shrink-only "not yet migrated" snapshot. This list is only for pages that
  are exempt BY DESIGN, going forward.
*/

export type NavExclusion = { path: string; reason: string }
export type NavExclusionPrefix = { prefix: string; reason: string }

export const REGISTRY_EXEMPT: NavExclusion[] = [
  {
    path: '/admin/events/[id]/session-videos/[sessionId]',
    reason: 'Per-session video production flow — a child route of session-videos (which has a nav/registry entry). Reached exclusively via the Open/Continue/Start buttons on the Session Videos hub; it is never a top-level nav destination.',
  },
  {
    path: '/admin/events/[id]/session-videos/[sessionId]/shorts',
    reason: 'Short clips of one session — a child of the per-session video flow (reached only from its "Open short clips" button); never a top-level nav destination.',
  },
]
export const REGISTRY_EXEMPT_PREFIXES: NavExclusionPrefix[] = []

const VIEW_NAME = { '': 'OperationsHubView', '/licenses': 'LicensesView', '/vendors': 'VendorsView', '/badges': 'BadgePrintingView', '/mementos': 'MementosView', '/speakers': 'SpeakerDocumentsView', '/access': 'OpsAccessView' } as const

export const PAGEHEADER_EXEMPT: NavExclusion[] = [
  {
    path: '/admin/events/[id]/announcements/[announcementId]/review',
    reason: 'Stakeholder Announcement Engine approval review page — a standalone layout reachable by external approvers with no EventPilot session via a signed token (see middleware.ts + AuthedShellGate.tsx), same treatment as the public onboarding forms under app/public/*. Lives under app/admin/** only because the PRD placed it there; it never renders the internal admin chrome.',
  },
  {
    path: '/admin/events/[id]/creative-templates',
    reason: 'Retired SAE main workspace (2026-08-18, SAE-into-Hub merge) — this route is now just a client-side redirect into the Stakeholder Hub, kept only so old bookmarks/links resolve somewhere instead of 404ing. It never renders real page content, so no PageHeader.',
  },
  {
    path: '/admin/events/[id]/press-releases/[prId]',
    reason: 'Press Release Studio workspace — a full-bleed two-pane chat + document builder (see app/admin/events/[id]/press-releases/[prId]/page.tsx), same category as the Agenda/Creative full-bleed canvases. No room for the standard header chrome by design.',
  },
  {
    path: '/admin/umbrellas/[id]',
    reason: 'Umbrella workspace hub (2026-10-02 redesign) — a module-tile landing page that mirrors the event workspace hub, which also has its own custom hero (title, status pill, meta line) instead of the standard PageHeader. Rendered by UmbrellaOverview.tsx via a thin server page.tsx.',
  },
  ...(['', '/licenses', '/vendors', '/badges', '/mementos', '/speakers', '/access'] as const).flatMap(sub => ([
    {
      path: `/admin/events/[id]/operations${sub}`,
      reason: `Thin wrapper (OpsScopeProvider kind="event") delegating to the shared ${VIEW_NAME[sub]} component, which already renders <PageHeader/> itself — same event/umbrella shared-view split as the sibling below. The check greps the page.tsx file only, it can't see through the import.`,
    },
    {
      path: `/admin/umbrellas/[id]/operations${sub}`,
      reason: `Thin wrapper (OpsScopeProvider kind="umbrella") delegating to the shared ${VIEW_NAME[sub]} component, which already renders <PageHeader/> itself — an umbrella's Operations screens are the same shared view as its child events', just scoped differently. The check greps the page.tsx file only, it can't see through the import.`,
    },
  ])),
  ...([['details', 'UmbrellaDetails', 'Event Details'], ['reference-docs', 'UmbrellaReferenceDocs', 'Reference Documents'], ['access', 'UmbrellaAccessTab', 'Access']] as const).map(([sub, comp, label]) => ({
    path: `/admin/umbrellas/[id]/${sub}`,
    reason: `Thin server-component wrapper (admin check, then delegates to ${comp}) — the ${label} screen of the umbrella workspace renders <PageHeader/> itself inside ${comp}. The check greps the page.tsx file only, it can't see through the import.`,
  })),
  {
    path: '/dashboard',
    reason: 'My Dashboard (2026-10-01) — the post-login landing page, deliberately a custom welcome hero with a few module cards (RBAC-driven from the sidebar access list) rather than the standard title/description PageHeader. It is the first screen everyone sees and is not a module page.',
  },
]
export const PAGEHEADER_EXEMPT_PREFIXES: NavExclusionPrefix[] = []

export const GATE_EXEMPT: NavExclusion[] = []
export const GATE_EXEMPT_PREFIXES: NavExclusionPrefix[] = []

function matches(pathname: string, exact: NavExclusion[], prefixes: NavExclusionPrefix[]): boolean {
  if (exact.some(e => e.path === pathname)) return true
  return prefixes.some(p => pathname === p.prefix || pathname.startsWith(p.prefix + '/'))
}

export function isRegistryExempt(pathname: string): boolean {
  return matches(pathname, REGISTRY_EXEMPT, REGISTRY_EXEMPT_PREFIXES)
}

export function isPageHeaderExempt(pathname: string): boolean {
  return matches(pathname, PAGEHEADER_EXEMPT, PAGEHEADER_EXEMPT_PREFIXES)
}

export function isGateExempt(pathname: string): boolean {
  return matches(pathname, GATE_EXEMPT, GATE_EXEMPT_PREFIXES)
}
