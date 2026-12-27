/* Publishing approved short clips — pure helpers, safe for the browser too. */

export type PubStatus = 'preparing' | 'queued' | 'scheduled' | 'published' | 'failed' | 'cancelled'
export const ACTIVE: PubStatus[] = ['preparing', 'queued', 'scheduled', 'published']   // a channel with one of these does not get the same clip again

/** One word for what a platform identifier is. */
export const PLATFORM_LABEL: Record<string, string> = {
  'instagram-standalone': 'Instagram', instagram: 'Instagram', 'linkedin-page': 'LinkedIn', linkedin: 'LinkedIn', x: 'X', youtube: 'YouTube',
  twitter: 'X', facebook: 'Facebook', tiktok: 'TikTok',   // HubSpot network names (lower-cased)
}

/** X allows 280 characters: the title, then as many whole sentences of the description as fit. */
export function xCaption(title: string, summary: string | null, limit = 270): string {
  const head = title.trim()
  const sentences = (summary ?? '').replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? []
  let out = head
  for (const s of sentences) {
    const next = `${out}\n\n${s.trim()}`
    if (next.length > limit) break
    out = next
  }
  return out.length > limit ? out.slice(0, limit - 1).trimEnd() + '…' : out
}

/** The text a channel starts with; the producer edits it before publishing. */
export function defaultCaption(platform: string, title: string, summary: string | null): string {
  if (platform === 'x' || platform === 'twitter') return xCaption(title, summary)
  if (platform === 'youtube') return [summary?.trim() || title, '#Shorts'].join('\n\n')
  return [title.trim(), summary?.trim()].filter(Boolean).join('\n\n')
}

export const youtubeTitle = (title: string) => title.replace(/[<>]/g, '').trim().slice(0, 100)
