'use client'

import PageHeader from '@/app/components/PageHeader'
import AccessTab from '@/app/components/AccessTab'
import ThresholdsCard from '../ThresholdsCard'
import ReviewersCard from '../ReviewersCard'

/* Settings > Access for Email Senders: the same admin/user tiers every other module has.
   User = see everything, add and edit records, run checks, propose changes. Admin = also approve changes, the password vault, the Mailivery key, and granting access here. */
export default function EmailSendersSettingsPage() {
  return (
    <div style={{ padding: '24px', maxWidth: '900px' }}>
      <PageHeader eyebrow="Email Senders" title="Settings" description="Who can use Email Senders. A person whose proposal is waiting can never approve it themselves, whatever their tier." />
      <div style={{ display: 'flex', gap: '8px', margin: '16px 0 8px' }}>
        <button style={{ padding: '8px 16px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--card-hi)', color: 'var(--ink3)', fontSize: '13px', fontWeight: 800, fontFamily: 'inherit' }}>Access</button>
      </div>
      <div style={{ fontSize: '13px', color: 'var(--ink3)', marginBottom: 12 }}>
        <b>User</b>: sees everything, adds and edits domains and mailboxes, assigns senders to events, runs checks and proposes changes. <b>Admin</b>: also approves or rejects changes, uses the password vault, manages the Mailivery key and grants access here. Platform admins always have admin access. Alert recipients are set under Admin &gt; Super Admin &gt; Alerts.
      </div>
      <AccessTab moduleKey="email-senders" moduleLabel="Email Senders" />
      <div style={{ marginTop: 16 }}><ReviewersCard /></div>
      <div style={{ marginTop: 16 }}><ThresholdsCard /></div>
    </div>
  )
}
