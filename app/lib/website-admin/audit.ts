import { NextRequest } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'

/* Append-only audit for the Website Admin module. Unlike the ops audit this one is STRICT for changes that go live: callers that publish must treat `false` as
   "do not proceed" (see requireAudit). Reads and low-risk edits may ignore the result. */

export const clientIp = (req: NextRequest) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? req.headers.get('x-real-ip') ?? 'unknown'

export async function logWebsiteAudit(req: NextRequest, e: {
  eventId: string | null; action: string; targetType?: string; targetId?: string; before?: unknown; after?: unknown; note?: string
}): Promise<boolean> {
  const session = getSession(req)
  let actorName: string | null = null
  if (session?.sid) {
    const { data } = await supabaseAdmin.from('staff_members').select('name').eq('id', session.sid).maybeSingle()
    actorName = (data?.name as string) ?? null
  }
  const { error } = await supabaseAdmin.from('website_admin_audit').insert({
    event_id: e.eventId, actor_id: session?.sid ?? null, actor_name: actorName, action: e.action,
    target_type: e.targetType ?? null, target_id: e.targetId ?? null,
    before: e.before ?? null, after: e.after ?? null, note: e.note ?? null, ip: clientIp(req),
  })
  if (error) console.error('[website-audit] insert failed:', error.message)
  return !error
}
