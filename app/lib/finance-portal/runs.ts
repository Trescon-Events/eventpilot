/*
  Wednesday payment runs and marking things paid (PRD 3.3).
  · One run per week, dated the Wednesday. Times are Dubai time (UTC+4).
  · A request joins the run if the Board approved it by TUESDAY 6 pm before that Wednesday. Later ones wait for the next run.
  · An item that is not paid when the run closes is carried forward: it goes back to "approved" and joins the next run.
  · An URGENT request can be paid outside the run (marked "Paid outside run").
  · Paying needs proof of payment, stores the exchange rate of the payment month, and locks the request.
*/
import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@/app/lib/supabase'
import { logAudit } from './audit'
import { getRateToUsd } from './fx'
import { MAX_BYTES, MIME, safeName } from './files'
import { move } from './workflow'
import { notifyEvent } from './notifications'
import { advanceAfterPayment } from './subscriptions'
import { can, type FpContext } from './access'
type Actor = { staffId: string | null }   // null = the scheduled job
import type { RequestRow } from './requests'
import { azureConfigured, azureUpload, azureDelete } from '@/app/lib/storage/azure-blob'

type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string; code: number }
const fail = (error: string, code = 400): { ok: false; error: string; code: number } => ({ ok: false, error, code })

const DAY = 86400000
/** Today's date in Dubai as YYYY-MM-DD. */
export const dubaiToday = (now = new Date()) => new Date(now.getTime() + 4 * 3600000).toISOString().slice(0, 10)
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
/** The Wednesday on or after this date. */
export function wednesdayOnOrAfter(d: string): string {
  const dow = new Date(`${d}T00:00:00Z`).getUTCDay()           // 0 Sun … 3 Wed
  return addDays(d, (3 - dow + 7) % 7)
}
/** Board approvals up to this moment join the run of `runDate`: the Tuesday before, 6 pm Dubai time. */
export const cutoffFor = (runDate: string) => new Date(`${addDays(runDate, -1)}T18:00:00+04:00`)

/** Who may look at the runs, and who may open, sync, close them and mark things paid. */
export const canViewRuns = (c: FpContext) => can.seeAll(c) || can.payer(c)
export const canRunActions = (c: FpContext) => can.financeAdmin(c) || can.payer(c)

export interface RunRow { id: string; run_date: string; status: 'open' | 'closed'; closed_by: string | null; closed_at: string | null; created_at: string }

export async function loadRun(id: string): Promise<RunRow | null> {
  const { data } = await supabaseAdmin.from('fp_payment_runs').select('*').eq('id', id).maybeSingle()
  return (data as RunRow | null) ?? null
}

/** The run for this Wednesday, created if it does not exist yet. If that run is already closed, the following week's. */
export async function ensureCurrentRun(ctx: Actor, today = dubaiToday()): Promise<RunRow> {
  let date = wednesdayOnOrAfter(today)
  for (let i = 0; i < 3; i++) {
    const { data } = await supabaseAdmin.from('fp_payment_runs').select('*').eq('run_date', date).maybeSingle()
    if (data && (data as RunRow).status === 'open') return data as RunRow
    if (!data) {
      const ins = await supabaseAdmin.from('fp_payment_runs').insert({ run_date: date }).select('*').single()
      if (ins.error) {
        const again = await supabaseAdmin.from('fp_payment_runs').select('*').eq('run_date', date).maybeSingle()      // someone created it a moment ago
        if (again.data) return again.data as RunRow
        throw new Error(`Could not create the run: ${ins.error.message}`)
      }
      await logAudit({ actorId: ctx.staffId, action: 'run.create', recordType: 'run', recordId: ins.data.id, newValues: { run_date: date } })
      return ins.data as RunRow
    }
    date = addDays(date, 7)
  }
  throw new Error('No open run found')
}

/** Put every Board-approved request (approved by this run's cut-off, not yet in a run of this date) into the run. */
export async function syncRun(ctx: Actor, run: RunRow): Promise<Res<{ added: number }>> {
  if (run.status !== 'open') return fail('This run is closed', 409)
  const cutoff = cutoffFor(run.run_date)
  const [{ data: cand }, { data: have }] = await Promise.all([
    supabaseAdmin.from('fp_requests').select('*').eq('status', 'approved').eq('locked', false).lte('board_approved_at', cutoff.toISOString()),
    supabaseAdmin.from('fp_run_items').select('request_id').eq('run_id', run.id),
  ])
  const had = new Set((have ?? []).map(h => h.request_id))
  let added = 0
  for (const r of (cand ?? []) as RequestRow[]) {
    if (had.has(r.id)) continue                                   // carried out of this run on purpose, or held and re-approved: next run
    const ins = await supabaseAdmin.from('fp_run_items').insert({ run_id: run.id, request_id: r.id })
    if (ins.error) continue
    if (!(await move(r, { status: 'in_run', waiting_on_id: null, waiting_since: null }))) continue
    await logAudit({ actorId: ctx.staffId, action: 'request.run.add', recordType: 'request', recordId: r.id, requestId: r.id, newValues: { run_id: run.id, run_date: run.run_date } })
    added++
  }
  return { ok: true, added }
}

/** Take one unpaid item out of this run; it joins the next run. */
export async function carryForward(ctx: FpContext, run: RunRow, r: RequestRow, why = 'Carried forward to the next run'): Promise<Res> {
  if (r.status !== 'in_run') return fail('That request is not waiting in a run')
  const { data: item } = await supabaseAdmin.from('fp_run_items').select('request_id').eq('run_id', run.id).eq('request_id', r.id).maybeSingle()
  if (!item) return fail('That request is not in this run', 404)
  if (!(await move(r, { status: 'approved' }))) return fail('Someone else just changed this request. Reload it.', 409)
  await logAudit({ actorId: ctx.staffId, action: 'request.run.carry_forward', recordType: 'request', recordId: r.id, requestId: r.id, oldValues: { status: 'in_run' }, newValues: { status: 'approved' }, note: why })
  return { ok: true }
}

/** Close the run: anything still unpaid is carried forward. */
export async function closeRun(ctx: FpContext, run: RunRow): Promise<Res<{ carried: number; paid: number }>> {
  if (run.status !== 'open') return fail('This run is already closed', 409)
  const { data: items } = await supabaseAdmin.from('fp_run_items').select('request_id').eq('run_id', run.id)
  const ids = (items ?? []).map(i => i.request_id)
  const { data: reqs } = ids.length ? await supabaseAdmin.from('fp_requests').select('*').in('id', ids) : { data: [] }
  let carried = 0, paid = 0
  for (const r of (reqs ?? []) as RequestRow[]) {
    if (r.status === 'in_run') { const x = await carryForward(ctx, run, r, 'Run closed with this item unpaid, so it was carried forward'); if (x.ok) carried++ }
    else if (r.status === 'paid') paid++
  }
  const { data: upd, error } = await supabaseAdmin.from('fp_payment_runs').update({ status: 'closed', closed_by: ctx.staffId, closed_at: new Date().toISOString() }).eq('id', run.id).eq('status', 'open').select('id')
  if (error || !upd?.length) return fail('Could not close the run', 409)
  await logAudit({ actorId: ctx.staffId, action: 'run.close', recordType: 'run', recordId: run.id, newValues: { run_date: run.run_date, carried, paid } })
  return { ok: true, carried, paid }
}

/* ── Mark paid ──────────────────────────────────────────────────────────────────────────────── */
export interface PayInput { paidDate: string; amountPaid: number; bankReference: string | null; file: File }

export async function markPaid(ctx: FpContext, r: RequestRow, input: PayInput): Promise<Res<{ outsideRun: boolean }>> {
  if (r.locked || r.status === 'paid') return fail('This request is already paid', 409)
  let runId: string | null = null, outsideRun = false
  if (r.status === 'in_run') {
    const { data: items } = await supabaseAdmin.from('fp_run_items').select('run_id').eq('request_id', r.id)
    const runIds = (items ?? []).map(i => i.run_id)
    const { data: open } = runIds.length ? await supabaseAdmin.from('fp_payment_runs').select('id').in('id', runIds).eq('status', 'open').limit(1) : { data: [] }
    runId = open?.[0]?.id ?? null
    if (!runId) return fail('This request is not in an open run', 409)
  } else if (r.status === 'approved' && r.urgent) outsideRun = true
  else if (r.status === 'approved') return fail('This request is not in a run yet. It will join the next Wednesday run (or ask finance to open this week’s run first)', 409)
  else return fail('Only a Board-approved request can be paid', 409)

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidDate) || Number.isNaN(Date.parse(input.paidDate))) return fail('Enter the payment date')
  if (input.paidDate > addDays(dubaiToday(), 1)) return fail('The payment date cannot be in the future')
  if (!(input.amountPaid > 0) || input.amountPaid > 1e12) return fail('Enter the amount that was paid')
  const f = input.file
  if (!f || f.size === 0) return fail('Attach the proof of payment — it is required')
  if (f.size > MAX_BYTES) return fail('The file must be under 15 MB')
  const mime = f.type || 'application/octet-stream'
  if (!MIME.has(mime)) return fail('Use a PDF, image, Word, Excel, CSV or email file')
  if (!azureConfigured()) return fail('File storage is not set up on this server', 503)
  const fx = await getRateToUsd(r.currency, input.paidDate)
  if (!fx) return fail(`There is no exchange rate for ${r.currency} yet. Add one in Settings → Exchange rates, then try again`, 409)

  // Claim first: only one person can move it to paid. If anything below fails the claim is undone.
  if (!(await move(r, { status: 'paid', waiting_on_id: null, waiting_since: null }))) return fail('Someone else just changed this request. Reload it.', 409)
  const undo = async () => { await supabaseAdmin.from('fp_requests').update({ status: r.status }).eq('id', r.id).eq('status', 'paid').eq('locked', false) }
  const docId = randomUUID(), path = `finance-portal/${r.id}/${docId}-${safeName(f.name)}`
  let uploaded = false, docSaved = false
  try {
    await azureUpload('docs', path, new Uint8Array(await f.arrayBuffer()), mime); uploaded = true
    const d = await supabaseAdmin.from('fp_documents').insert({ id: docId, request_id: r.id, kind: 'proof_of_payment', file_name: f.name.slice(0, 200), storage_path: path, mime_type: mime, size_bytes: f.size, uploaded_by: ctx.staffId })
    if (d.error) throw new Error(d.error.message)
    docSaved = true
    const p = await supabaseAdmin.from('fp_payments').insert({
      request_id: r.id, run_id: runId, outside_run: outsideRun, amount_paid: input.amountPaid, currency: r.currency, paid_date: input.paidDate,
      bank_reference: input.bankReference, rate_to_usd: fx.rate, proof_document_id: docId, paid_by: ctx.staffId,
    })
    if (p.error) throw new Error(p.error.message)
    const lock = await supabaseAdmin.from('fp_requests').update({ locked: true, updated_at: new Date().toISOString() }).eq('id', r.id).eq('status', 'paid')
    if (lock.error) throw new Error(lock.error.message)
  } catch (e) {
    console.error('markPaid failed', e)
    if (docSaved) await supabaseAdmin.from('fp_documents').update({ voided_at: new Date().toISOString(), voided_by: ctx.staffId }).eq('id', docId)
    if (uploaded) await azureDelete('docs', path).catch(() => {})
    await undo()
    return fail('Could not record the payment. Nothing was changed — try again', 500)
  }
  await logAudit({ actorId: ctx.staffId, action: outsideRun ? 'request.paid_outside_run' : 'request.paid', recordType: 'request', recordId: r.id, requestId: r.id,
    oldValues: { status: r.status }, newValues: { status: 'paid', amount_paid: input.amountPaid, currency: r.currency, paid_date: input.paidDate, rate_to_usd: fx.rate, run_id: runId, bank_reference: input.bankReference } })
  await advanceAfterPayment(r, ctx.staffId)
  await notifyEvent('paid', { ...r, status: 'paid' }, ctx.staffId)
  return { ok: true, outsideRun }
}
