/*
  Sandbox mode — a test-only "sign in as" shortcut for the separate test project
  (Finance Portal handover, Dec 2026). EventPilot is Microsoft SSO only; fake test
  people have no Microsoft account, so in a TEST environment this lets a developer
  pick a fake person from a list.

  It is built to be impossible to turn on in production:
    1. EVENTPILOT_SANDBOX must be exactly "1" (Railway production never sets it).
    2. It refuses if the database address is the live project, or if the site URL is
       the live domain, or if running as a production build on the live domain.
    3. Only people whose email ends in @example.invalid can be picked, so a real
       staff account can never be signed in this way.
*/
const LIVE_PROJECT_REF = 'yuyxfxoevztugtfgduks'
export const SANDBOX_EMAIL_SUFFIX = '@example.invalid'

export function sandboxStatus(): { on: boolean; reason?: string } {
  if (process.env.EVENTPILOT_SANDBOX !== '1') return { on: false, reason: 'not enabled' }
  const db = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').toLowerCase()
  if (!db) return { on: false, reason: 'database address missing' }
  if (db.includes(LIVE_PROJECT_REF)) return { on: false, reason: 'refused: this is the live database' }
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? '').toLowerCase()
  if (site.includes('eventpilot.tresconglobal.com')) return { on: false, reason: 'refused: this is the live site' }
  return { on: true }
}

export function sandboxOn(): boolean {
  const s = sandboxStatus()
  if (!s.on && process.env.EVENTPILOT_SANDBOX === '1') console.error(`[sandbox] ${s.reason}`)
  return s.on
}
