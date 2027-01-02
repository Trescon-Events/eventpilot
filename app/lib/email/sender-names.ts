/* The names people see as the sender of EventPilot's automatic emails (Madhu, 2 Jan 2027), so that an inbox shows at once what an email is about. One name per subject, the same for every event: the event or
   website is named in the subject line. The address is always the same no-reply address. Anything without a name here goes out as "EventPilot". Pure. */
export const SENDER = {
  dailySummary: 'Website Daily Summary',      // the daily figures of a website or a series of websites
  website: 'Website Alerts',                  // something on a website needs a person: pages, tracking, visits, content, changes
  domain: 'Domain Alerts',                    // domains and email senders: renewals, blocklists, DNS fixes, approvals, the daily digest
} as const
export type SenderName = (typeof SENDER)[keyof typeof SENDER]

const DEFAULT_ADDRESS = 'noreply@eventpilot.tresconglobal.com'
/** configured = RESEND_FROM: a bare address or "Name <address>". Without a name of its own an email keeps the configured one, or "EventPilot". */
export function senderLine(configured: string | undefined, name?: SenderName): string {
  const raw = (configured ?? '').trim(), address = raw.match(/<([^<>]+)>/)?.[1].trim() ?? (raw || DEFAULT_ADDRESS)
  return !name && raw.includes('<') ? raw : `${name ?? 'EventPilot'} <${address}>`
}
/** The sender no longer says which website it is, so the subject always does. */
export const subjectFor = (website: string | null | undefined, subject: string): string => (!website || subject.toLowerCase().includes(website.toLowerCase()) ? subject : `${website}: ${subject}`)
