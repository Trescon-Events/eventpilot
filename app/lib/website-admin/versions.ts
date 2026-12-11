import { supabaseAdmin } from '@/app/lib/supabase'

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

/** Marks one version as the live one for its kind and supersedes the previously live one. */
export async function markPublished(versionId: string, approvedBy: string | null): Promise<boolean> {
  const { data: v } = await supabaseAdmin.from('website_versions').select('event_id, kind').eq('id', versionId).maybeSingle()
  if (!v) return false
  await supabaseAdmin.from('website_versions').update({ status: 'superseded' }).eq('event_id', v.event_id).eq('kind', v.kind).eq('status', 'published')
  const { error } = await supabaseAdmin.from('website_versions').update({ status: 'published', approved_by: approvedBy, published_at: new Date().toISOString() }).eq('id', versionId)
  return !error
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
