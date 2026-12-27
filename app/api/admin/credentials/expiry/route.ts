import { NextRequest, NextResponse } from 'next/server'
import { requireSuperAdmin } from '@/app/lib/access/super-admin'
import { supabaseAdmin } from '@/app/lib/supabase'
import { CREDENTIALS } from '@/app/lib/registry/credentials'
import { usedBy } from '@/app/lib/registry/credential-usage'
import { detectExpiry, AUTO_IDS } from '@/app/lib/registry/expiry-detect'

/* Super Admin only. GET: expiry dates + which modules each credential serves. PUT { id, expiresOn: 'YYYY-MM-DD' | null }: set or clear a date by hand
   (use after renewing). Dates and names only; never a secret value. */
export async function GET(req: NextRequest) {
  const g = await requireSuperAdmin(req); if ('error' in g) return g.error
  const { data, error } = await supabaseAdmin.from('credential_expiry').select('credential_id, expires_on, source, checked_at')
  const dates: Record<string, { expiresOn: string | null; source: string; checkedAt: string | null }> = {}
  for (const r of data ?? []) dates[r.credential_id] = { expiresOn: r.expires_on, source: r.source, checkedAt: r.checked_at }
  return NextResponse.json({ available: !error, dates, usage: Object.fromEntries(CREDENTIALS.map(c => [c.id, usedBy(c.id)])) })
}

export async function PUT(req: NextRequest) {
  const g = await requireSuperAdmin(req); if ('error' in g) return g.error
  const b = await req.json().catch(() => null) as { id?: string; expiresOn?: string | null; never?: boolean } | null
  if (!b?.id || !CREDENTIALS.some(c => c.id === b.id)) return NextResponse.json({ error: 'Unknown credential.' }, { status: 400 })
  if (b.expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(b.expiresOn)) return NextResponse.json({ error: 'Use a date like 2027-12-28.' }, { status: 400 })
  const { error } = await supabaseAdmin.from('credential_expiry').upsert({ credential_id: b.id, expires_on: b.never ? null : (b.expiresOn || null), source: b.never ? 'never' : 'manual', updated_at: new Date().toISOString() }, { onConflict: 'credential_id' })
  if (error) return NextResponse.json({ error: 'Could not save. Has the credential_expiry migration been run?' }, { status: 500 })
  return NextResponse.json({ ok: true })
}

/* POST { id }: read the expiry from the platform right now (GitHub / Cloudflare tokens EventPilot holds), store it, and return it. */
export async function POST(req: NextRequest) {
  const g = await requireSuperAdmin(req); if ('error' in g) return g.error
  const b = await req.json().catch(() => null) as { id?: string } | null
  if (!b?.id || !AUTO_IDS.includes(b.id)) return NextResponse.json({ error: 'This one cannot be read automatically.' }, { status: 400 })
  const d = await detectExpiry(b.id)
  if (!d.ok) return NextResponse.json({ error: d.detail }, { status: 400 })
  await supabaseAdmin.from('credential_expiry').upsert({ credential_id: b.id, expires_on: d.expiresOn, source: d.expiresOn ? 'auto' : 'never', checked_at: new Date().toISOString(), updated_at: new Date().toISOString() }, { onConflict: 'credential_id' })
  return NextResponse.json({ ok: true, expiresOn: d.expiresOn })
}
