import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { gateSignalsApi, MODULE_KEY } from '@/app/lib/signals/access'
import { ownerOf } from '@/app/lib/signals/run'
import { PLAYBOOK_KINDS } from '@/app/lib/signals/playbooks'
import { SECTIONS, type SectionKey } from '@/app/lib/signals/types'
import { getGlobalSecret, getGlobalSecretStatus, setGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'
import { verifyToken } from '@/app/lib/signals/cloudflare'
import { verifyGithubToken } from '@/app/lib/signals/github'

const CF = { trescon: { id: GLOBAL_SECRET_IDS.cloudflareRedirectTokenTrescon, label: 'Cloudflare redirect token (Trescon account)' }, difc: { id: GLOBAL_SECRET_IDS.cloudflareRedirectTokenDifc, label: 'Cloudflare redirect token (DIFC IH Events account)' } } as const

const GHT = { trescon: { id: GLOBAL_SECRET_IDS.githubFixTokenTrescon, org: 'Trescon-Events', label: 'GitHub fix token (Trescon-Events org)' }, difc: { id: GLOBAL_SECRET_IDS.githubFixTokenDifc, org: 'DIFC-Innovation-Hub-Events', label: 'GitHub fix token (DIFC-Innovation-Hub-Events org)' } } as const

/* GET: sections with owner/backup (and who the fallback is), module admins, playbook switches, mailbox state, staff list.
   PUT { section, ownerId, backupId } sets the one accountable owner and backup. PUT { admins: [staffId] } sets the module admins (several allowed). PUT { playbook, enabled }. PUT { mailbox }. Admin only. */
export async function GET(req: NextRequest) {
  const g = await gateSignalsApi(req, 'any'); if (g instanceof NextResponse) return g
  const [{ data: secs }, { data: access }, { data: flags }, { data: boxes }, { data: staff }, { data: managed }, cfTrescon, cfDifc, ghTrescon, ghDifc] = await Promise.all([
    supabaseAdmin.from('signal_sections').select('*'),
    supabaseAdmin.from('module_access').select('staff_id, tier').eq('module_key', MODULE_KEY),
    supabaseAdmin.from('signal_playbook_flags').select('*'),
    supabaseAdmin.from('signal_mailbox_state').select('*'),
    supabaseAdmin.from('staff_members').select('id, name, email, access_enabled').order('name'),
    supabaseAdmin.from('signal_managed_domains').select('domain, note').order('domain'),
    getGlobalSecretStatus(CF.trescon.id), getGlobalSecretStatus(CF.difc.id), getGlobalSecretStatus(GHT.trescon.id), getGlobalSecretStatus(GHT.difc.id),
  ])
  const sections = await Promise.all(SECTIONS.map(async s => { const row = (secs ?? []).find(r => r.key === s.key); const eff = await ownerOf(s.key as SectionKey); return { key: s.key, label: s.label, owner_staff_id: row?.owner_staff_id ?? null, backup_staff_id: row?.backup_staff_id ?? null, effective_owner: eff ? { id: eff.id, name: eff.name } : null } }))
  const fl = new Map((flags ?? []).map(f => [f.kind as string, f.enabled as boolean]))
  return NextResponse.json({
    level: g.level, sections, managedDomains: managed ?? [], cloudflare: { trescon: cfTrescon, difc: cfDifc }, github: { trescon: ghTrescon, difc: ghDifc }, admins: (access ?? []).filter(a => a.tier === 'admin').map(a => a.staff_id), mailboxes: boxes ?? [],
    playbooks: PLAYBOOK_KINDS.map(p => ({ ...p, enabled: fl.get(p.kind) ?? p.default })),
    staff: (staff ?? []).filter(s => s.access_enabled !== false).map(s => ({ id: s.id, name: s.name ?? s.email, email: s.email })),
  })
}

export async function PUT(req: NextRequest) {
  const g = await gateSignalsApi(req, 'admin'); if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null) as { section?: string; ownerId?: string | null; backupId?: string | null; admins?: string[]; playbook?: string; enabled?: boolean; mailbox?: string; cfAccount?: string; cfValue?: string; ghAccount?: string; ghValue?: string; addDomain?: string; note?: string; removeDomain?: string; removeMailbox?: string } | null
  if (!b) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  if (b.section) {
    if (!SECTIONS.some(s => s.key === b.section)) return NextResponse.json({ error: 'Unknown section.' }, { status: 400 })
    if (b.ownerId && b.ownerId === b.backupId) return NextResponse.json({ error: 'The owner and the backup must be different people.' }, { status: 400 })
    const { error } = await supabaseAdmin.from('signal_sections').update({ owner_staff_id: b.ownerId ?? null, backup_staff_id: b.backupId ?? null, updated_at: new Date().toISOString() }).eq('key', b.section)
    return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ ok: true })
  }
  if (b.admins) {
    const want = new Set(b.admins)
    const { data: cur } = await supabaseAdmin.from('module_access').select('staff_id, tier').eq('module_key', MODULE_KEY)
    for (const c of cur ?? []) if (c.tier === 'admin' && !want.has(c.staff_id)) await supabaseAdmin.from('module_access').update({ tier: 'user' }).eq('staff_id', c.staff_id).eq('module_key', MODULE_KEY)
    for (const id of want) await supabaseAdmin.from('module_access').upsert({ staff_id: id, module_key: MODULE_KEY, tier: 'admin' }, { onConflict: 'staff_id,module_key' })
    return NextResponse.json({ ok: true })
  }
  if (b.playbook && typeof b.enabled === 'boolean') {
    if (!PLAYBOOK_KINDS.some(p => p.kind === b.playbook)) return NextResponse.json({ error: 'Unknown playbook.' }, { status: 400 })
    await supabaseAdmin.from('signal_playbook_flags').upsert({ kind: b.playbook, enabled: b.enabled, updated_at: new Date().toISOString() })
    return NextResponse.json({ ok: true })
  }
  if (b.cfAccount && (b.cfAccount === 'trescon' || b.cfAccount === 'difc')) {
    const slot = CF[b.cfAccount]
    if (b.cfValue?.trim()) await setGlobalSecret(slot.id, slot.label, b.cfValue.trim(), g.session.sid === 'super-admin' ? null : g.session.sid)   // never logged, never returned
    const token = await getGlobalSecret(slot.id)
    if (!token) return NextResponse.json({ error: 'No token saved for this account yet.' }, { status: 400 })
    return NextResponse.json({ verify: await verifyToken(token) })
  }
  if (b.ghAccount && (b.ghAccount === 'trescon' || b.ghAccount === 'difc')) {
    const slot = GHT[b.ghAccount]
    if (b.ghValue?.trim()) await setGlobalSecret(slot.id, slot.label, b.ghValue.trim(), g.session.sid === 'super-admin' ? null : g.session.sid)   // never logged, never returned
    const token = await getGlobalSecret(slot.id)
    if (!token) return NextResponse.json({ error: 'No token saved for this organisation yet.' }, { status: 400 })
    return NextResponse.json({ verify: await verifyGithubToken(token, slot.org) })
  }
  if (b.addDomain) {
    const d = b.addDomain.trim().toLowerCase()
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d)) return NextResponse.json({ error: 'Enter a domain such as example.com.' }, { status: 400 })
    await supabaseAdmin.from('signal_managed_domains').upsert({ domain: d, note: b.note ?? null }); return NextResponse.json({ ok: true })
  }
  if (b.removeMailbox) { await supabaseAdmin.from('signal_mailbox_state').delete().eq('mailbox', b.removeMailbox); return NextResponse.json({ ok: true }) }
  if (b.removeDomain) { await supabaseAdmin.from('signal_managed_domains').delete().eq('domain', b.removeDomain); return NextResponse.json({ ok: true }) }
  if (b.mailbox) {
    if (!/^[^\s@]+@tresconglobal\.com$/i.test(b.mailbox)) return NextResponse.json({ error: 'Enter a tresconglobal.com address.' }, { status: 400 })
    // One mailbox only: saving a new one replaces whatever was there.
    await supabaseAdmin.from('signal_mailbox_state').delete().neq('mailbox', b.mailbox.toLowerCase())
    await supabaseAdmin.from('signal_mailbox_state').upsert({ mailbox: b.mailbox.toLowerCase() })
    return NextResponse.json({ ok: true })
  }
  return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 })
}
