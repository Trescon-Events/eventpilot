import { supabaseAdmin } from '@/app/lib/supabase'
import { EMPTY_REGISTER, type Register } from './tracking'

export const TRACKING_KIND = 'tracking'
export const asRegister = (x: unknown): Register => (x && typeof x === 'object' && Array.isArray((x as Register).tags) ? x as Register : EMPTY_REGISTER)

/** The approved register (the live 'tracking' version) for a site, or null when none has been approved yet. */
export async function liveRegister(eventId: string): Promise<{ id: string; register: Register } | null> {
  const { data } = await supabaseAdmin.from('website_versions').select('id, snapshot').eq('event_id', eventId).eq('kind', TRACKING_KIND).eq('status', 'published').order('published_at', { ascending: false }).limit(1).maybeSingle()
  return data ? { id: data.id as string, register: asRegister(data.snapshot) } : null
}
