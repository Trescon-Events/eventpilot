/* The guided tasks. PURE: each kind turns a few facts into a title, a summary and numbered steps. A step has what to do, the detail (where to click, what to type) and
   optionally a link. Tasks exist only for things a person must do; EventPilot does everything else itself. */
export type TaskStep = { title: string; detail: string; link?: string }
export type TaskKind = 'dkim_signing' | 'classify_domain' | 'renew_domain' | 'mailivery_weekly' | 'ms_connect' | 'google_connect'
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
export function msConnect(): TaskDraft {
  return { kind: 'ms_connect', dueDays: 14, title: 'Connect Microsoft 365 so EventPilot can add domains to the outreach tenant',
    summary: 'A one-time app registration in the outreach tenant (needs a tenant admin and MFA). After it, onboarding a domain adds it to Microsoft 365, proves ownership and sets mail routing by itself. The app can only manage domains.',
    steps: [
      { title: 'Sign in to Microsoft Entra as an admin of the outreach tenant', detail: 'Use the tresconoutreach tenant admin account.', link: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade' },
      { title: 'Register an app', detail: 'App registrations > New registration. Name: EventPilot domains. Supported account types: this organizational directory only. No redirect URI. Register.' },
      { title: 'Copy two ids', detail: 'On the app\'s Overview page copy the Application (client) ID and the Directory (tenant) ID.' },
      { title: 'Create a secret', detail: 'Certificates & secrets > New client secret > 24 months > Add. Copy the Value immediately; Microsoft shows it only once.' },
      { title: 'Give it the domain permission', detail: 'API permissions > Add a permission > Microsoft Graph > Application permissions > Domain.ReadWrite.All > Add. Then click "Grant admin consent for tresconoutreach" and confirm.' },
      { title: 'Paste the three values into EventPilot', detail: 'Domains > Settings > Microsoft 365: tenant id, client id, secret. Save, then Test. EventPilot closes this task when the test passes.', link: '/admin/domains/settings' },
    ] }
}
export function googleConnect(): TaskDraft {
  return { kind: 'google_connect', dueDays: 14, title: 'Connect Google so EventPilot can manage Postmaster Tools',
    summary: 'A one-time Google sign-in by the account that owns the Postmaster domains. After it, EventPilot adds each domain to Postmaster Tools, publishes the proof record, and reads its spam rate and authentication daily.',
    steps: [
      { title: 'Open the Google Cloud console as the digital@ account', detail: 'Create a project named EventPilot (or reuse one).', link: 'https://console.cloud.google.com/projectcreate' },
      { title: 'Enable the API', detail: 'APIs & Services > Library > search "Gmail Postmaster Tools API" > Enable.', link: 'https://console.cloud.google.com/apis/library' },
      { title: 'Set up the consent screen', detail: 'APIs & Services > OAuth consent screen. Choose Internal if the account is in a Google Workspace, otherwise External and add digital@ as a test user. Add the scopes postmaster.domain and postmaster.traffic.readonly.' },
      { title: 'Create an OAuth client', detail: 'Credentials > Create credentials > OAuth client ID > Web application. Authorised redirect URI, exactly: https://eventpilot.tresconglobal.com/api/marketing/email-senders/google/callback. Create, then copy the client ID and secret.' },
      { title: 'Paste them into EventPilot and sign in', detail: 'Domains > Settings > Google: client id and secret, Save, then "Connect Google" and approve with the account that owns Postmaster. EventPilot closes this task when the test passes.', link: '/admin/domains/settings' },
    ] }
}
export const isoWeek = (d: Date) => { const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day); const y = t.getUTCFullYear(); return `${y}-W${String(Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 86_400_000 + 1) / 7)).padStart(2, '0')}` }
