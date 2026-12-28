import { redirect } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from '@/app/lib/registry/access'
import { getSession } from '@/app/lib/access/session'
import type { Abilities } from './roles'
import { getAbilities } from './abilities'

export type Need = keyof Abilities

export async function requireSmartData(req: NextRequest, need: Need = 'lookup'): Promise<{ staffId: string; can: Abilities } | { error: NextResponse }> {
  const session = getSession(req)
  if (!session) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  const can = await getAbilities(session)
  if (!can?.[need]) return { error: NextResponse.json({ error: 'You do not have access to this part of Smart Data.' }, { status: 403 }) }
  return { staffId: session.sid, can }
}

export async function requireSmartDataPage(need: Need = 'lookup'): Promise<Abilities> {
  const session = await getServerSession()
  if (!session) redirect('/login')
  const can = await getAbilities(session)
  if (!can?.[need]) redirect('/no-access?tool=smart_data')
  return can
}
