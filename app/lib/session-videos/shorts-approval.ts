import { createHash, randomBytes } from 'node:crypto'
import { supabaseAdmin } from '@/app/lib/supabase'
import { presignGet } from './storage'
import { eventStaffChoices } from '@/app/lib/content/public-figures-review'
import { senderFor, siteUrl } from '@/app/lib/badges/client-approval'
import { renderEmailTemplate } from '@/app/lib/email/render-template'
import { sendGraphMail } from '@/app/lib/email/graph-mail'
import { sendSystemMail } from '@/app/lib/email/system-mail'
import { notifyStaff } from '@/app/lib/notify'
import type { CapLine, ShortPlan } from './shorts-logic'

/* Short clips — shortlist and approval (1 Dec 2026). The same two rounds as the full session videos (publish.ts):
   internal — colleagues the producer picks; EVERYONE must submit;   client — the event's client approval contacts; the FIRST submission settles it.
   Either round can be marked "Not required". The difference: a reviewer answers EACH clip (approve / approve with comments / request changes /
   reject, with a comment) and submits once — Submit is only possible when every clip has an answer.
   A round covers the shortlisted clips that still need that round. An answer counts only for the version it was given for: if a clip's title,
   captions, cover or render change afterwards, that clip (only) needs a new round. Approved clips are simply marked approved. */

export class ShortsApprovalError extends Error { constructor(message: string, public status = 400) { super(message) } }
export type Layer = 'internal' | 'client'
export type Decision = 'approved' | 'approved_with_comments' | 'changes_requested' | 'rejected'
const DECISIONS: Decision[] = ['approved', 'approved_with_comments', 'changes_requested', 'rejected']
const LINK_TTL_MS = 21 * 24 * 60 * 60 * 1000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const now = () => new Date().toISOString()
const actor = (id: string | null | undefined) => (id && UUID.test(id) ? id : null)
export const shortsReviewLink = (token: string) => `${siteUrl()}/public/shorts-review/${token}`
const isOk = (d: string | null | undefined) => d === 'approved' || d === 'approved_with_comments'
/** Worst answer wins when several reviewers answered the same clip. */
const RANK: Record<Decision, number> = { approved: 0, approved_with_comments: 1, changes_requested: 2, rejected: 3 }

type ShortRow = Record<string, unknown> & { id: string; title: string; captions_rev: number; files: Record<string, string | number> | null; status: string; shortlisted: boolean; rank: number }
/** The version of a clip a reviewer sees: title, description, captions, cover and the rendered masters. */
export const shortFingerprint = (s: ShortRow) => {
  const f = (s.files ?? {}) as Record<string, string | number>
  return createHash('sha1').update([s.title, s.summary ?? '', s.captions_rev, f.cover_v ?? 0, f.cover_9x16 ?? '', f.master_9x16 ?? '', f.master_16x9 ?? ''].join('|')).digest('hex').slice(0, 16)
}

async function videoRow(eventId: string, id: string) {
  const { data } = await supabaseAdmin.from('session_videos').select('*').eq('id', id).eq('event_id', eventId).maybeSingle()
  if (!data) throw new ShortsApprovalError('Video not found.', 404)
  return data as Record<string, unknown> & { id: string; event_id: string; agenda_session_id: string | null }
}

// ── state (producer side) ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type ClipLayer = { state: 'none' | 'in_review' | Decision | 'changed' | 'exempt'; comments: Array<{ name: string; decision: Decision; comment: string | null }> }
export type ClipApproval = { internal: ClipLayer; client: ClipLayer; approved: boolean }
type RoundView = { id: string; status: string; sent_at: string; sent_by_name: string | null; resolved_by_name: string | null; message: string | null; clips: number; recipients: Array<{ name: string; email: string; status: string; submitted_at: string | null; last_opened_at: string | null }> }

export async function shortsApprovalState(eventId: string, videoId: string) {
  const v = await videoRow(eventId, videoId)
  const { data: shorts } = await supabaseAdmin.from('session_video_shorts').select('id, title, summary, captions_rev, files, status, shortlisted, rank').eq('session_video_id', videoId)
  const { data: rounds } = await supabaseAdmin.from('short_approval_rounds').select('*').eq('session_video_id', videoId).neq('status', 'withdrawn').order('sent_at', { ascending: false })
  const roundIds = (rounds ?? []).map(r => r.id as string)
  const [{ data: items }, { data: recips }] = await Promise.all([
    roundIds.length ? supabaseAdmin.from('short_approval_items').select('*').in('round_id', roundIds) : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    roundIds.length ? supabaseAdmin.from('short_approval_recipients').select('id, round_id, name, email, status, submitted_at, last_opened_at').in('round_id', roundIds).order('name') : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
  ])
  const recIds = (recips ?? []).map(r => r.id as string)
  const { data: answers } = recIds.length ? await supabaseAdmin.from('short_approval_answers').select('*').in('recipient_id', recIds) : { data: [] as Array<Record<string, unknown>> }
  const exempt = (layer: Layer) => (v[`shorts_${layer}_exempt_at`] as string | null) ? { at: v[`shorts_${layer}_exempt_at`] as string, by: (v[`shorts_${layer}_exempt_by_name`] as string | null) ?? null } : null

  const clips: Record<string, ClipApproval> = {}
  for (const s of (shorts ?? []) as ShortRow[]) {
    const fp = shortFingerprint(s)
    const layerOf = (layer: Layer): ClipLayer => {
      if (exempt(layer)) return { state: 'exempt', comments: [] }
      // the newest round of this layer that included the clip
      const r = (rounds ?? []).find(x => x.layer === layer && (items ?? []).some(i => i.round_id === x.id && i.short_id === s.id))
      if (!r) return { state: 'none', comments: [] }
      const it = (items ?? []).find(i => i.round_id === r.id && i.short_id === s.id)!
      const comments = (answers ?? []).filter(a => a.short_id === s.id && (recips ?? []).some(p => p.id === a.recipient_id && p.round_id === r.id))
        .map(a => ({ name: ((recips ?? []).find(p => p.id === a.recipient_id)?.name as string) ?? '', decision: a.decision as Decision, comment: (a.comment as string | null) ?? null }))
      if (it.fingerprint !== fp) return { state: 'changed', comments }
      if (r.status === 'pending') return { state: 'in_review', comments }
      return { state: ((it.outcome as Decision | null) ?? 'in_review'), comments }
    }
    const internal = layerOf('internal'), client = layerOf('client')
    const ok = (l: ClipLayer) => l.state === 'exempt' || isOk(l.state)
    clips[s.id] = { internal, client, approved: ok(internal) && ok(client) }
  }
  const roundView = (layer: Layer): RoundView | null => {
    const r = (rounds ?? []).find(x => x.layer === layer); if (!r) return null
    return {
      id: r.id as string, status: r.status as string, sent_at: r.sent_at as string, sent_by_name: (r.sent_by_name as string | null) ?? null, resolved_by_name: (r.resolved_by_name as string | null) ?? null,
      message: (r.message as string | null) ?? null, clips: (items ?? []).filter(i => i.round_id === r.id).length,
      recipients: (recips ?? []).filter(p => p.round_id === r.id).map(p => ({ name: p.name as string, email: p.email as string, status: p.status as string, submitted_at: (p.submitted_at as string | null) ?? null, last_opened_at: (p.last_opened_at as string | null) ?? null })),
    }
  }
  // which shortlisted, rendered clips would go into a new round of each layer
  // never reviewed, or changed since its last review (a clip with changes requested / rejected goes again only once it has been edited)
  const eligible = (layer: Layer) => ((shorts ?? []) as ShortRow[]).filter(s => s.shortlisted && s.status === 'ready' && ['none', 'changed'].includes(clips[s.id][layer].state)
    && (layer === 'internal' || clips[s.id].internal.state === 'exempt' || isOk(clips[s.id].internal.state))).map(s => s.id)

  const [staff, { data: contacts }, { data: settings }] = await Promise.all([
    eventStaffChoices(v.event_id),
    supabaseAdmin.from('event_client_approval_contacts').select('id, name, email, is_primary').eq('event_id', v.event_id).order('is_primary', { ascending: false }).order('name'),
    supabaseAdmin.from('session_video_settings').select('default_reviewer_ids').eq('event_id', v.event_id).maybeSingle(),
  ])
  return {
    clips,
    layers: { internal: { exempt: exempt('internal'), round: roundView('internal'), eligible: eligible('internal') }, client: { exempt: exempt('client'), round: roundView('client'), eligible: eligible('client') } },
    staff, clientContacts: (contacts ?? []) as Array<{ id: string; name: string; email: string; is_primary: boolean }>,
    defaultReviewerIds: ((settings?.default_reviewer_ids as string[] | null) ?? []),
  }
}

// ── producer actions ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function sendShortsRound(eventId: string, videoId: string, layer: Layer, opts: { ids: string[]; message?: string | null }, sid: string | null): Promise<{ sent: number; emailed: number; clips: number }> {
  const st = await shortsApprovalState(eventId, videoId)
  const clipIds = st.layers[layer].eligible
  if (!clipIds.length) throw new ShortsApprovalError(layer === 'internal' ? 'No shortlisted clips need an internal review — shortlist some first.' : 'No clips are ready for the client yet: they need internal approval (or mark internal Not required).', 409)
  const ids = [...new Set(opts.ids.filter(x => UUID.test(x)))]
  if (!ids.length) throw new ShortsApprovalError(layer === 'internal' ? 'Pick at least one colleague.' : 'Pick at least one client approver.')
  const people = layer === 'internal'
    ? st.staff.filter(s => ids.includes(s.id)).map(s => ({ staff_id: s.id as string | null, name: s.name, email: s.email }))
    : st.clientContacts.filter(c => ids.includes(c.id)).map(c => ({ staff_id: null as string | null, name: c.name, email: c.email }))
  if (!people.filter(p => p.email).length) throw new ShortsApprovalError('None of the chosen people have an email address.')
  const v = await videoRow(eventId, videoId)

  await supabaseAdmin.from('short_approval_rounds').update({ status: 'withdrawn', resolved_at: now() }).eq('session_video_id', videoId).eq('layer', layer).eq('status', 'pending')
  const sender = await senderFor(sid)
  const { data: round, error } = await supabaseAdmin.from('short_approval_rounds').insert({
    session_video_id: videoId, layer, message: opts.message?.trim() || null, sent_by: actor(sender.staffId ?? sid), sent_by_name: sender.name, sent_by_email: sender.email,
  }).select('id').single()
  if (error && /duplicate key|uq_short_rounds_one_pending/.test(error.message)) throw new ShortsApprovalError('Someone sent this review at the same moment — refresh to see it.', 409)
  if (error || !round) throw new ShortsApprovalError(error?.message ?? 'Could not create the round.', 500)
  const { data: rows } = await supabaseAdmin.from('session_video_shorts').select('id, title, summary, captions_rev, files, status, shortlisted, rank').in('id', clipIds)
  await supabaseAdmin.from('short_approval_items').insert(((rows ?? []) as ShortRow[]).map(s => ({ round_id: round.id, short_id: s.id, fingerprint: shortFingerprint(s) })))
  const recips = people.filter(p => p.email).map(p => ({ round_id: round.id, staff_id: p.staff_id, name: p.name, email: p.email, token: randomBytes(24).toString('hex'), token_expires_at: new Date(Date.now() + LINK_TTL_MS).toISOString() }))
  await supabaseAdmin.from('short_approval_recipients').insert(recips)

  const ctx = await mailContext(v)
  let emailed = 0
  for (const r of recips) {
    if (await sendReviewEmail({ to: r.email, name: r.name, layer, token: r.token, ctx, sender, message: opts.message ?? null, clips: clipIds.length })) {
      emailed++; await supabaseAdmin.from('short_approval_recipients').update({ notified_at: now() }).eq('token', r.token)
    }
  }
  return { sent: recips.length, emailed, clips: clipIds.length }
}

export async function withdrawShortsRound(eventId: string, videoId: string, layer: Layer): Promise<void> {
  await videoRow(eventId, videoId)
  await supabaseAdmin.from('short_approval_rounds').update({ status: 'withdrawn', resolved_at: now() }).eq('session_video_id', videoId).eq('layer', layer).eq('status', 'pending')
}

export async function setShortsExempt(eventId: string, videoId: string, layer: Layer, on: boolean, sid: string | null): Promise<void> {
  await videoRow(eventId, videoId)
  const who = on ? (await senderFor(sid)).name : null
  await supabaseAdmin.from('session_videos').update({ [`shorts_${layer}_exempt_at`]: on ? now() : null, [`shorts_${layer}_exempt_by_name`]: who, updated_at: now() }).eq('id', videoId)
}

// ── reviewer side (public, by token) ────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function byToken(token: string) {
  if (!/^[0-9a-f]{48}$/.test(token)) return null
  const { data: rec } = await supabaseAdmin.from('short_approval_recipients').select('*').eq('token', token).maybeSingle()
  if (!rec) return null
  const { data: round } = await supabaseAdmin.from('short_approval_rounds').select('*').eq('id', rec.round_id).maybeSingle()
  if (!round) return null
  const { data: v } = await supabaseAdmin.from('session_videos').select('*').eq('id', round.session_video_id).maybeSingle()
  if (!v) return null
  return { rec, round, v: v as Record<string, unknown> & { id: string; event_id: string; agenda_session_id: string | null } }
}

export async function shortsReviewView(token: string) {
  const f = await byToken(token)
  if (!f) return { error: 'This review link is not valid. Ask the sender for a new one.', status: 404 as const }
  const { rec, round, v } = f
  if (Date.parse(rec.token_expires_at as string) < Date.now()) return { error: 'This review link has expired. Ask the sender for a new one.', status: 410 as const }
  await supabaseAdmin.from('short_approval_recipients').update({ last_opened_at: now() }).eq('id', rec.id)
  const ctx = await mailContext(v)
  const { data: items } = await supabaseAdmin.from('short_approval_items').select('*').eq('round_id', round.id)
  const { data: shorts } = await supabaseAdmin.from('session_video_shorts').select('*').in('id', (items ?? []).map(i => i.short_id as string)).order('rank')
  const { data: mine } = await supabaseAdmin.from('short_approval_answers').select('*').eq('recipient_id', rec.id)
  const { data: st } = await supabaseAdmin.from('event_thumbnail_settings').select('shorts_config').eq('event_id', v.event_id).maybeSingle()
  let others: Array<{ name: string; status: string; answers: Record<string, { decision: Decision; comment: string | null }> }> = []
  if (round.layer === 'internal') {
    const { data: o } = await supabaseAdmin.from('short_approval_recipients').select('id, name, status').eq('round_id', round.id).neq('id', rec.id).order('name')
    const { data: oa } = o?.length ? await supabaseAdmin.from('short_approval_answers').select('*').in('recipient_id', o.map(x => x.id as string)) : { data: [] }
    others = (o ?? []).map(x => ({ name: x.name as string, status: x.status as string, answers: Object.fromEntries((oa ?? []).filter(a => a.recipient_id === x.id).map(a => [a.short_id as string, { decision: a.decision as Decision, comment: (a.comment as string | null) ?? null }])) }))
  }
  const accent = ((st?.shorts_config as { accent?: string } | null)?.accent) ?? null
  const clips = await Promise.all((shorts ?? []).map(async s => {
    const files = (s.files ?? {}) as Record<string, string>, plan = s.plan as ShortPlan
    const it = (items ?? []).find(i => i.short_id === s.id)!
    const changed = it.fingerprint !== shortFingerprint(s as ShortRow)
    return {
      id: s.id as string, title: s.title as string, summary: (s.summary as string | null) ?? null, duration_s: Number(s.duration_s),
      teaser: ((s.captions as CapLine[]).find(l => l.part === 'teaser')?.words ?? []).map(w => w.w).join(' '),
      preview: !changed && files.preview_9x16 ? await presignGet(files.preview_9x16, 6 * 3600).catch(() => null) : null,
      cover_9x16: files.cover_9x16 ? await presignGet(files.cover_9x16, 6 * 3600).catch(() => null) : null,
      cover_16x9: files.cover_16x9 ? await presignGet(files.cover_16x9, 6 * 3600).catch(() => null) : null,
      captions: s.captions as CapLine[], split: plan.split, total: plan.dur.total, changed,
      outcome: (it.outcome as Decision | null) ?? null,
      mine: (mine ?? []).find(a => a.short_id === s.id) ? { decision: (mine ?? []).find(a => a.short_id === s.id)!.decision as Decision, comment: ((mine ?? []).find(a => a.short_id === s.id)!.comment as string | null) ?? null } : null,
    }
  }))
  return {
    layer: round.layer as Layer, event_name: ctx.eventName, session_title: ctx.sessionTitle, recipient_name: rec.name as string, accent,
    round_status: round.status as string, resolved_by_name: (round.resolved_by_name as string | null) ?? null, my_status: rec.status as string,
    sent_by_name: (round.sent_by_name as string | null) ?? null, message: (round.message as string | null) ?? null, others, clips,
    rule: round.layer === 'internal' ? 'Everyone asked needs to submit their answers.' : 'Only one of you needs to answer; the first submission settles it.',
  }
}

export async function submitShortsReview(token: string, answers: Array<{ short_id: string; decision: string; comment?: string | null }>): Promise<{ ok: true } | { error: string; status: number }> {
  const f = await byToken(token)
  if (!f) return { error: 'This review link is not valid.', status: 404 }
  const { rec, round, v } = f
  if (Date.parse(rec.token_expires_at as string) < Date.now()) return { error: 'This review link has expired.', status: 410 }
  if (round.status === 'withdrawn') return { error: 'This review was replaced — you will get a new link.', status: 409 }
  if (round.status !== 'pending') return { error: round.layer === 'client' ? `${round.resolved_by_name ?? 'A colleague'} has already answered for your team.` : 'This review is already closed.', status: 409 }
  if (rec.status !== 'pending') return { error: 'You have already submitted.', status: 409 }
  const { data: items } = await supabaseAdmin.from('short_approval_items').select('short_id').eq('round_id', round.id)
  const want = new Set((items ?? []).map(i => i.short_id as string))
  const got = new Map<string, { decision: Decision; comment: string | null }>()
  for (const a of answers ?? []) {
    if (!a || !want.has(a.short_id) || !DECISIONS.includes(a.decision as Decision)) continue
    const c = (a.comment ?? '').trim().slice(0, 4000) || null
    if ((a.decision === 'approved_with_comments' || a.decision === 'changes_requested') && !c) return { error: 'Please write a comment for every clip you approve with comments or want changed.', status: 400 }
    got.set(a.short_id, { decision: a.decision as Decision, comment: c })
  }
  if (got.size !== want.size) return { error: 'Please answer every clip before submitting.', status: 400 }
  const { data: claimed } = await supabaseAdmin.from('short_approval_recipients').update({ status: 'submitted', submitted_at: now() }).eq('id', rec.id).eq('status', 'pending').select('id')
  if (!claimed?.length) return { error: 'You have already submitted.', status: 409 }
  await supabaseAdmin.from('short_approval_answers').insert([...got].map(([short_id, a]) => ({ recipient_id: rec.id, short_id, decision: a.decision, comment: a.comment })))

  // Settle: client — this submission decides; internal — once everyone has submitted, each clip takes its worst answer.
  let settle = round.layer === 'client'
  if (!settle) { const { data: all } = await supabaseAdmin.from('short_approval_recipients').select('status').eq('round_id', round.id); settle = (all ?? []).every(r => r.status === 'submitted') }
  if (settle) {
    const { data: done } = await supabaseAdmin.from('short_approval_rounds').update({ status: 'completed', resolved_at: now(), resolved_by_name: round.layer === 'client' ? rec.name : null }).eq('id', round.id).eq('status', 'pending').select('id')
    if (!done?.length) {
      if (round.layer === 'client') { await notifyProducer(v, round, rec.name as string, got, false); return { error: 'A colleague submitted for your team a moment before you. Your answers were passed on to the producer.', status: 409 } }
      return { ok: true }
    }
    const { data: recips } = await supabaseAdmin.from('short_approval_recipients').select('id').eq('round_id', round.id).eq('status', 'submitted')
    const { data: all } = await supabaseAdmin.from('short_approval_answers').select('short_id, decision').in('recipient_id', round.layer === 'client' ? [rec.id as string] : (recips ?? []).map(r => r.id as string))
    for (const id of want) {
      const ds = (all ?? []).filter(a => a.short_id === id).map(a => a.decision as Decision)
      const outcome = ds.sort((a, b) => RANK[b] - RANK[a])[0] ?? null
      if (outcome) await supabaseAdmin.from('short_approval_items').update({ outcome }).eq('round_id', round.id).eq('short_id', id)
    }
    await notifyProducer(v, round, rec.name as string, got, true)
  }
  return { ok: true }
}

// ── email ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function mailContext(v: { event_id: string; agenda_session_id: string | null }) {
  const [{ data: ev }, { data: ses }] = await Promise.all([
    supabaseAdmin.from('events').select('name, public_name').eq('id', v.event_id).maybeSingle(),
    v.agenda_session_id ? supabaseAdmin.from('event_agenda_sessions').select('title').eq('id', v.agenda_session_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  return { eventName: ((ev?.public_name as string | null) || (ev?.name as string | null)) ?? 'the event', sessionTitle: (ses?.title as string | null) ?? 'Session', pagePath: `/admin/events/${v.event_id}/session-videos/${v.agenda_session_id ?? ''}/shorts` }
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/* eslint-disable no-restricted-syntax -- email HTML needs literal colours */
async function sendReviewEmail(a: { to: string; name: string; layer: Layer; token: string; ctx: Awaited<ReturnType<typeof mailContext>>; sender: { name: string; email: string | null }; message: string | null; clips: number }): Promise<boolean> {
  const first = esc(a.name.split(' ')[0] || a.name)
  const rule = a.layer === 'internal' ? 'Everyone on this review needs to submit before the clips go to the client.' : 'Only one of you needs to answer.'
  const body = `<p>Dear ${first},</p>
<p>${a.clips} short clip${a.clips === 1 ? '' : 's'} from the session <strong>“${esc(a.ctx.sessionTitle)}”</strong> at <strong>${esc(a.ctx.eventName)}</strong> ${a.clips === 1 ? 'is' : 'are'} ready for your ${a.layer === 'internal' ? 'review' : 'approval'} before ${a.clips === 1 ? 'it goes' : 'they go'} on social media.</p>
<p>Please watch each clip and check its captions and cover, then approve it, approve it with comments, ask for changes or reject it — and submit once at the end. ${rule}</p>
${a.message ? `<p style="padding:10px 14px;background:#F0F4F8;border-radius:8px;">${esc(a.message).replace(/\n/g, '<br/>')}</p>` : ''}
<p><a href="${shortsReviewLink(a.token)}" style="display:inline-block;background:#00A5A3;color:#ffffff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:700;">Review the clips &rarr;</a></p>
<p>Thank you,<br/>${esc(a.sender.name)}</p>`
  const { html } = renderEmailTemplate({ subject: '', body_html: body, header_image_url: null, header_alt_text: null } as Parameters<typeof renderEmailTemplate>[0], {})
  const subject = `${a.layer === 'internal' ? 'Review' : 'Approval needed'}: ${a.clips} short clip${a.clips === 1 ? '' : 's'} — ${a.ctx.sessionTitle}`
  try {
    if (a.sender.email) await sendGraphMail({ senderEmail: a.sender.email, senderName: a.sender.name, to: a.to, subject, html })
    else await sendSystemMail({ to: a.to, subject, html })
    return true
  } catch (e) { console.error('[shorts-review] email failed:', a.to, e instanceof Error ? e.message : e); return false }
}

async function notifyProducer(v: { event_id: string; agenda_session_id: string | null }, round: Record<string, unknown>, by: string, got: Map<string, { decision: Decision; comment: string | null }>, settled: boolean): Promise<void> {
  try {
    const ctx = await mailContext(v)
    const n = (d: Decision) => [...got.values()].filter(x => x.decision === d).length
    const tally = [`${n('approved') + n('approved_with_comments')} approved`, n('changes_requested') ? `${n('changes_requested')} need changes` : '', n('rejected') ? `${n('rejected')} rejected` : ''].filter(Boolean).join(', ')
    const who = round.layer === 'client' ? `${by} (client)` : settled ? 'The internal review' : by
    const title = `${who} ${settled ? 'finished reviewing' : 'reviewed'} the short clips`
    const body = `“${ctx.sessionTitle}” — ${ctx.eventName}: ${tally}.${settled ? '' : ' (Another answer had already settled this round.)'}`
    if (round.sent_by) await notifyStaff([round.sent_by as string], { type: 'session_video_approval', title, body, link: ctx.pagePath, eventId: v.event_id })
    if (round.sent_by_email) await sendSystemMail({ to: round.sent_by_email as string, subject: `${title}: ${ctx.sessionTitle}`, html: `<p>${esc(title)}.</p><p>${esc(body)}</p><p><a href="${siteUrl()}${ctx.pagePath}">Open the short clips</a></p>` }).catch(() => undefined)
  } catch (e) { console.error('[shorts-review] notify failed:', e instanceof Error ? e.message : e) }
}
/* eslint-enable no-restricted-syntax */
