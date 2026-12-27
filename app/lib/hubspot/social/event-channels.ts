import { supabaseAdmin } from '@/app/lib/supabase'
import { listChannels, type Channel, type Network } from './publisher'

/* Which HubSpot channels belong to which event (chosen on the event's Integrations page). HubSpot's account has ~80 channels
   across every Trescon event; an event only ever offers its own. */

export type EventChannel = { id: string; network: Network; name: string; handle: string }

export async function getEventChannels(eventId: string): Promise<EventChannel[]> {
  const { data } = await supabaseAdmin.from('event_hubspot_channels').select('channel_id, network, name, handle').eq('event_id', eventId).order('network').order('name')
  return (data ?? []).map(r => ({ id: r.channel_id as string, network: r.network as Network, name: r.name as string, handle: (r.handle as string | null) ?? '' }))
}

export async function setEventChannels(eventId: string, channels: EventChannel[], byStaffId: string | null): Promise<void> {
  await supabaseAdmin.from('event_hubspot_channels').delete().eq('event_id', eventId)
  if (!channels.length) return
  const { error } = await supabaseAdmin.from('event_hubspot_channels').insert(channels.map(c => ({ event_id: eventId, channel_id: c.id, network: c.network, name: c.name, handle: c.handle || null, updated_by: byStaffId })))
  if (error) throw new Error(error.message)
}

/** The event's channels that this person can actually post to right now (their HubSpot rights), or why not. */
export async function publishableEventChannels(eventId: string, staffId: string): Promise<{ channels: Channel[]; mapped: number; problem: { code: string; message: string } | null }> {
  const mapped = await getEventChannels(eventId)
  if (!mapped.length) return { channels: [], mapped: 0, problem: { code: 'no_channels', message: "No social channels are chosen for this event yet. Choose them on the event's Integrations page." } }
  const r = await listChannels(staffId)
  if (!r.ok) return { channels: [], mapped: mapped.length, problem: { code: r.code, message: r.message } }
  const rights = new Map(r.channels.map(c => [c.id, c]))
  const channels = mapped.map(m => rights.get(m.id)).filter((c): c is Channel => !!c && c.active && c.canPublish)
  return { channels, mapped: mapped.length, problem: channels.length ? null : { code: 'no_rights', message: 'Your HubSpot account cannot publish to any of this event’s channels. Ask a HubSpot admin for access, or reconnect with the right account.' } }
}
