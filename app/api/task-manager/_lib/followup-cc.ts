/* Who is copied on a follow-up reminder (Madhu, 1 Jan 2027).
   - The Super Admin's reminders are copied to nobody.
   - A manager is copied only when their own team member has to do the late task, not when that person merely assigned it to somebody else.
   - The Branding head is copied when Branding or a vendor is involved, as before. */
export type CcInput = { recipientEmail: string | null | undefined; isSuperAdmin: boolean; mustDoATask: boolean; brandingInvolved: boolean; brandingHeadEmail: string; managerEmail: string | null | undefined }

export function followupCc(i: CcInput): string[] {
  if (i.isSuperAdmin) return []
  const cc: string[] = []
  if (i.brandingInvolved) cc.push(i.brandingHeadEmail)
  const manager = i.managerEmail?.trim()
  if (i.mustDoATask && manager) cc.push(manager)
  const self = (i.recipientEmail ?? '').trim().toLowerCase(), seen = new Set<string>()
  return cc.filter(e => { const k = e.toLowerCase(); if (k === self || seen.has(k)) return false; seen.add(k); return true })
}
