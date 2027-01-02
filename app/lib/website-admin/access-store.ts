import { supabaseAdmin } from '@/app/lib/supabase'
import { siteProfile } from './profiles'

/* Changing who looks after the websites. Two rules: a website never ends up without an approver, and a handover moves every website or none. */
const approvers = () => supabaseAdmin.from('website_admin_approvers'), recipients = () => supabaseAdmin.from('website_admin_recipients')
type Row = { event_id: string; staff_id: string; added_by?: string | null }
const LAST = 'This is the only approver of this website who can use EventPilot. Add another approver first, then remove this one.'
/** Of these people, the ones who can still use EventPilot. Somebody who left does not count as an approver. */
async function active(ids: string[]): Promise<Set<string> | null> {
  if (!ids.length) return new Set()
  const { data, error } = await supabaseAdmin.from('staff_members').select('id, access_enabled').in('id', [...new Set(ids)])
  return error ? null : new Set((data ?? []).filter(p => p.access_enabled !== false).map(p => p.id as string))
}

export async function removeApprover(eventId: string, staffId: string): Promise<{ ok: true } | { error: string; status: number }> {
  const { data, error } = await approvers().select('event_id, staff_id, added_by').eq('event_id', eventId)
  if (error) return { error: 'The approvers could not be read, so nothing was changed.', status: 500 }
  const all = (data ?? []) as Row[], mine = all.find(r => r.staff_id === staffId)
  if (!mine) return { ok: true }
  const can = await active(all.map(r => r.staff_id)); if (!can) return { error: 'The approvers could not be checked, so nothing was changed.', status: 500 }
  const others = all.filter(r => r.staff_id !== staffId)
  if (!others.length || (can.has(staffId) && !others.some(r => can.has(r.staff_id)))) return { error: LAST, status: 409 }
  const gone = await approvers().delete().eq('event_id', eventId).eq('staff_id', staffId)
  if (gone.error) return { error: 'The approver could not be removed.', status: 500 }
  // Two people removing each other at the same moment: whoever finds nobody left puts their removal back.
  const left = await approvers().select('staff_id').eq('event_id', eventId)
  if (!left.error && !left.data.some(r => can.has(r.staff_id as string)) && can.has(staffId)) { await approvers().upsert([mine], { onConflict: 'event_id,staff_id', ignoreDuplicates: true }); return { error: LAST, status: 409 } }
  return { ok: true }
}

/** Does this person approve any website? Opens the Websites menu for them, and nothing else. */
export async function approvesAny(staffId: string): Promise<boolean> {
  if (!(await active([staffId]))?.has(staffId)) return false
  const { data, error } = await approvers().select('event_id').eq('staff_id', staffId).limit(1)
  return !error && !!data.length
}

/** The websites a person approves, by name. */
export async function websitesOf(staffId: string): Promise<{ id: string; name: string }[]> {
  const { data, error } = await approvers().select('event_id').eq('staff_id', staffId)
  if (error) throw new Error('The websites could not be read.')
  const ids = (data ?? []).map(r => r.event_id as string), { data: evs } = ids.length ? await supabaseAdmin.from('events').select('id, name').in('id', ids) : { data: [] }, names = new Map((evs ?? []).map(e => [e.id as string, e.name as string]))
  return (await Promise.all(ids.map(async id => ({ id, name: (await siteProfile(id).catch(() => null))?.name ?? names.get(id) ?? 'Website' })))).sort((a, b) => a.name.localeCompare(b.name))
}

/** Passes approving and being told about problems on every website to one person. The new person is added everywhere first, in one write, and checked; only then does the other one lose the role. If the
    last write fails both have it, which is safe, and doing it again finishes it. If the new person was removed meanwhile, the role goes back. */
export async function handOver(from: string, to: string): Promise<{ websites: string[] } | { error: string }> {
  if (from === to) return { error: 'Choose somebody else.' }
  if (!(await active([to]))?.has(to)) return { error: 'That person can’t use EventPilot, so nothing was changed.' }
  const [a, r] = await Promise.all([approvers().select('event_id, staff_id, added_by').eq('staff_id', from), recipients().select('event_id').eq('staff_id', from)])
  if (a.error || r.error) return { error: 'Your websites could not be read, so nothing was changed.' }
  const ids = (a.data ?? []).map(x => x.event_id as string), told = (r.data ?? []).map(x => x.event_id as string)
  if (!ids.length) return { error: 'You are not an approver of any website, so there is nothing to hand over.' }
  const rows = (list: string[]): Row[] => list.map(event_id => ({ event_id, staff_id: to, added_by: from })), once = { onConflict: 'event_id,staff_id', ignoreDuplicates: true }
  const first = told.length ? await recipients().upsert(rows(told), once) : { error: null }
  const second = first.error ? first : await approvers().upsert(rows(ids), once)
  const check = second.error ? null : await approvers().select('event_id').eq('staff_id', to).in('event_id', ids)
  if (!check || check.error || check.data.length !== ids.length) return { error: 'The handover did not go through. You still have your role. Try again.' }
  const gone = [await approvers().delete().eq('staff_id', from).in('event_id', ids), ...(told.length ? [await recipients().delete().eq('staff_id', from).in('event_id', told)] : [])]
  if (gone.some(g => g.error)) return { error: 'The new person has the role on every website, but yours could not be removed yet. Press Hand over again to finish.' }
  const after = await approvers().select('event_id, staff_id').in('event_id', ids), can = after.error ? null : await active(after.data.map(x => x.staff_id as string))
  const empty = can ? ids.filter(id => !after.data!.some(x => x.event_id === id && can.has(x.staff_id as string))) : []
  if (empty.length) { await approvers().upsert((a.data as Row[]).filter(x => empty.includes(x.event_id)), once); return { error: 'The new person lost the role again while this was running, so you still have yours where nobody else is left. Reload the page and try again.' } }
  return { websites: ids }
}
