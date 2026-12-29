import test from 'node:test'
import assert from 'node:assert/strict'
import { handleItem, type Item, type QueueStore } from './worker-loop'
import { GiveUp, OutOfCredits, RateLimited } from './ledger'

function fake() {
  const log: string[] = []
  const store: QueueStore = {
    done: async () => { log.push('done') }, fail: async () => { log.push('fail') },
    retry: async (_i, _e, delay, count) => { log.push(`retry ${delay} ${count}`) },
    pauseJob: async (_j, why) => { log.push(`pause ${why}`) },
  }
  return { log, store }
}
const item = (attempts = 1): Item => ({ id: 'i', job_id: 'j', input: {}, attempts })
const boom = (e: Error) => async () => { throw e }

test('out of credits pauses the job without using up an attempt', async () => {
  const { log, store } = fake()
  assert.equal(await handleItem(item(), boom(new OutOfCredits('Lusha')), store), 'paused')
  assert.deepEqual(log, ['retry 0 false', 'pause Lusha is out of credits'])
})
test('a rate limit waits and tries again', async () => {
  const { log, store } = fake()
  await handleItem(item(9), boom(new RateLimited('Apollo')), store)
  assert.deepEqual(log, ['retry 60000 false'])
})
test('other errors retry, then give up', async () => {
  const { log, store } = fake()
  await handleItem(item(2), boom(new Error('x')), store)
  await handleItem(item(4), boom(new Error('x')), store)
  assert.deepEqual(log, ['retry 60000 true', 'fail'])
})
test('an error that would come back the same is not tried again', async () => {
  const { log, store } = fake()
  assert.equal(await handleItem(item(), boom(new GiveUp('This page could not be opened.')), store), 'failed')
  assert.deepEqual(log, ['fail'])
})
