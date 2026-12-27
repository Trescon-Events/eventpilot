import { redirect } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getServerSession } from '@/app/lib/registry/access'
import { getSession, type TcsSession } from '@/app/lib/access/session'

/* Signals access. module_access key 'signals': tier 'admin' = module admin (several allowed; sets owners, switches playbooks, sees every section);
   tier 'user' = can open the module and see sections. A person named as a section's owner or backup can always open that section.
   Platform admins are always module admins. Granted in Settings > Access like every other module. */
export const MODULE_KEY = 'signals'
export type SignalsLevel = 'admin' | 'user' | 'owner'

export async function getSignalsLevel(s: Pick<TcsSession, 'sid' | 'adm' | 'vt'> | null | undefined): Promise<SignalsLevel | null> {
  if (!s || s.vt) return null
  if (s.adm) return 'admin'
  const { data } = await supabaseAdmin.from('module_access').select('tier').eq('staff_id', s.sid).eq('module_key', MODULE_KEY).maybeSingle()
  if (data?.tier === 'admin') return 'admin'
  if (data?.tier === 'user') return 'user'
  const { count } = await supabaseAdmin.from('signal_sections').select('key', { count: 'exact', head: true }).or(`owner_staff_id.eq.${s.sid},backup_staff_id.eq.${s.sid}`)
  return count ? 'owner' : null
}
export async function requireSignals(need: 'any' | 'admin' = 'any') {
  const session = await getServerSession()
  if (!session) redirect('/login')
  const level = await getSignalsLevel(session)
  if (!level || (need === 'admin' && level !== 'admin')) redirect('/no-access?tool=signals')
  return { session, level }
}
export async function gateSignalsApi(req: NextRequest, need: 'any' | 'admin'): Promise<{ session: TcsSession; level: SignalsLevel } | NextResponse> {
  const session = getSession(req)
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const level = await getSignalsLevel(session)
  if (!level || (need === 'admin' && level !== 'admin')) return NextResponse.json({ error: need === 'admin' ? 'Signals admin access is required.' : 'You do not have access to Signals.' }, { status: 403 })
  return { session, level }
}
