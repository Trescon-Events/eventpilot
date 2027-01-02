import type { NextRequest } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { canApprove, type WebsiteRole } from './access'
import { logWebsiteAudit } from './audit'
import { isStale } from './seo-merge'
import { sameJson } from './same-json'
import { liveVersion, markPublished, recordVersion } from './versions'

/* Approvers and admins put a setting live themselves; what an editor saves waits for one of them (Madhu, 1 Jan 2027). The role is read on the server for every request: the button only asks.
   Nobody's work is lost on the way: the form says which version it started from, a change that waits is never passed over, and everything is written to the activity log before it counts. */
export type Waiting = { id: string; by: string; byId: string | null; created_at: string; note: string | null; snapshot: unknown; restored_from: string | null }
export type Stop = { error: string; status: number; moved?: true; waiting?: true; keep?: true }      // keep = it may be on the website already, so the version stays as waiting until somebody puts it live once more

const PLACE: Record<string, string> = { tracking: 'Tracking', site_banner: 'Banners & pop-ups', seo: 'SEO' }
export async function staffName(id: string | null): Promise<string | null> {
  return id ? ((await supabaseAdmin.from('staff_members').select('name').eq('id', id).maybeSingle()).data?.name as string | undefined) ?? null : null
}
/** Who can decide about a change of an editor. */
export async function approverNames(eventId: string): Promise<string[]> {
  const { data } = await supabaseAdmin.from('website_admin_approvers').select('staff_id').eq('event_id', eventId), ids = (data ?? []).map(r => r.staff_id as string)
  const { data: staff } = ids.length ? await supabaseAdmin.from('staff_members').select('name, access_enabled').in('id', ids) : { data: [] }
  return (staff ?? []).filter(p => p.access_enabled !== false).map(p => p.name as string).sort()
}
/** The change that waits for approval, the newest first. Throws when it cannot be read: "could not read" must never look like "nothing is waiting". */
export async function waitingChange(eventId: string, kind: string, except?: string): Promise<Waiting | null> {
  const { data, error } = await supabaseAdmin.from('website_versions').select('id, snapshot, note, created_by, created_at, restored_from').eq('event_id', eventId).eq('kind', kind).eq('status', 'pending').order('created_at', { ascending: false })
  if (error) throw new Error('The waiting changes could not be read.')
  const v = (data ?? []).find(x => x.id !== except)
  return v ? { id: v.id as string, by: (await staffName(v.created_by as string | null)) ?? 'Somebody', byId: v.created_by as string | null, created_at: v.created_at as string, note: v.note as string | null, snapshot: v.snapshot, restored_from: v.restored_from as string | null } : null
}
/** What stands in the way of a save: a change that waits, or something that went live since the form was opened. `mine` = this save itself, when asked again just before it goes live. */
export async function inTheWay(eventId: string, kind: string, base: unknown, sid: string | null, mine?: string): Promise<Stop | null> {
  if (base === undefined) return { error: 'This page is from an older version of EventPilot. Reload it, then make the change again.', status: 409 }
  const w = await waitingChange(eventId, kind, mine)
  if (w) return { error: `Nothing was saved. ${w.byId && w.byId === sid ? 'Your own earlier change' : `A change by ${w.by}`} is still waiting. It has to be decided first: it is at the top of ${PLACE[kind] ?? 'this page'}.`, status: 409, waiting: true }
  const live = await liveVersion(eventId, kind)
  return (base ?? null) === (live?.id ?? null) ? null : { error: `Nothing was saved: this was changed${(n => (n ? ` by ${n}` : ''))(await staffName(live?.by ?? null))} after you opened the page. Reload the page to see it, then make your change again.`, status: 409, moved: true }
}
/** Takes back a save that did not go live, so that it does not stay behind as a change that waits. */
export const withdraw = async (id: string) => { await supabaseAdmin.from('website_versions').update({ status: 'rejected' }).eq('id', id).eq('status', 'pending') }
export const NOT_APPROVER: Stop = { error: 'You can’t put changes live on this website (any more), so nothing was saved. Reload the page and send the change to an approver.', status: 403 }

type Setting = { eventId: string; kind: string; action: string; sid: string | null }
/** Makes a waiting version the live one: first the activity log, then live. Null = done. createdAt = for a change that waited: it is refused when something newer went live since. */
export async function putLive(req: NextRequest, o: Setting & { id: string; createdAt?: string; next: unknown; via: string }): Promise<Stop | null> {
  const live = await liveVersion(o.eventId, o.kind)
  if (o.createdAt && isStale(o.createdAt, live?.publishedAt ?? null)) return { error: `This was changed${(n => (n ? ` by ${n}` : ''))(await staffName(live?.by ?? null))} after the change was made, and putting it live would undo that. Reject it, then make the change again.`, status: 409 }
  if (!(await logWebsiteAudit(req, { eventId: o.eventId, action: `${o.action}_publish_started`, targetType: 'website_version', targetId: o.id, before: live?.snapshot ?? null, after: o.next, note: o.via }))) return { error: 'This could not be written to the activity log, so nothing was changed.', status: 500 }
  if (!(await markPublished(o.id, o.sid))) return { error: 'This could not be put live. Nothing was changed.', status: 500 }
  await logWebsiteAudit(req, { eventId: o.eventId, action: `${o.action}_published`, targetType: 'website_version', targetId: o.id })
  return null
}
/** Saves one setting. free = a change everybody may put live, like a page title. publish = how this kind goes live, when marking it as live is not enough.
    `live` = the person pressed "Save and put live": only for approvers and admins, whatever the screen offered. Without it the change waits for an approver. */
export async function saveSetting(req: NextRequest, o: Setting & { role: WebsiteRole; live: boolean; base: unknown; next: unknown; empty: unknown; note?: string; restoredFrom?: string; free?: boolean; publish?: (id: string) => Promise<Stop | { message: string }> }): Promise<Stop | { live: boolean; id: string; message?: string }> {
  if (o.live && !o.free && !canApprove(o.role)) return NOT_APPROVER
  const stop = await inTheWay(o.eventId, o.kind, o.base, o.sid); if (stop) return stop
  const before = (await liveVersion(o.eventId, o.kind))?.snapshot ?? o.empty
  if (sameJson(before, o.next)) return { error: 'Nothing has changed.', status: 400 }
  const v = await recordVersion({ eventId: o.eventId, kind: o.kind, snapshot: o.next, note: o.note?.slice(0, 300) || undefined, createdBy: o.sid, status: 'pending', restoredFrom: o.restoredFrom ?? null })
  if (!v) return { error: 'The change could not be saved.', status: 500 }
  if (!o.live) { await logWebsiteAudit(req, { eventId: o.eventId, action: `${o.action}_submitted`, targetType: 'website_version', targetId: v.id, before, after: o.next }); return { live: false, id: v.id } }
  // Asked once more with the save already visible to others: of two people who press at the same moment, nobody overwrites the other.
  const stopped = await inTheWay(o.eventId, o.kind, o.base, o.sid, v.id)
  const done = stopped ?? (o.publish ? await o.publish(v.id) : await putLive(req, { ...o, id: v.id, via: 'put live by an approver' }))
  if (done && 'error' in done) { if (!done.keep) await withdraw(v.id); return done }
  return { live: true, id: v.id, message: done?.message }
}
