// The words for the monthly clean-up, shared by the screen and the server.
export const KINDS = {
  duplicate: ['Held twice', 'The same person seems to have two records. The details are joined into one record. Same name and email is ticked; same name and company may be two people, so tick only the ones you are sure of.'],
  old: ['Not used for 12 months', 'Removed from Smart Data. Anyone who is in HubSpot stays there.'],
  in_hubspot: ['Safe in HubSpot', 'Already in HubSpot and not used here for 90 days. Only the copy here is removed.'],
  incomplete: ['No working email', 'No email that works is held, and nobody has used the record for 90 days.'],
} as const
export type Kind = keyof typeof KINDS
export const isKind = (k: unknown): k is Kind => typeof k === 'string' && Object.hasOwn(KINDS, k)
export interface Count { kind: Kind; total: number; ticked: number; removed: number; merged: number; skipped: number }
export interface Cleanup { id: string; month: string; status: 'proposed' | 'approved' | 'done' | 'dismissed' | 'expired'; decided_by: string | null; decided_at: string | null; finished_at: string | null; created_at: string; counts: Count[] }
interface Held { id: string; full_name: string; job_title: string | null; linkedin_url: string | null; source: string; company: { name: string } | null; emails: { email: string; status: string }[] }
export interface CleanupPerson { id: number; tick: boolean; why: string | null; contact: Held | null; keep: Held | null }
export const PAGE = 50
