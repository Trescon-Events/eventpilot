// Release 3 (PRD 9.3): the monthly clean-up. The worker proposes it; it is carried out only after the DRT lead or backup manager approves.
import { supabaseAdmin } from '@/app/lib/supabase'
import { ok } from './db'
import { leadId } from './requests'
import { tellAbout } from './request-tell'
import { dayStart } from './settings'
import { PAGE, type Cleanup, type CleanupPerson, type Count, type Kind } from './cleanup-kinds'

const table = () => supabaseAdmin.from('ld_cleanups')
/** The month in India, where the team works. */
const month = () => new Date(Date.parse(dayStart()) + 12 * 3600_000).toISOString().slice(0, 7)

/** Run by the worker every hour. The first run in a month makes that month's proposal and changes nothing else. */
export async function proposeCleanup(): Promise<void> {
  const m = month()
  if (ok(await table().select('id').eq('month', m).maybeSingle())) return
  const id = ok(await supabaseAdmin.rpc('ld_propose_cleanup', { p_month: m })) as string | null
  if (!id) return   // another worker was first
  const n = (await counts(id)).reduce((a, c) => a + c.ticked, 0)
  if (!n) { ok(await table().update({ status: 'done', finished_at: new Date().toISOString() }).eq('id', id).eq('status', 'proposed')); return }
  await tellAbout([await leadId()], { title: 'Monthly clean-up is ready to review', body: `${n.toLocaleString('en-GB')} records could be removed or joined. Nothing changes until you approve it.`, link: '/smart-data/clean-up' })
}

/** Run by the worker every minute: carries on with an approved clean-up, a part at a time, so a restart loses nothing. */
export async function runApproved(stop: () => boolean = () => false): Promise<void> {
  for (const c of ok(await table().select('id').eq('status', 'approved')) as { id: string }[]) while (!stop() && (ok(await supabaseAdmin.rpc('ld_run_cleanup', { p_id: c.id, p_limit: 200 })) as number) > 0);
}

const counts = async (id: string) => (ok(await supabaseAdmin.rpc('ld_cleanup_counts', { p_id: id })) ?? []) as Count[]
export async function listCleanups(): Promise<Cleanup[]> {
  const rows = ok(await table().select('id, month, status, decided_by, decided_at, finished_at, created_at').order('created_at', { ascending: false }).limit(12)) as Omit<Cleanup, 'counts'>[]
  return Promise.all(rows.map(async r => ({ ...r, counts: await counts(r.id) })))
}
export async function cleanupPeople(id: string, kind: Kind, page: number): Promise<CleanupPerson[]> {
  const who = 'id, full_name, job_title, linkedin_url, source, company:ld_companies(name), emails:ld_emails(email, status)'
  return ok(await supabaseAdmin.from('ld_cleanup_items').select(`id, tick, why, contact:ld_contacts!ld_cleanup_items_contact_id_fkey(${who}), keep:ld_contacts!ld_cleanup_items_keep_id_fkey(${who})`).eq('cleanup_id', id).eq('kind', kind).order('id').range(page * PAGE, page * PAGE + PAGE - 1)) as unknown as CleanupPerson[]
}
