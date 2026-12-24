import { redirect } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getServerSession } from '@/app/lib/registry/access'
import { getSession, type TcsSession } from '@/app/lib/access/session'

/* Email Senders access: the same two tiers every other module has (module_access, key 'email-senders'), granted from Settings > Access.
     user  = see everything; add and edit domains, mailboxes, event links and readings; run checks; PROPOSE changes.
     admin = all of that, plus approve/reject/complete changes, the password vault, the Mailivery key, and granting access to others.
   Platform admins are always admin here. Whoever proposes a change can never approve it (enforced separately, in changes.ts and the database). */
export const MODULE_KEY = 'email-senders'
export type Level = 'user' | 'admin'
export const RANK: Record<Level, number> = { user: 1, admin: 2 }

/** Pure rule: what level does this person have, given platform-admin status and their module_access tier? */
export function levelFor(platformAdmin: boolean, tier: string | null | undefined, vendor = false): Level | null {
  if (vendor) return null
  if (platformAdmin || tier === 'admin') return 'admin'
  return tier === 'user' ? 'user' : null
}
export const atLeast = (have: Level | null, need: Level) => !!have && RANK[have] >= RANK[need]

export async function getLevel(s: Pick<TcsSession, 'sid' | 'adm' | 'vt'> | null | undefined, key: string = MODULE_KEY): Promise<Level | null> {
  if (!s || s.vt) return null
  if (s.adm) return 'admin'
  const { data } = await supabaseAdmin.from('module_access').select('tier').eq('staff_id', s.sid).eq('module_key', key).maybeSingle()
  return levelFor(false, data?.tier)
}

/* The DOMAINS module (registry, renewals, DNS fixes, onboarding) has its own access key, granted in Domains > Settings. TRANSITIONAL: until domain access has been granted
   separately, anyone who already has an Email Senders tier keeps the same tier in Domains, so the split removes nobody's access. Switch the fallback off (one line) once
   Fouzan and Karthik hold a 'domains' tier of their own. */
export const DOMAINS_KEY = 'domains'
export const DOMAINS_FALLBACK_TO_EMAIL_SENDERS = true
export async function getDomainsLevel(s: Pick<TcsSession, 'sid' | 'adm' | 'vt'> | null | undefined): Promise<Level | null> {
  const own = await getLevel(s, DOMAINS_KEY)
  if (own || !DOMAINS_FALLBACK_TO_EMAIL_SENDERS) return own
  return getLevel(s, MODULE_KEY)
}
export async function requireDomains(need: Level = 'user') {
  const session = await getServerSession()
  if (!session) redirect('/login')
  const level = await getDomainsLevel(session)
  if (!atLeast(level, need)) redirect('/no-access?tool=domains')
  return { session, level: level as Level }
}
export async function gateDomainsApi(req: NextRequest, need: Level): Promise<{ session: TcsSession; level: Level } | NextResponse> {
  const session = getSession(req)
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const level = await getDomainsLevel(session)
  if (!atLeast(level, need)) return NextResponse.json({ error: need === 'admin' ? 'Domains admin access is required.' : 'You do not have access to Domains.' }, { status: 403 })
  return { session, level: level as Level }
}

/** For pages and layouts: redirect unless the person has at least `need`. */
export async function requireEmailSenders(need: Level = 'user') {
  const session = await getServerSession()
  if (!session) redirect('/login')
  const level = await getLevel(session)
  if (!atLeast(level, need)) redirect('/no-access?tool=email-senders')
  return { session, level: level as Level }
}

/** For API routes: returns the session and level, or the 401/403 response to send back. */
export async function gateApi(req: NextRequest, need: Level): Promise<{ session: TcsSession; level: Level } | NextResponse> {
  const session = getSession(req)
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const level = await getLevel(session)
  if (!atLeast(level, need)) return NextResponse.json({ error: need === 'admin' ? 'Email Senders admin access is required.' : 'You do not have access to Email Senders.' }, { status: 403 })
  return { session, level: level as Level }
}

/** Passes when the person has the tier in Email Senders OR in Domains (the shared Tasks list serves both). */
export async function gateEitherApi(req: NextRequest, need: Level): Promise<{ session: TcsSession; level: Level } | NextResponse> {
  const session = getSession(req)
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const a = await getLevel(session), b = await getDomainsLevel(session)
  const level = atLeast(a, need) ? a : atLeast(b, need) ? b : null
  if (!level) return NextResponse.json({ error: 'You do not have access to this.' }, { status: 403 })
  return { session, level }
}
