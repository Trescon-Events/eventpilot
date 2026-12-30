/* How My Dashboard groups every module a person can open (2026-12-27). Keys are module registry keys.
   A module not listed here still appears, under "More", so a new module can never go missing.
   Order inside a group is the order below. Keep AI Learning in "Parked" until it is used again. */
export const DASHBOARD_GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Events & delivery', keys: ['events', 'admin-umbrellas', 'bespoke-tracker', 'operations', 'pr-media', 'press-releases', 'task-manager', 'task-manager-admin', 'my-pilots', 'admin-pilots', 'showcall', 'session-videos'] },
  { title: 'Websites & marketing', keys: ['websites', 'site-builder', 'website-builder', 'marketing', 'email-senders', 'content', 'content-approvals', 'market-intel', 'brand-studio', 'tresagent'] },
  { title: 'Domains, security & monitoring', keys: ['domains', 'signals', 'admin-keys', 'credits', 'vendor-accounts', 'admin-global-integrations', 'admin-google-connection', 'admin-security', 'dev-approvals', 'platform-api-tokens'] },
  { title: 'People & access', keys: ['admin-people', 'admin-access-center', 'admin-org-wide-access', 'admin-review-queue', 'hr', 'my-hr', 'timesheets', 'team-dashboard'] },
  { title: 'Finance & commercial', keys: ['finance', 'commercial', 'proposal-creator', 'per-creator', 'smart-excel', 'crm-admin'] },
  { title: 'Brand & content', keys: ['bc-brand-book', 'bc-fonts', 'bc-creative-standards', 'bc-style-guide', 'bc-company-profile', 'docuhub', 'email-templates', 'form-templates'] },
  { title: 'Tools & knowledge', keys: ['toolkit', 'kb', 'knowledge-assistant', 'insights', 'admin-reviews', 'docs', 'pilot-ai'] },
  { title: 'Parked (AI Learning)', keys: ['my-learning', 'course-library', 'ai-community', 'leaderboard', 'course-manager', 'ai-course-gen'] },
]

/** Modules deliberately not shown as dashboard tiles, with the reason. */
export const DASHBOARD_EXEMPT: Record<string, string> = {
  dashboard: 'the dashboard itself',
  eventpilot: 'points back at the dashboard',
  admin: 'old combined admin page; /admin now opens the dashboard',
  'bc-home': 'shown as the Brand & Content quick card',
}
