import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyChanges, Refused, unsafe, WriteFailed, writeList, type Change, type Option } from './value-list'

const opt = (value: string, over: Partial<Option> = {}): Option => ({ value, label: value, displayOrder: 0, hidden: false, description: '', ...over })
/** A HubSpot that replaces the whole list, as the real one does. `on` runs before the nth read or send. */
function hub(start: Option[], on: { read?: (n: number, h: { list: Option[] }) => void; send?: (n: number, given: Option[], h: { list: Option[] }) => { status: number; message?: string } | void } = {}) {
  const h = { list: start.map(o => ({ ...o })) }, log = { sends: 0, reads: 0, backups: [] as Option[][], learned: [] as string[], alerts: [] as string[] }
  return { h, log, deps: {
    read: async () => { log.reads++; on.read?.(log.reads, h); return h.list.map(o => ({ ...o })) },
    send: async (o: Option[]) => { log.sends++; const r = on.send?.(log.sends, o, h); if (r) return r; h.list = o.map(x => ({ ...x })); return { status: 200 } },
    backup: async (o: Option[]) => { log.backups.push(o) }, learn: async (o: Option[]) => { log.learned = o.map(x => x.value) }, alert: async (t: string) => { log.alerts.push(t) },
  } }
}
const START = [opt('A', { displayOrder: 5, description: 'keep me' }), opt('b ', { label: ' B' }), opt('C', { hidden: true })], add = (v: string): Change => ({ kind: 'add', value: v, label: v }), vals = (o: Option[]) => o.map(x => x.value).sort()

test('adding, renaming and retiring touch only that value, and a copy is saved first', async () => {
  const x = hub(START); await writeList(x.deps, [add('New'), { kind: 'label', value: 'A', label: 'A2' }, { kind: 'hidden', value: 'b ', hidden: true }])
  assert.deepEqual(vals(x.h.list), ['A', 'C', 'New', 'b ']); assert.deepEqual(x.log.backups[0], START)
  assert.deepEqual(x.h.list.find(o => o.value === 'A'), { value: 'A', label: 'A2', displayOrder: 5, hidden: false, description: 'keep me' })
  assert.deepEqual(x.h.list.find(o => o.value === 'b '), { value: 'b ', label: ' B', displayOrder: 0, hidden: true, description: '' }); assert.equal(x.log.sends, 1); assert.equal(x.log.alerts.length, 0)
})
test('a short list, a lost, changed or doubled value is refused and nothing is sent', async () => {
  const c = [add('New')], next = applyChanges(START, c)
  assert.equal(unsafe(START, next, c), null)
  assert.match(unsafe(START, next.slice(1), c)!, /lost/); assert.match(unsafe(START, next.slice(2), c)!, /shorter/)
  assert.match(unsafe(START, next.map(o => o.value === 'A' ? { ...o, value: 'a' } : o), c)!, /lost/)
  assert.match(unsafe(START, next.map(o => o.value === 'C' ? { ...o, hidden: false } : o), c)!, /nobody asked/); assert.match(unsafe(START, [...next, opt('Z')], c)!, /nobody asked/)
  assert.match(unsafe(START, [...next, opt('A')], c)!, /twice/); assert.match(unsafe([], [opt('New')], c)!, /empty/)
  const x = hub([]); await assert.rejects(writeList(x.deps, c), Refused); assert.equal(x.log.sends, 0)
})
test('a value added in HubSpot between the first and the last read is kept', async () => {
  const x = hub(START, { read: (n, h) => { if (n === 2) h.list.push(opt('Theirs')) } })
  await writeList(x.deps, [add('New')])
  assert.deepEqual(vals(x.h.list), ['A', 'C', 'New', 'Theirs', 'b ']); assert.equal(x.log.sends, 1); assert.ok(x.log.learned.includes('Theirs')); assert.equal(x.log.backups.length, 2)
})
test('a list that never stands still is left alone', async () => {
  const x = hub(START, { read: (n, h) => { h.list.push(opt(`T${n}`)) } })
  await assert.rejects(writeList(x.deps, [add('New')]), Refused); assert.equal(x.log.sends, 0)
})
test('values lost in a write are put back on top of the live list, newer ones stay, and the admins are told', async () => {
  const x = hub(START, { send: (n, given, h) => { if (n === 1) { h.list = [...given.filter(o => o.value !== 'A' && o.value !== 'C'), opt('Newer')]; return { status: 200 } } } })
  await writeList(x.deps, [add('New')])
  assert.deepEqual(vals(x.h.list), ['A', 'C', 'New', 'Newer', 'b ']); assert.deepEqual(x.h.list.find(o => o.value === 'A'), START[0]); assert.match(x.log.alerts[0], /put back/)
})
test('when lost values cannot be put back, the alarm says so', async () => {
  const x = hub(START, { send: (_, given, h) => { h.list = given.filter(o => o.value !== 'A'); return { status: 200 } } })
  await writeList(x.deps, [add('New')]); assert.match(x.log.alerts[0], /could NOT be put back: “A”/)
})
test('a refused write changes nothing; no answer that worked anyway counts as done', async () => {
  const no = hub(START, { send: () => ({ status: 403 }) }); await assert.rejects(writeList(no.deps, [add('New')]), (e: Error) => e instanceof WriteFailed && /may not edit/.test(e.message)); assert.deepEqual(no.h.list, START); assert.equal(no.log.alerts.length, 0)
  const slow = hub(START, { send: (_, given, h) => { h.list = given; throw new Error('timeout') } }); await writeList(slow.deps, [add('New')]); assert.ok(vals(slow.h.list).includes('New'))
})
test('already there: nothing is sent. The same word under another value: refused', async () => {
  const x = hub(START); await writeList(x.deps, [add('A')]); assert.equal(x.log.sends, 0)
  await assert.rejects(writeList(x.deps, [add('a')]), Refused); await assert.rejects(writeList(x.deps, [{ kind: 'label', value: 'gone', label: 'x' }]), Refused); assert.equal(x.log.sends, 0)
})
