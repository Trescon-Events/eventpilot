import PageHeader from '@/app/components/PageHeader'
import SettingsTabs from './SettingsTabs'

/* Finance Portal settings (PRD section 5, screen 10): roles, approval rules, expense types, exchange rates, offices.
   Who may open each tab is decided by the API behind it (finance admins; the Board role only by Board members);
   this page only hides what the signed-in person cannot use. */
export default function FinanceSettingsPage() {
  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title="Settings" />
      <SettingsTabs />
    </div>
  )
}
