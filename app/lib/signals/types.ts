/* Signals: shared types. Pure (no server imports) so the UI and the tests can use them. */

export type SectionKey = 'search' | 'ads' | 'cloud' | 'code' | 'email' | 'domains'
export const SECTIONS: { key: SectionKey; label: string; blurb: string }[] = [
  { key: 'search', label: 'Search & indexing', blurb: 'Search Console and Google search notices: indexing, structured data, milestones.' },
  { key: 'ads', label: 'Ads & tracking', blurb: 'Google Ads, GA4 and tag notices: policy, payment, verification.' },
  { key: 'cloud', label: 'Cloud & billing', blurb: 'Google Cloud, Railway, Supabase, Resend and other bills, quotas and policy changes.' },
  { key: 'code', label: 'Code & hosting', blurb: 'GitHub and Cloudflare Pages: failed builds, security alerts, deploy problems.' },
  { key: 'email', label: 'Email & CRM', blurb: 'HubSpot, deliverability, DMARC and bounce reports.' },
  { key: 'domains', label: 'Domains & security', blurb: 'Domain and certificate expiry, credential renewals, security notices.' },
]

/* Level 0 log only | 1 the system acts and tells you | 2 the system changes something through a guarded change and tells you | 3 a person must act. */
export type Level = 0 | 1 | 2 | 3
export type Status = 'done_auto' | 'needs_human' | 'acknowledged' | 'resolved' | 'snoozed' | 'ignored'

export type Classified = {
  source: string
  kind: string
  section: SectionKey
  title: string
  summary: string
  facts: Record<string, string | number | boolean | null>
  site_domain: string | null
  deadline: string | null            // YYYY-MM-DD
}

export type Link = { label: string; url: string }
export type Step = { title: string; detail: string; link?: string }

/** What an email looks like to the classifier. Text is looked at in memory and never stored. */
export type MailInput = { subject: string; from: string; text: string }

/** Things that must never be done without a person, whatever a playbook says. */
export const NEVER_AUTOMATE = ['billing', 'security', 'permissions', 'legal', 'wording', 'dns'] as const
export type RiskTag = (typeof NEVER_AUTOMATE)[number]
