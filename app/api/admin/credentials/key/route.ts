import { NextRequest, NextResponse } from 'next/server'
import { requireSuperAdmin } from '@/app/lib/access/super-admin'
import { MANAGED_KEYS, managedKey, managedStatus, cleanKey, saveManagedKey, restorePrevious } from '@/app/lib/integrations/managed-keys'

/* Super Admin only. GET: which pasteable keys are stored in EventPilot (never the value). PUT { id, value }: check the key with the provider, then store it
   encrypted. POST { id, action: 'restore' }: put the previous key back. Values are never logged or returned. */
export async function GET(req: NextRequest) {
  const g = await requireSuperAdmin(req); if ('error' in g) return g.error
  return NextResponse.json({ keys: MANAGED_KEYS.map(k => k.id), status: await managedStatus() })
}

const who = (sid: string) => (sid === 'super-admin' ? null : sid)

export async function PUT(req: NextRequest) {
  const g = await requireSuperAdmin(req); if ('error' in g) return g.error
  const b = await req.json().catch(() => null) as { id?: string; value?: string } | null
  const k = b?.id ? managedKey(b.id) : undefined
  if (!k) return NextResponse.json({ error: 'This key cannot be pasted here.' }, { status: 400 })
  const v = cleanKey(b?.value ?? '')
  if (!v) return NextResponse.json({ error: 'That does not look like a single API key. Paste only the key itself, with no spaces or extra text.' }, { status: 400 })
  const t = await k.test(v)
  if (t === 'bad') return NextResponse.json({ error: `${k.label} rejected this key, so it was NOT saved. Check you copied the whole key.` }, { status: 400 })
  await saveManagedKey(k, v, who(g.session.sid))
  return NextResponse.json({ ok: true, verified: t === 'ok', message: t === 'ok' ? `${k.label}: key checked and saved. It is in use now.` : `${k.label}: saved, but ${k.label} has no safe test call, so it could not be checked. Try the feature that uses it.` })
}

export async function POST(req: NextRequest) {
  const g = await requireSuperAdmin(req); if ('error' in g) return g.error
  const b = await req.json().catch(() => null) as { id?: string; action?: string } | null
  const k = b?.id ? managedKey(b.id) : undefined
  if (!k || b?.action !== 'restore') return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  return (await restorePrevious(k, who(g.session.sid))) ? NextResponse.json({ ok: true, message: `${k.label}: the previous key is back in use.` }) : NextResponse.json({ error: 'There is no previous key.' }, { status: 400 })
}
