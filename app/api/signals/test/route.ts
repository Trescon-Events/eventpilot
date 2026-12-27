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
  const t = await testConnection(b.mailbox || SIGNALS_MAILBOX)
  await supabaseAdmin.from('signal_mailbox_state').upsert({ mailbox: t.mailbox, kind_of_mailbox: t.kind })
  return NextResponse.json(t)
}
