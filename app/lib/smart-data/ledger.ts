// Every paid call goes through here (PRD 4.6 and 8): logged before it is made, never bought twice inside the reuse period,
// and never repeated when we cannot tell whether the provider charged for it.

export const REUSE_DAYS = 90
const PENDING_GRACE_MS = 10 * 60_000

export interface LedgerRow { id: string; status: 'pending' | 'ok' | 'failed' | 'uncertain'; response: unknown; createdAt: string; ref?: string | null }
export interface LedgerMeta { provider: string; operation: string; callKey: string; staffId?: string | null; eventId?: string | null; contactId?: string | null; jobId?: string | null; requestId?: string | null }
export interface LedgerStore {
  /** The one row that blocks a new call for this key, if any. */
  live(callKey: string): Promise<LedgerRow | null>
  /** Insert a pending row. Null when another live row got there first. */
  begin(meta: LedgerMeta): Promise<string | null>
  finish(id: string, patch: { status: 'ok' | 'failed' | 'uncertain'; credits?: number; estimated?: boolean; response?: unknown; error?: string }): Promise<void>
  supersede(id: string): Promise<void>
  /** Remember the provider's request number, so a slow answer can be collected later. */
  setRef(id: string, ref: string): Promise<void>
}

/** The provider certainly did not charge (rejected, rate limited, out of credits): safe to try again. */
export class NotCharged extends Error {}
export class OutOfCredits extends NotCharged { constructor(public provider: string) { super(`${provider} is out of credits`) } }
export class RateLimited extends NotCharged { constructor(public provider: string) { super(`${provider} asked us to slow down`) } }
/** Trying again would give the same answer, so the person is told straight away. */
export class GiveUp extends Error {}
/** This request has used the credits it was approved for. */
export class SpendLimit extends Error {}
/** An earlier call may have charged and its answer was lost. A person decides; the app does not buy it again. */
export class Uncertain extends Error {}
export class InProgress extends Error {}
/** The provider accepted the request and is still working on it. Collect the answer later; do not ask again. */
export class Waiting extends Error {}

export interface Paid<T> { value: T; credits: number; estimated?: boolean }

export async function paidCall<T>(store: LedgerStore, meta: LedgerMeta, run: () => Promise<Paid<T>>, opts: { reusable?: (v: T, ageMs: number) => boolean; now?: number; onWaiting?: (id: string) => Promise<void> } = {}): Promise<{ value: T; credits: number; reused: boolean; at: string }> {
  const now = opts.now ?? Date.now()
  const prior = await store.live(meta.callKey)
  if (prior) {
    const age = now - Date.parse(prior.createdAt)
    if (age > REUSE_DAYS * 864e5) await store.supersede(prior.id)
    else if (prior.status === 'ok') {
      if (!opts.reusable || opts.reusable(prior.response as T, age)) return { value: prior.response as T, credits: 0, reused: true, at: prior.createdAt }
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
    if (e instanceof Waiting && opts.onWaiting) { await opts.onWaiting(id); throw e }
    const error = e instanceof Error ? e.message : String(e)
    await store.finish(id, { status: e instanceof NotCharged ? 'failed' : 'uncertain', error })
    throw e
  }
  await store.finish(id, { status: 'ok', credits: paid.credits, estimated: paid.estimated, response: paid.value })
  return { value: paid.value, credits: paid.credits, reused: false, at: new Date(now).toISOString() }
}

const COLLECT_FOR_MS = 24 * 3_600_000

/** A paid request whose answer comes later. The request number is saved at once, so a restart or a second lookup collects
 *  the first answer instead of paying again. `poll` returns null while the provider is still working. */
export async function paidLater<T>(store: LedgerStore, meta: LedgerMeta, start: () => Promise<{ done: Paid<T> } | { ref: string }>, poll: (ref: string) => Promise<Paid<T> | null>, waits: number[], opts: { now?: number; sleep?: (ms: number) => Promise<unknown> } = {}): Promise<{ value: T; credits: number; reused: boolean }> {
  const now = opts.now ?? Date.now(), sleep = opts.sleep ?? ((ms: number) => new Promise(r => setTimeout(r, ms)))
  const collect = async (id: string, ref: string, pauses: number[]) => {
    for (const ms of [...pauses, null]) {
      // Only "out of credits" is a final answer. Any other failure to read it leaves the paid request open, to be read again.
      const r = await poll(ref).catch(async e => {
        if (!(e instanceof OutOfCredits)) return null
        await store.finish(id, { status: 'failed', error: e.message })
        throw e
      })
      if (r) { await store.finish(id, { status: 'ok', credits: r.credits, estimated: r.estimated, response: r.value }); return { value: r.value, credits: r.credits, reused: false } }
      if (ms !== null) await sleep(ms)
    }
    throw new Waiting(`${meta.provider} is still working on this`)
  }
  const prior = await store.live(meta.callKey)
  if (prior?.status === 'pending' && prior.ref) {
    if (now - Date.parse(prior.createdAt) < COLLECT_FOR_MS) return collect(prior.id, prior.ref, waits)
    await store.finish(prior.id, { status: 'uncertain', error: 'The provider never sent its answer' })
    throw new Uncertain(`${meta.provider} never sent its answer. It is not asked again automatically.`)
  }
  let ref: string | null = null
  const first = await paidCall<T | null>(store, meta, async () => {
    const s = await start()
    if ('done' in s) return s.done
    ref = s.ref
    throw new Waiting(`${meta.provider} is still working on this`)
  }, { now, onWaiting: id => store.setRef(id, ref!) }).catch(e => { if (e instanceof Waiting && ref) return null; throw e })
  if (first) return first as { value: T; credits: number; reused: boolean }
  const row = await store.live(meta.callKey)
  return collect(row!.id, ref!, waits)
}
