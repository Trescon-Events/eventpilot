import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { gateSignalsApi } from '@/app/lib/signals/access'
import { SIGNALS_MAILBOX, testConnection } from '@/app/lib/signals/intake'
import { runSignals } from '@/app/lib/signals/run'

/* POST { action: 'test' | 'scan', mailbox? }  test = tells us what digital@ is and whether its inbox is readable; scan = run the intake now ("Check now"). Admin only. */
export async function POST(req: NextRequest) {
  const g = await gateSignalsApi(req, 'admin'); if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({})) as { action?: string; mailbox?: string }
  if (b.action === 'scan') return NextResponse.json({ runs: await runSignals().catch(e => [{ error: e instanceof Error ? e.message : 'failed' }]) })
  // No address typed: test the mailbox already configured, never silently fall back to digital@ (it would re-add it).
  let box = b.mailbox
  if (!box) { const { data } = await supabaseAdmin.from('signal_mailbox_state').select('mailbox').order('mailbox').limit(1); box = data?.[0]?.mailbox }
  const t = await testConnection(box || SIGNALS_MAILBOX)
  if (!b.mailbox) await supabaseAdmin.from('signal_mailbox_state').update({ kind_of_mailbox: t.kind }).eq('mailbox', t.mailbox)
  return NextResponse.json(t)
}
