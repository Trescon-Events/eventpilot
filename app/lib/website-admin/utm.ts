import { homeUrl, relPath, scopeOf } from './scope'

/* UTM conventions and builder (pure; used by the Ads & campaigns tab). One convention so every campaign reports the same way:
   lowercase, no spaces, words joined with underscores; a fixed list of mediums. Google Ads campaigns keep their own names through auto-tagging, so they are exempt from the name rules. */

export const UTM_MEDIUMS: { value: string; label: string }[] = [
  { value: 'cpc', label: 'Paid search / Google Ads (cpc)' }, { value: 'paid-social', label: 'Paid social, e.g. LinkedIn or Meta ads (paid-social)' },
  { value: 'display', label: 'Display / banner ads (display)' }, { value: 'email', label: 'Email (email)' }, { value: 'social', label: 'Organic social post (social)' },
  { value: 'partner', label: 'Partner or sponsor link (partner)' }, { value: 'referral', label: 'Other website link (referral)' }, { value: 'qr', label: 'QR code (qr)' },
  { value: 'print', label: 'Print / on-site material (print)' }, { value: 'affiliate', label: 'Affiliate or ambassador (affiliate)' },
]
export const UTM_SOURCES = ['google', 'linkedin', 'meta', 'x', 'youtube', 'hubspot', 'newsletter', 'whatsapp', 'stackadapt']
export const STANDARD_MEDIUMS = new Set(UTM_MEDIUMS.map(m => m.value))
/** GA4's own default mediums and placeholders: never flagged. */
export const GA_DEFAULT_MEDIUMS = new Set(['organic', '(none)', '(not set)', 'ai-assistant'])

/** lowercase, spaces and punctuation to single underscores, trimmed */
export const slug = (s: string) => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60)

export type UtmInput = { base: string; source: string; medium: string; campaign: string; content?: string; term?: string }
/** Returns the tagged address, or the reason it cannot be built. `base` is a full https address or a path; on a website that lives in a folder, a path is taken inside that folder. */
export function buildUtm(i: UtmInput, siteUrl: string): { url: string } | { error: string } {
  let u: URL
  const site = scopeOf(siteUrl), typed = i.base.trim()
  const page = site && typed.startsWith('/') && !typed.startsWith('//') ? site.base + relPath(site.base, typed).slice(1) : typed
  try { u = new URL(page, site ? homeUrl(site) : siteUrl) } catch { return { error: 'Choose the page the link should open.' } }
  if (u.protocol !== 'https:') return { error: 'The link must be an https:// address.' }
  const source = slug(i.source), campaign = slug(i.campaign), medium = i.medium.trim()
  if (!source) return { error: 'Say where the link will be placed (the source), e.g. linkedin.' }
  if (!STANDARD_MEDIUMS.has(medium)) return { error: 'Choose a medium from the list.' }
  if (!campaign) return { error: 'Give the campaign a name.' }
  u.searchParams.set('utm_source', source); u.searchParams.set('utm_medium', medium); u.searchParams.set('utm_campaign', campaign)
  const content = slug(i.content ?? ''), term = slug(i.term ?? '')
  if (content) u.searchParams.set('utm_content', content); else u.searchParams.delete('utm_content')
  if (term) u.searchParams.set('utm_term', term); else u.searchParams.delete('utm_term')
  return { url: u.toString() }
}
