import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { gateSignalsApi } from '@/app/lib/signals/access'
import { undoChange } from '@/app/lib/signals/actions'

/* POST { id }  undo a change the system made on its own (for example remove the Cloudflare redirect it added). Admin only. */
export async function POST(req: NextRequest) {
  const g = await gateSignalsApi(req, 'admin'); if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => null) as { id?: string } | null
  if (!b?.id) return NextResponse.json({ error: 'id is required.' }, { status: 400 })
  const r = await undoChange(b.id, `Undone by staff ${g.session.sid}`)
  const { data: c } = await supabaseAdmin.from('signal_changes').select('item_id').eq('id', b.id).maybeSingle()
  if (c?.item_id) await supabaseAdmin.from('signal_actions').insert({ item_id: c.item_id, action: 'person_undo', ok: r.ok, detail: r.detail })
  return NextResponse.json(r, { status: r.ok ? 200 : 500 })
}
