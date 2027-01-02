/* Every kind of system alert EventPilot can raise. Adding a new kind = one entry here; the Super Admin then chooses who receives it (Admin > Super Admin > Alerts),
   and the code that raises it calls sendAlert(<key>, …) from app/lib/alerts/send.ts. Pure (no server imports) so the settings screen shares it. */

import { SENDER, type SenderName } from '../email/sender-names'

/** sender = the name shown as the sender of its email; without one it is "EventPilot". */
export type AlertType = { key: string; label: string; description: string; sender?: SenderName }

export const ALERT_TYPES: AlertType[] = [
  { key: 'site_health_failed', sender: SENDER.website, label: 'Website health check failed', description: 'A daily check on a registered event website failed (site unreachable, analytics receiving nothing, Search Console not verified, robots.txt blocking everything). Sent once when a check starts failing, not every day.' },
  { key: 'hubspot_sync_gap', label: 'HubSpot form not syncing', description: 'A HubSpot form submission has not reached EventPilot for 30+ minutes, or a form\'s HubSpot workflow was switched off or lost its re-enrollment setting.' },
  { key: 'email_sender_critical', sender: SENDER.domain, label: 'Email sender: urgent problem', description: 'A sending domain is on a blocklist, has lost its SPF/DMARC protection, or is about to expire. Sent once when the problem appears. Fix steps are in the message.' },
  { key: 'email_sender_digest', sender: SENDER.domain, label: 'Email sender: daily digest', description: 'One daily email listing every open email-sender problem and how many domains and mailboxes are healthy. Not sent on days with nothing open.' },
  { key: 'email_sender_change', sender: SENDER.domain, label: 'Email sender: change needs approval', description: 'Someone proposed a change to a sending domain or Microsoft setting (for example a DNS record) and another admin has to approve or reject it. The proposer cannot approve their own change.' },
]

export const alertTypeByKey = (key: string): AlertType | undefined => ALERT_TYPES.find(t => t.key === key)
