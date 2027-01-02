import { Resend } from 'resend'
import { senderLine, type SenderName } from './sender-names'

/* The one way to send a SYSTEM notification — an automatic email EventPilot sends about something that happened
   ("X submitted outstanding items", post went live, schedule changed…). Always from the no-reply address, for every
   event, so it never reads as coming from a staff member. (2026-10-07, per Madhu — producers were receiving these as
   "Madhukar Dudda" because the sender came from an email template's stored sender.)

   Internal only. Anything an OUTSIDER receives (speakers, clients, external approvers, guests) must read as a real Trescon
   staff member — those go out as the speaker's producer, in the speaker's thread (see speaker-thread.ts / sender-identity.ts). */

/** The sender of every INTERNAL system notification: the no-reply address, shown as "EventPilot" or as one of the names in sender-names.ts. RESEND_FROM may be a bare address or "Name <address>". */
export const systemFrom = (name?: SenderName): string => senderLine(process.env.RESEND_FROM || process.env.RESEND_FROM_EMAIL, name)

export async function sendSystemMail(opts: { to: string | string[]; cc?: string[]; subject: string; html: string; sender?: SenderName }): Promise<void> {
  if (!process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY not configured — system notification not sent')
  const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: systemFrom(opts.sender), to: opts.to, ...(opts.cc?.length ? { cc: opts.cc } : {}), subject: opts.subject, html: opts.html })
  if (error) throw new Error(`System notification failed: ${error.message}`)
}
