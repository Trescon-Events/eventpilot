import { supabaseAdmin } from '@/app/lib/supabase'

/* A website that is being set up is registered early, because EventPilot can only read a registered website. Until it goes live it stays out of the daily email and the daily checks, which would report it as
   broken. Kept as a mark of its own in website_content_state, not as a state of the website: two live websites have had the state 'registered' since 2026.
   The mark alone says "not finished", so a setup that broke off half-way is visible. It only keeps a website quiet for a while: a forgotten setup never leaves a website unwatched. */
const PATH = '__in_setup__', LAUNCHED = 'launched', DAY = 86_400_000
const table = () => supabaseAdmin.from('website_content_state')
export type Mark = { by: string; launched: boolean; at: string }
/** Quiet for 14 days while somebody works on the steps, and for one day once it started to go live. */
export const isQuiet = (m: Mark, now: number) => now - Date.parse(m.at) < (m.launched ? 1 : 14) * DAY

export async function marksInSetup(): Promise<Map<string, Mark>> {
  const { data, error } = await table().select('event_id, content_hash, findings, checked_at').eq('path', PATH)
  if (error) throw new Error('The websites in setup could not be read.')
  return new Map((data ?? []).map(r => [r.event_id as string, { by: (r.findings as { by?: string } | null)?.by ?? '', launched: r.content_hash === LAUNCHED, at: String(r.checked_at) }]))
}
/** Every website whose setup is not finished, however old. */
export const websitesInSetup = async () => new Set((await marksInSetup()).keys())
/** For the daily jobs: the websites to leave alone today. If the marks cannot be read, every website is checked as usual: watching one too many is better than watching none. */
export const quietWebsites = async () => { try { return new Set([...await marksInSetup()].filter(([, m]) => isQuiet(m, Date.now())).map(([id]) => id)) } catch (e) { console.error('[site-in-setup]', e instanceof Error ? e.message : e); return new Set<string>() } }
export async function markInSetup(eventId: string, by = ''): Promise<boolean> {
  const { error } = await table().upsert({ event_id: eventId, path: PATH, content_hash: 'open', findings: { by }, checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
  return !error
}
/** It starts to go live now. Nothing happens for a website that is not marked. */
export async function markLaunched(eventId: string): Promise<boolean> {
  const { error } = await table().update({ content_hash: LAUNCHED, checked_at: new Date().toISOString() }).eq('event_id', eventId).eq('path', PATH)
  return !error
}
export async function leaveSetup(eventId: string): Promise<boolean> {
  const { error } = await table().delete().eq('event_id', eventId).eq('path', PATH)
  return !error
}
