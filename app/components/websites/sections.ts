/* The pages of one website, in the order of the left panel. The slug is the last part of the address: /admin/websites/<id>/<slug>. */
export const SITE_SECTIONS = [
  { slug: 'changes', label: 'Changes', group: 'Monitor', help: 'After every change on the website: what EventPilot checked, and the steps that need you.' },
  { slug: 'traffic-alerts', label: 'Traffic alerts', group: 'Monitor', help: 'Tells the people under Access when visits or form leads change sharply.' },
  { slug: 'daily-summary', label: 'Daily summary', group: 'Monitor', help: 'One email a day with contacts and website visits.' },
  { slug: 'content-check', label: 'Content check', group: 'Monitor', help: 'Compares the words on the website with the event’s approved wording and figures.' },
  { slug: 'seo', label: 'SEO', group: 'Website', help: 'How Google sees this website, and the titles and descriptions it shows.' },
  { slug: 'forms', label: 'Forms', group: 'Website', help: 'The HubSpot forms on this website, compared with the approved setup. EventPilot only reads them.' },
  { slug: 'banners', label: 'Banners & pop-ups', group: 'Website', help: 'Announcements on the website, and when they appear.' },
  { slug: 'tracking', label: 'Tracking', group: 'Website', help: 'Which tracking tags may run on the website.' },
  { slug: 'ads', label: 'Ads & campaigns', group: 'Website', help: 'Campaign links and what the ads brought in.' },
  { slug: 'access', label: 'Access', group: 'Governance', help: 'Who puts changes live, and who is told about problems.' },
  { slug: 'code-access', label: 'Code access', group: 'Governance', help: 'Who can edit the website’s code.' },
  { slug: 'activity', label: 'Activity', group: 'Governance', help: 'Every change, with who made it and when.' },
  { slug: 'history', label: 'History', group: 'Governance', help: 'Every version that was published, and the ones waiting.' },
] as const
export type SectionSlug = (typeof SITE_SECTIONS)[number]['slug']
export const sectionBySlug = (slug: string) => SITE_SECTIONS.find(s => s.slug === slug) ?? null
/** 'site' = a page of one website; the other addresses under /admin/websites are about all of them. */
export function siteFromPath(path: string): { id: string; slug: string } | null {
  const m = path.match(/^\/admin\/websites\/([0-9a-f-]{36})(?:\/([a-z-]+))?\/?$/i)
  return m ? { id: m[1], slug: m[2] ?? '' } : null
}
