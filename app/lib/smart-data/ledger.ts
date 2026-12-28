// Every paid call goes through here (PRD 4.6 and 8): logged before it is made, never bought twice inside the reuse period,
// and never repeated when we cannot tell whether the provider charged for it.

export const REUSE_DAYS = 90
const PENDING_GRACE_MS = 10 * 60_000

export interface LedgerRow { id: string; status: 'pending' | 'ok' | 'failed' | 'uncertain'; response: unknown; createdAt: string }
export interface LedgerMeta { provider: string; operation: string; callKey: string; staffId?: string | null; eventId?: string | null; contactId?: string | null; jobId?: string | null }
export interface LedgerStore {
  /** The one row that blocks a new call for this key, if any. */
  live(callKey: string): Promise<LedgerRow | null>
  /** Insert a pending row. Null when another live row got there first. */
  begin(meta: LedgerMeta): Promise<string | null>
  finish(id: string, patch: { status: 'ok' | 'failed' | 'uncertain'; credits?: number; estimated?: boolean; response?: unknown; error?: string }): Promise<void>
  supersede(id: string): Promise<void>
}

/** The provider certainly did not charge (rejected, rate limited, out of credits): safe to try again. */
export class NotCharged extends Error {}
export class OutOfCredits extends NotCharged { constructor(public provider: string) { super(`${provider} is out of credits`) } }
export class RateLimited extends NotCharged { constructor(public provider: string) { super(`${provider} asked us to slow down`) } }
/** An earlier call may have charged and its answer was lost. A person decides; the app does not buy it again. */
export class Uncertain extends Error {}
export class InProgress extends Error {}

export interface Paid<T> { value: T; credits: number; estimated?: boolean }

export async function paidCall<T>(store: LedgerStore, meta: LedgerMeta, run: () => Promise<Paid<T>>, opts: { reusable?: (v: T) => boolean; now?: number } = {}): Promise<{ value: T; credits: number; reused: boolean }> {
  const now = opts.now ?? Date.now()
  const prior = await store.live(meta.callKey)
  if (prior) {
    const age = now - Date.parse(prior.createdAt)
    if (age > REUSE_DAYS * 864e5) await store.supersede(prior.id)
    else if (prior.status === 'ok') {
      if (!opts.reusable || opts.reusable(prior.response as T)) return { value: prior.response as T, credits: 0, reused: true }
      await store.supersede(prior.id)
    } else if (prior.status === 'pending' && age < PENDING_GRACE_MS) throw new InProgress(`${meta.provider} is already being asked for this`)
    else {
      if (prior.status === 'pending') await store.finish(prior.id, { status: 'uncertain', error: 'No answer was recorded' })
      throw new Uncertain(`An earlier ${meta.provider} call may already have been charged. It is not repeated automatically.`)
    }
  }
  const id = await store.begin(meta)
  if (!id) throw new InProgress(`${meta.provider} is already being asked for this`)
  let paid: Paid<T>
  try {
    paid = await run()
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    await store.finish(id, { status: e instanceof NotCharged ? 'failed' : 'uncertain', error })
    throw e
  }
  await store.finish(id, { status: 'ok', credits: paid.credits, estimated: paid.estimated, response: paid.value })
  return { value: paid.value, credits: paid.credits, reused: false }
}
