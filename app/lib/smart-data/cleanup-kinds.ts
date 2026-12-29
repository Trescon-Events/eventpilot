// The words for the monthly clean-up, shared by the screen and the server.
export const KINDS = {
  duplicate: ['Held twice', 'The same person seems to have two records. The details are joined into one record. Same name and email is ticked. Same name and company may be two people, so tick those one by one, only when you are sure.'],
  old: ['Not used for 12 months', 'Removed from Smart Data. Anyone who is in HubSpot stays there.'],
  in_hubspot: ['Safe in HubSpot', 'Sent to HubSpot from here, nothing new found since, and not used for 90 days. Only the copy here is removed. Records with a phone number are not ticked.'],
  incomplete: ['No working email', 'No email that works is held, and nobody has used the record for 90 days. Records with a phone number are not ticked, because phone numbers are expensive to buy again.'],
} as const
export type Kind = keyof typeof KINDS
export const isKind = (k: unknown): k is Kind => typeof k === 'string' && Object.hasOwn(KINDS, k)
export interface Count { kind: Kind; total: number; ticked: number; /** ticked, and a phone number would go with them */ phones: number; removed: number; merged: number; skipped: number }
export interface Cleanup { id: string; month: string; status: 'proposed' | 'approved' | 'done' | 'dismissed' | 'expired'; decided_by: string | null; decided_at: string | null; finished_at: string | null; created_at: string; counts: Count[]; /** stands for exactly who is ticked */ mark: string | null }
interface Held { id: string; full_name: string; job_title: string | null; linkedin_url: string | null; source: string; company: { name: string } | null; emails: { email: string; status: string }[]; phones: { phone: string }[] }
export interface CleanupPerson { id: number; tick: boolean; unsure: boolean; why: string | null; contact: Held | null; keep: Held | null }
export const PAGE = 50
