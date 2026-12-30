import { test } from 'node:test'
import assert from 'node:assert/strict'
import { badName, changesOf, reconcile, waitingChanges, type Patch, type Side, type ValueRow } from './value-sync'
import { applyChanges, type Option } from './value-list'

const opt = (value: string, over: Partial<Option> = {}): Option => ({ value, label: value, hidden: false, displayOrder: 0, ...over }), EMPTY = { parent_id: null, active: true, variant: null, sort: 0, contact_value: null, contact_label: null, contact_hidden: null, contact_state: 'absent', company_value: null, company_label: null, company_hidden: null, company_state: 'absent', flag: null, flag_side: null, flagged_at: null, error: null }
let n = 0
const run = (rows: ValueRow[], live: Option[], s: Side = 'contact', first = false) => { const r = reconcile(rows, live, s, first, 'now'); const map = new Map(rows.map(x => [x.id, x])); for (const u of r.update) map.set(u.id, { ...map.get(u.id)!, ...u.patch }); return { ...r, rows: [...map.values(), ...r.insert.map((i: Patch) => ({ ...EMPTY, id: `v${++n}`, field: 'f', ...i }) as ValueRow)] } }
const by = (rows: ValueRow[], label: string) => rows.find(r => r.label.trim() === label)!

test('the first import takes the list exactly as it is, hidden ones as retired, and flags nothing', () => {
  const r = run([], [opt('KL', { label: ' WAIS KL - Free' }), opt('Old', { hidden: true })], 'contact', true)
  assert.equal(r.rows.length, 2); assert.equal(r.flagged.length, 0); assert.equal(by(r.rows, 'WAIS KL - Free').contact_value, 'KL'); assert.equal(by(r.rows, 'WAIS KL - Free').variant, 'free'); assert.equal(by(r.rows, 'Old').active, false)
  assert.deepEqual(waitingChanges(r.rows, 'contact'), []); assert.equal(run(r.rows, [opt('KL', { label: ' WAIS KL - Free' }), opt('Old', { hidden: true })]).update.length, 0, 'a second look changes nothing')
})
test('contacts and companies share one value, also when an invisible space or a capital differs', () => {
  const a = run([], [opt('Wealth & Asset\u00a0Management'), opt('Beauty and care')], 'contact', true).rows, b = run(a, [opt('Wealth & Asset Management'), opt('beauty and care'), opt('Only companies')], 'company', true)
  assert.equal(b.rows.length, 3); const w = b.rows[0]; assert.equal(w.contact_value, 'Wealth & Asset\u00a0Management'); assert.equal(w.company_value, 'Wealth & Asset Management'); assert.equal(w.company_state, 'in_sync'); assert.equal(w.flag, null)
  assert.equal(b.rows[1].flag, 'label', 'a real difference is shown'); assert.equal(by(b.rows, 'Only companies').contact_state, 'absent')
})
test('added, renamed, hidden and deleted in HubSpot: kept, and flagged once', () => {
  const start = run([], ['A', 'B', 'C', 'D'].map(v => opt(v)), 'contact', true).rows, live = [opt('A'), opt('B', { label: 'B2' }), opt('C', { hidden: true }), opt('E')], r = run(start, live)
  assert.deepEqual(r.flagged.map(f => [f.label, f.flag]), [['B', 'label'], ['C', 'hidden'], ['E', 'new'], ['D', 'missing']]); assert.equal(by(r.rows, 'B').label, 'B'); assert.equal(by(r.rows, 'C').active, true); assert.equal(r.rows.length, 5)
  assert.equal(run(r.rows, live).flagged.length, 0, 'told once'); const back = run(r.rows, [opt('A'), opt('B'), opt('C'), opt('D'), opt('E')])
  assert.deepEqual(back.rows.filter(x => x.flag).map(x => [x.label, x.flag]), [['D', 'missing'], ['E', 'new']].slice(1), 'put right in HubSpot: the flag goes')
})
test('our own waiting change is not mistaken for theirs, and is settled once HubSpot has it', () => {
  const start = run([], [opt('A')], 'contact', true).rows, mine = [{ ...start[0], label: 'A new', contact_state: 'waiting' as const }, { ...EMPTY, id: 'x', field: 'f', label: 'Fresh', contact_value: 'Fresh', contact_state: 'waiting' } as ValueRow]
  assert.deepEqual(waitingChanges(mine, 'contact'), [{ kind: 'label', value: 'A', label: 'A new' }, { kind: 'add', value: 'Fresh', label: 'Fresh' }])
  const still = run(mine, [opt('A')]); assert.equal(still.flagged.length, 0); assert.equal(still.rows[0].contact_state, 'waiting')
  const done = run(mine, applyChanges([opt('A')], waitingChanges(mine, 'contact'))); assert.ok(done.rows.every(r => r.contact_state === 'in_sync' && !r.flag)); assert.equal(done.rows.length, 2)
})
test('retiring hides, bringing back shows, and a value never sent and retired is never sent', () => {
  const r = run([], [opt('A')], 'contact', true).rows[0]
  assert.deepEqual(changesOf({ ...r, active: false }, 'contact'), [{ kind: 'hidden', value: 'A', hidden: true }]); assert.deepEqual(changesOf({ ...r, contact_hidden: true }, 'contact'), [{ kind: 'hidden', value: 'A', hidden: false }])
  assert.deepEqual(changesOf({ ...EMPTY, id: 'x', field: 'f', label: 'F', active: false, contact_value: 'F', contact_state: 'waiting' } as ValueRow, 'contact'), [])
})
test('new names: no year, no semicolon, no twin', () => {
  const rows = run([], [opt('kl', { label: 'WAIS KL' }), opt('Gone', { hidden: true })], 'contact', true).rows
  for (const x of ['World AI Show Peru 2027', 'Peru Jul 26', "Peru '27"]) assert.match(badName(x, rows, 'target')!, /year/)
  assert.equal(badName('World AI Show Peru - Free', rows, 'target'), null); assert.equal(badName('Top 250 Peru', rows, 'target'), null); assert.match(badName('a;b', rows, 'l2')!, /semicolon/); assert.match(badName(' wais  kl', rows, 'target')!, /already/); assert.match(badName('gone', rows, 'target')!, /retired/); assert.equal(badName('Industry 2030', rows, 'l2'), null)
})
