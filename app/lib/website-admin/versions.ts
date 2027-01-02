import { supabaseAdmin } from '@/app/lib/supabase'
import { sameJson } from './same-json'

export { sameJson }

/* Version store behind "Restore this version" (the WordPress-style revert). Every module that changes the live site saves the full state here when it publishes.
   Restoring never edits history: it creates a NEW version whose snapshot equals the old one (restored_from points at it), then the module publishes that
   like any other change — so the audit trail and the approval rule still apply, and a restore can itself be reverted.
   Foundation only: the modules that publish (tracking, SEO, banners, rosters) call recordVersion() / restoreSnapshot(). */

export type WebsiteVersion = {
  id: string; event_id: string; kind: string; snapshot: unknown; note: string | null
  status: 'draft' | 'pending' | 'published' | 'superseded' | 'rejected'
  created_by: string | null; approved_by: string | null; restored_from: string | null; created_at: string; published_at: string | null
}

export async function recordVersion(v: { eventId: string; kind: string; snapshot: unknown; note?: string; createdBy: string | null; status?: WebsiteVersion['status']; restoredFrom?: string | null }): Promise<WebsiteVersion | null> {
  const status = v.status ?? 'pending'
  const { data, error } = await supabaseAdmin.from('website_versions').insert({
    event_id: v.eventId, kind: v.kind, snapshot: v.snapshot, note: v.note ?? null, status, created_by: v.createdBy, restored_from: v.restoredFrom ?? null,
    published_at: status === 'published' ? new Date().toISOString() : null,
  }).select('*').single()
  if (error) { console.error('[website-versions] insert failed:', error.message); return null }
  return data as WebsiteVersion
}

/** Marks one version as the live one for its kind. The new one goes live FIRST and is checked; only then are the older ones set aside. If the second write fails, two versions are marked as live for a
    while and every reader takes the newest, so a website is never left without its settings. Only OLDER ones are set aside: two people publishing at the same moment cannot remove each other's. */
export async function markPublished(versionId: string, approvedBy: string | null): Promise<boolean> {
  const { data: v, error: readError } = await supabaseAdmin.from('website_versions').select('event_id, kind').eq('id', versionId).maybeSingle()
  if (readError || !v) return false
  const now = new Date().toISOString()
  const { data: done, error } = await supabaseAdmin.from('website_versions').update({ status: 'published', approved_by: approvedBy, published_at: now }).eq('id', versionId).select('id')
  if (error || !done?.length) { console.error('[website-versions] publish failed:', error?.message ?? 'nothing was updated'); return false }
  const { error: old } = await supabaseAdmin.from('website_versions').update({ status: 'superseded' }).eq('event_id', v.event_id).eq('kind', v.kind).eq('status', 'published').neq('id', versionId).lt('published_at', now)
  if (old) console.error('[website-versions] the version before is still marked as live; the newest one counts:', old.message)
  return true
}

/** The version that is live now. Throws when it cannot be read: "could not read" must never look like "nothing was ever published". */
export async function liveVersion(eventId: string, kind: string): Promise<{ id: string; snapshot: unknown; publishedAt: string | null; by: string | null } | null> {
  const { data, error } = await supabaseAdmin.from('website_versions').select('id, snapshot, published_at, created_by').eq('event_id', eventId).eq('kind', kind).eq('status', 'published').order('published_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw new Error('The saved settings could not be read.')
  return data ? { id: data.id as string, snapshot: data.snapshot, publishedAt: data.published_at as string | null, by: data.created_by as string | null } : null
}

export const SETUP_NOTE = 'Website setup'
export type SettingResult = { state: 'done' | 'already'; id: string } | { state: 'blocked'; id: string; by: string | null; at: string } | { state: 'failed'; error: string }
/** Publishes one setting for the guided setup, safe to run again after a failure part-way: what is live already counts as done, a version the setup left waiting is used instead of making another one, and a
    change somebody else has waiting is never overwritten or approved unseen (unless it says exactly the same). `audit` has to succeed before anything goes live. A setting that is built on what is live is
    given as a function: if something else goes live while this is being saved, it is built again on the newer version, so nobody's change is undone. */
export async function publishSetting(o: { eventId: string; kind: string; snapshot: unknown | ((live: unknown) => unknown); sid: string | null; audit: (versionId: string, before: unknown, after: unknown) => Promise<boolean> }): Promise<SettingResult> {
  for (let tries = 0; tries < 4; tries++) {
    const live = await liveVersion(o.eventId, o.kind), snapshot = typeof o.snapshot === 'function' ? (o.snapshot as (live: unknown) => unknown)(live?.snapshot ?? null) : o.snapshot
    if (live && sameJson(live.snapshot, snapshot)) return { state: 'already', id: live.id }
    const { data, error } = await supabaseAdmin.from('website_versions').select('id, snapshot, note, created_by, created_at').eq('event_id', o.eventId).eq('kind', o.kind).eq('status', 'pending').order('created_at', { ascending: false })
    if (error) return { state: 'failed', error: 'The waiting changes could not be read.' }
    const waiting = (data ?? []) as { id: string; snapshot: unknown; note: string | null; created_by: string | null; created_at: string }[]
    let use = waiting.find(w => sameJson(w.snapshot, snapshot))?.id ?? null
    const foreign = waiting.find(w => w.id !== use && w.note !== SETUP_NOTE)
    if (foreign) return { state: 'blocked', id: foreign.id, by: foreign.created_by, at: foreign.created_at }
    const left = waiting.filter(w => w.id !== use).map(w => w.id)      // an earlier attempt with other choices, or built on an older version
    if (left.length) { const r = await supabaseAdmin.from('website_versions').update({ status: 'rejected', approved_by: o.sid }).in('id', left).eq('status', 'pending'); if (r.error) return { state: 'failed', error: 'An earlier attempt could not be cleared.' } }
    if (!use) use = (await recordVersion({ eventId: o.eventId, kind: o.kind, snapshot, note: SETUP_NOTE, createdBy: o.sid, status: 'pending' }))?.id ?? null
    if (!use) return { state: 'failed', error: 'The setting could not be saved.' }
    if (!(await o.audit(use, live?.snapshot ?? null, snapshot))) return { state: 'failed', error: 'The change could not be written to the activity log, so nothing was published.' }
    if ((await liveVersion(o.eventId, o.kind))?.id !== live?.id) continue
    if (!(await markPublished(use, o.sid))) return { state: 'failed', error: 'The setting was saved, but it could not be put live.' }
    return { state: 'done', id: use }
  }
  return { state: 'failed', error: 'Somebody else is changing the same setting right now.' }
}

export async function listVersions(eventId: string, kind?: string, limit = 50): Promise<WebsiteVersion[]> {
  let q = supabaseAdmin.from('website_versions').select('*').eq('event_id', eventId).order('created_at', { ascending: false }).limit(limit)
  if (kind) q = q.eq('kind', kind)
  const { data } = await q
  return (data ?? []) as WebsiteVersion[]
}

/** Creates the "restore" version (status pending); the caller's module then runs its normal publish + approval on it. */
export async function restoreSnapshot(versionId: string, actorId: string | null, note?: string): Promise<WebsiteVersion | null> {
  const { data: old } = await supabaseAdmin.from('website_versions').select('*').eq('id', versionId).maybeSingle()
  if (!old) return null
  return recordVersion({ eventId: old.event_id as string, kind: old.kind as string, snapshot: old.snapshot, note: note ?? `Restored version from ${String(old.created_at).slice(0, 16).replace('T', ' ')}`, createdBy: actorId, status: 'pending', restoredFrom: old.id as string })
}
