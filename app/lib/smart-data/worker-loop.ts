// What the data worker does with one item. Storage is passed in, so stopping, retrying and pausing can be tested.
import { GiveUp, OutOfCredits, RateLimited, InProgress, SpendLimit, Waiting } from './ledger'

export const MAX_ATTEMPTS = 4
export interface Item { id: string; job_id: string; input: Record<string, unknown>; attempts: number }
export interface QueueStore {
  done(item: Item, result: unknown): Promise<void>
  fail(item: Item, error: string): Promise<void>
  retry(item: Item, error: string, delayMs: number, countAttempt: boolean): Promise<void>
  /** `ranOut`: the tool that has no credits left, when that is the reason. */
  pauseJob(jobId: string, why: string, ranOut?: string): Promise<void>
}

export async function handleItem(item: Item, run: (item: Item) => Promise<unknown>, store: QueueStore): Promise<'done' | 'retry' | 'failed' | 'paused'> {
  try {
    await store.done(item, await run(item))
    return 'done'
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (e instanceof OutOfCredits || e instanceof SpendLimit) {
      await store.retry(item, msg, 0, false)
      await store.pauseJob(item.job_id, msg, e instanceof OutOfCredits ? e.provider : undefined)
      return 'paused'
    }
    if (e instanceof RateLimited || e instanceof InProgress || e instanceof Waiting) { await store.retry(item, msg, 60_000, false); return 'retry' }
    if (item.attempts >= MAX_ATTEMPTS || e instanceof GiveUp) { await store.fail(item, msg); return 'failed' }
    await store.retry(item, msg, item.attempts * 30_000, true)
    return 'retry'
  }
}
