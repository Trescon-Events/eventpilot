import { getGraphAppToken } from '@/app/lib/email/graph-mail'

/* Signals intake: reads the shared mailbox through Microsoft Graph (the Mail.ReadWrite application permission EventPilot already holds; only reads are made here).
   Text is returned to the caller for classification in memory and is never stored. */

export const SIGNALS_MAILBOX = 'digital@tresconglobal.com'
const G = 'https://graph.microsoft.com/v1.0'

export type RawMail = { id: string; subject: string; from: string; receivedAt: string; text: string }

async function gget(path: string, token: string, text = false): Promise<{ status: number; json: unknown }> {
  const r = await fetch(G + path, { headers: { Authorization: `Bearer ${token}`, ...(text ? { Prefer: 'outlook.body-content-type="text"' } : {}) }, signal: AbortSignal.timeout(20_000) })
  return { status: r.status, json: await r.json().catch(() => null) }
}

export async function readNewMail(mailbox: string, since: Date, max = 200): Promise<RawMail[]> {
  const token = await getGraphAppToken()
  const out: RawMail[] = []
  let path: string | null = `/users/${encodeURIComponent(mailbox)}/mailFolders/inbox/messages?$filter=${encodeURIComponent(`receivedDateTime ge ${since.toISOString()}`)}&$orderby=receivedDateTime asc&$top=50&$select=id,subject,from,receivedDateTime,body`
  while (path && out.length < max) {
    const { status, json } = await gget(path, token, true)
    const j = json as { value?: { id: string; subject?: string; from?: { emailAddress?: { address?: string } }; receivedDateTime: string; body?: { content?: string } }[]; '@odata.nextLink'?: string; error?: { message?: string } } | null
    if (status !== 200 || !j?.value) throw new Error(`Graph read failed (${status}): ${j?.error?.message?.slice(0, 160) ?? 'no detail'}`)
    for (const m of j.value) out.push({ id: m.id, subject: m.subject ?? '', from: m.from?.emailAddress?.address ?? '', receivedAt: m.receivedDateTime, text: m.body?.content ?? '' })
    path = j['@odata.nextLink'] ? j['@odata.nextLink'].replace(G, '') : null
  }
  return out
}

export type MailboxKind = 'user_mailbox' | 'm365_group' | 'distribution_list' | 'unknown'
export type ConnectionTest = { mailbox: string; kind: MailboxKind; readable: boolean; detail: string; next_step: string | null }

/** Tells us what digital@ actually is and whether EventPilot can read its inbox. Read-only. */
export async function testConnection(mailbox = SIGNALS_MAILBOX): Promise<ConnectionTest> {
  let token: string
  try { token = await getGraphAppToken() } catch (e) { return { mailbox, kind: 'unknown', readable: false, detail: `Could not get a Microsoft token: ${e instanceof Error ? e.message : 'failed'}`, next_step: 'Check the Microsoft app credentials in Keys & Credentials.' } }
  const inbox = await gget(`/users/${encodeURIComponent(mailbox)}/mailFolders/inbox?$select=totalItemCount`, token)
  if (inbox.status === 200) return { mailbox, kind: 'user_mailbox', readable: true, detail: `The inbox is readable (${(inbox.json as { totalItemCount?: number })?.totalItemCount ?? '?'} messages).`, next_step: null }
  const grp = await gget(`/groups?$filter=${encodeURIComponent(`mail eq '${mailbox.replace(/'/g, "''")}'`)}&$select=id,groupTypes,mailEnabled,securityEnabled`, token)
  const g = (grp.json as { value?: { groupTypes?: string[]; mailEnabled?: boolean }[] } | null)?.value?.[0]
  if (g) {
    const unified = g.groupTypes?.includes('Unified')
    return unified
      ? { mailbox, kind: 'm365_group', readable: false, detail: 'It is a Microsoft 365 Group. Its mail lives in the group, not in a user inbox.', next_step: 'Either give the Microsoft app the Group.Read.All permission (admin consent), or create a shared mailbox such as signals@ and add it to the group.' }
      : { mailbox, kind: 'distribution_list', readable: false, detail: 'It is a distribution list. It forwards mail to members and has no inbox of its own, so there is nothing to read.', next_step: 'Create a shared mailbox (for example signals@tresconglobal.com), add it as a member of digital@, and enter it as the mailbox on the Signals Settings tab.' }
  }
  return { mailbox, kind: 'unknown', readable: false, detail: `Graph answered ${inbox.status} for the inbox${grp.status !== 200 ? ` and ${grp.status} for the group lookup (the app may lack Group.Read.All)` : ' and found no group with that address'}.`, next_step: 'In Exchange admin, check what digital@ is (shared mailbox, group or distribution list).' }
}
