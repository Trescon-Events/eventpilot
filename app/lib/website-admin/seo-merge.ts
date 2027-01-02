import type { SeoOverrides } from './seo-overrides'

/* Only the part that changes is put onto what is live now, so one person's save never undoes another's. Pure; used by the guided setup. The SEO screens send the whole form together with the version it
   started from, and are refused when that version is no longer the live one (seo-editor/route.ts). */
export type SeoPatch = { pages?: SeoOverrides['pages']; redirects?: SeoOverrides['redirects']; organization?: NonNullable<SeoOverrides['organization']>; event?: true }

export function mergeSeo(live: SeoOverrides, patch: SeoPatch): SeoOverrides {
  const pages = { ...live.pages }
  for (const [path, v] of Object.entries(patch.pages ?? {})) pages[path] = { ...pages[path], ...v }
  let redirects = [...live.redirects]
  for (const r of patch.redirects ?? []) {
    const to = redirects.find(x => x.from === r.to)?.to ?? r.to      // straight to the final page, never through a second redirect
    if (to === r.from) continue                                       // it would lead back to itself
    redirects = [...redirects.filter(x => x.from !== r.from).map(x => (x.to === r.from ? { ...x, to } : x)), { ...r, to }]
  }
  return { ...live, pages, redirects, ...(patch.organization ? { organization: patch.organization } : {}), ...(patch.event ? { event: true as const } : {}) }
}

/** A change that waited while something else went live was made from older settings: publishing it would undo the newer ones. */
export const isStale = (createdAt: string, livePublishedAt: string | null) => !!livePublishedAt && Date.parse(livePublishedAt) > Date.parse(createdAt)
