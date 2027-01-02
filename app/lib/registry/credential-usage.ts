/* Which EventPilot modules each credential serves (2026-12-27), keyed by credential id from credentials.ts. Shown on Keys & Credentials so a
   renewal can be judged by what it would break. Not listed = "Platform" (shared). Names only. */
export const CREDENTIAL_USAGE: Record<string, string[]> = {
  'supabase-test': ['Finance Portal'],
  godaddy: ['Domains'], 'godaddy-write': ['Domains'],
  'cloudflare-dns': ['Domains', 'Email Senders'], 'microsoft-graph-domains': ['Domains', 'Email Senders'],
  'google-postmaster': ['Email Senders'], mailivery: ['Email Senders'], 'email-vault': ['Email Senders'],
  'microsoft-sso': ['Sign-in', 'System email'], 'azure-docs': ['Documents'], resend: ['System email'], turnstile: ['Forms'],
  gemini: ['Signals', 'AI features'], openai: ['AI features'], audo: ['Session Videos'], fal: ['Brand & Content'], photoroom: ['Brand & Content'], canva: ['Brand & Content'],
  firecrawl: ['Market Intelligence'], serper: ['Market Intelligence'], cloudconvert: ['Documents'],
  'r2-docuhub': ['DocuHub'], 'r2-session-videos': ['Session Videos'], 'r2-kb': ['Knowledge Base'], 'kb-intel-cron': ['Knowledge Base'],
  'google-site-ops': ['Website Admin'], 'github-app-dfs-website-admin': ['Website Admin'], 'google-ads-reporting': ['Website Admin'], 'hubspot-dfs-summary': ['Website Admin'], 'hubspot-forms': ['Website Admin'], 'hubspot-webhook': ['Website Admin'],
  'google-drive-picker': ['Documents'], 'youtube-oauth': ['Session Videos'], 'hubspot-social': ['Session Videos', 'Social publishing'], 'hubspot-crm': ['CRM'],
  'signals-cloudflare-trescon': ['Signals'], 'signals-cloudflare-difc': ['Signals'], 'signals-github-trescon': ['Signals'], 'signals-github-difc': ['Signals'],
  'website-code': ['Website Admin'], 'github-app-website-code': ['Website Admin'],
  'dfs-summary-ms-secret': ['Website Admin'], 'dfs-summary-cf-token': ['Website Admin'],
  'github-buildlog': ['Admin dashboard'], 'github-approver': ['PR Approvals'], 'github-pr-webhook': ['PR Approvals'],
  'teams-alerts': ['Task Manager'], 'staff-portal': ['People'], 'hrms-supabase': ['People', 'HR'], konfhub: ['Events'],
}
export const usedBy = (id: string): string[] => CREDENTIAL_USAGE[id] ?? ['Platform (shared)']
