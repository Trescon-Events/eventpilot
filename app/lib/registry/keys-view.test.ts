import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CREDENTIALS } from './credentials'
import { guideFor } from './renewal-guides'
import { attention, byGroup, canRenew, filterKeys, leftText, stateOf, upcoming, type Expiry } from './keys-view'

const now = new Date('2027-01-02T10:00:00Z'), e = (expiresOn: string | null, source = 'manual'): Expiry => ({ expiresOn, source, checkedAt: null })
const [A, B, C, D] = CREDENTIALS, list = [A, B, C, D], all = { q: '', group: 'all', module: 'all', only: 'all' } as const
const dates = { [A.id]: e('2027-01-01'), [B.id]: e('2027-01-12'), [C.id]: e(null, 'never') }

test('the state of a key: a date that was set to "never" is not "no date"', () => {
  assert.deepEqual([e('2027-01-01'), e('2027-01-04'), e('2027-01-12'), e('2027-06-01'), e(null, 'never'), e(null), undefined].map(x => stateOf(x, now)), ['expired', 'urgent', 'soon', 'ok', 'never', 'none', 'none'])
  assert.deepEqual(['2027-01-01', '2027-01-02', '2027-01-03', '2026-12-30'].map(d => leftText(d, now)), ['expired 1 day ago', 'expires today', '1 day left', 'expired 3 days ago'])
})
test('search and filters', () => {
  const ids = (f: object) => filterKeys(list, { ...all, ...f }, dates, { [B.id]: ['CRM'] }, now).map(c => c.id)
  assert.equal(ids({}).length, 4); assert.deepEqual(ids({ only: 'due' }), [A.id, B.id]); assert.deepEqual(ids({ only: 'none' }), [D.id]); assert.deepEqual(ids({ module: 'CRM' }), [B.id]); assert.deepEqual(ids({ q: `  ${A.platform.toUpperCase()} ` }).includes(A.id), true); assert.deepEqual(ids({ q: 'no such key' }), [])
})
test('every key is in exactly one group, and the next expiry comes first', () => {
  assert.equal(byGroup(CREDENTIALS).reduce((n, g) => n + g.keys.length, 0), CREDENTIALS.length); assert.equal(new Set(byGroup(CREDENTIALS).map(g => g.group)).size, byGroup(CREDENTIALS).length)
  assert.deepEqual(upcoming(list, dates).map(c => c.id), [A.id, B.id])
})
test('what needs a person: worst first; when the dates could not be read nothing is claimed about them', () => {
  const sub = { status: 'check' } as never, items = attention(list, dates, {}, [sub], [], now)
  assert.deepEqual(items.map(i => [i.key, i.tone]), [[A.id, 'red'], [B.id, 'amber'], ['subs', 'amber'], ['none', 'teal']]); assert.deepEqual(attention(list, null, {}, [], [], now), [])
})
test('the website code key: the line makes one long value', () => { const g = guideFor(CREDENTIALS.find(c => c.id === 'website-code')!); assert.equal(g.create.copy[0].value, "openssl rand -hex 32 | tr -d '\\n' | pbcopy"); assert.equal(g.paste.kind, 'managed') })
test('only the four that must not simply be changed have no Renew button, and each of them exists', () => { assert.deepEqual(CREDENTIALS.filter(c => !canRenew(c)).map(c => c.id).sort(), ['email-vault', 'konfhub', 'oauth-encryption', 'railway']) })
test('the key of the GitHub App goes into the Worker, and the old one is deleted only after the check', () => { const g = guideFor(CREDENTIALS.find(c => c.id === 'github-app-website-code')!); assert.ok(g.paste.kind === 'link' && g.paste.url.includes('website-code-access') && /GITHUB_PRIVATE_KEY/.test(g.paste.how)); assert.match(g.finish![0], /Code access/); assert.match(g.finish![1], /Only then delete/) })
test('the password of the timed jobs is kept in three places, and all three are named', () => { const c = CREDENTIALS.find(x => x.id === 'cron-secret')!; assert.match(c.alsoSet!, /GitHub Actions/); assert.match(c.alsoSet!, /eventpilot-timer/) })
test('keys that are never renewed do not count as "no date yet"', () => { assert.ok(!filterKeys(CREDENTIALS, { ...all, only: 'none' }, {}, {}, now).some(c => !canRenew(c))) })
