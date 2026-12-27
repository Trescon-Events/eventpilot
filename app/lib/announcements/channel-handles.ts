// Self Promo "Send to Speaker" (2026-08-18): the email urging a speaker to
// tag the event's channels needs to list what those channels actually are.
// Per product decision, this list comes from the event's own social channels
// (chosen on its Integrations page, stored in event_hubspot_channels) — never a
// per-speaker field — so it's always accurate with zero producer upkeep.
import type { EventChannel } from '@/app/lib/hubspot/social/event-channels'

const NETWORK_LABEL: Record<string, string> = {
  LINKEDIN: 'LinkedIn', TWITTER: 'X', INSTAGRAM: 'Instagram', FACEBOOK: 'Facebook', YOUTUBE: 'YouTube', TIKTOK: 'TikTok',
}

// Joined with <br> — inserted directly into an email_templates.body_html
// via renderEmailTemplate()'s plain substitute(), which doesn't escape any
// variable (matches how every other template variable in this codebase is
// substituted, e.g. recipient_name).
export function formatChannelHandles(channels: EventChannel[]): string {
  const lines = channels.map(c => {
    const label = NETWORK_LABEL[c.network] ?? c.network
    return c.handle ? `${label}: @${c.handle.replace(/^@/, '')}` : c.name ? `${label}: ${c.name}` : label
  })
  return lines.length ? lines.join('<br>') : '(no connected channels yet)'
}
