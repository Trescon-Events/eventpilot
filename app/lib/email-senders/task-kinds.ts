/* The guided tasks. PURE: each kind turns a few facts into a title, a summary and numbered steps. A step has what to do, the detail (where to click, what to type) and
   optionally a link. Tasks exist only for things a person must do; EventPilot does everything else itself. */
export type TaskStep = { title: string; detail: string; link?: string }
export type TaskKind = 'dkim_signing' | 'classify_domain' | 'renew_domain' | 'mailivery_weekly'
export type TaskDraft = { kind: TaskKind; title: string; summary: string; steps: TaskStep[]; dueDays: number }
const APP = '/admin/marketing/email-senders'

export function dkimSigning(p: { domain: string; tenantInitial: string }): TaskDraft {
  return {
    kind: 'dkim_signing', dueDays: 3,
    title: `Switch on Microsoft DKIM signing for ${p.domain}`,
    summary: `EventPilot has published the two DKIM records for ${p.domain}. Microsoft will not sign mail with them until someone switches signing on in the ${p.tenantInitial.replace('.onmicrosoft.com', '')} tenant. Only a tenant admin can do this.`,
    steps: [
      { title: 'Sign in to the Microsoft Defender portal as an admin of the tenant', detail: `Use an admin account of the ${p.tenantInitial.replace('.onmicrosoft.com', '')} tenant (not the other tenant). MFA applies.`, link: 'https://security.microsoft.com/dkimv2' },
      { title: 'Open the DKIM page', detail: 'Left menu: Email & collaboration > Policies & rules > Threat policies > Email authentication settings > the DKIM tab.' },
      { title: `Select ${p.domain}`, detail: `Click the domain in the list. If it is not listed, the domain has not been added to this tenant yet: add it first in the Microsoft 365 admin centre (Settings > Domains), then come back.` },
      { title: 'Turn signing on', detail: 'Switch "Sign messages for this domain with DKIM signatures" to ON. If Microsoft says the CNAME records cannot be found, wait 15 minutes and try again (DNS needs a moment).' },
      { title: 'Confirm', detail: 'The panel should now say "Signing DKIM signatures for this domain is enabled". Tick this step and mark the task done.' },
    ],
  }
}
export function classifyDomain(p: { domain: string; expiry: string | null }): TaskDraft {
  return {
    kind: 'classify_domain', dueDays: 7,
    title: `Tell EventPilot what ${p.domain} is for`,
    summary: `${p.domain} appeared in the GoDaddy account${p.expiry ? ` (expires ${p.expiry})` : ''} and was added automatically. EventPilot already knows its registrar, expiry, DNS host and Microsoft tenant. It cannot know the purpose.`,
    steps: [
      { title: 'Open the domain', detail: 'Email Senders > Domains > click the domain.', link: `${APP}/domains` },
      { title: 'Set what it is', detail: 'Kind (main event, outreach, transactional or other) and a one-line purpose. A reserved name that will never send mail stays "Other".' },
      { title: 'Enter the yearly renewal cost and currency', detail: 'It is in the GoDaddy order or the portfolio page. The review emails show it.' },
      { title: 'If it will send mail, link it to an event', detail: 'Email Senders > Events > Assign a sender to an event. Skip this for a reserved name.', link: `${APP}/events` },
    ],
  }
}
export function renewDomain(p: { domain: string; expiry: string; cost: string | null }): TaskDraft {
  return {
    kind: 'renew_domain', dueDays: 0,
    title: `Renew ${p.domain} by hand before ${p.expiry}`,
    summary: `${p.domain} expires on ${p.expiry}. Renewals are paid manually, so it will lapse unless someone renews it${p.cost ? ` (about ${p.cost})` : ''}. If it is no longer needed, mark it Stop on the Renewals page instead and this task closes.`,
    steps: [
      { title: 'Sign in to GoDaddy as the account owner', detail: 'The account that holds the domains.', link: 'https://dcc.godaddy.com/control/portfolio' },
      { title: `Find ${p.domain} in the Domain Portfolio`, detail: 'Search the name, open it, and choose Renew.' },
      { title: 'Choose the term and pay', detail: 'One year is enough unless there is a reason. Pay with the card; the 3-D Secure / OTP step is yours.' },
      { title: 'Check the new expiry date', detail: 'The domain page should show a date one year later. EventPilot reads it at the next daily sync and closes this task by itself.' },
    ],
  }
}
export function mailiveryWeekly(p: { week: string }): TaskDraft {
  return {
    kind: 'mailivery_weekly', dueDays: 2,
    title: `Record this week's Mailivery readings (${p.week})`,
    summary: 'Mailivery has no usable API, so its health score and inbox-placement test are typed in. This keeps the warm-up picture current. EventPilot closes the task when it sees a reading dated this week.',
    steps: [
      { title: 'Open the Mailivery dashboard', detail: 'Check Emails Sent Today and that no mailbox needs attention.', link: 'https://app.mailivery.io/campaign/dashboard' },
      { title: 'Note any mailbox with a spam rate above 10%', detail: 'Lower its Email Per Day to 20 in Mailivery (the mailbox page > Preferences).' },
      { title: 'Type each domain\'s health score into EventPilot', detail: 'Email Senders > Domains > the domain > Reputation readings > Mailivery health score. Run an Inbox Placement Test first once before 14 January, and record it too.', link: `${APP}/domains` },
    ],
  }
}
export const isoWeek = (d: Date) => { const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day); const y = t.getUTCFullYear(); return `${y}-W${String(Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 86_400_000 + 1) / 7)).padStart(2, '0')}` }
