import test from 'node:test'
import assert from 'node:assert/strict'
import { decide } from './playbooks'
import type { Classified } from './types'

const signal = (reason: string | null): Classified => ({ source: 'google_search_console', kind: 'gsc_index_other', section: 'search', title: 't', summary: 's', facts: { reason }, site_domain: 'worldaishow.com', deadline: null })
const ctx = (property: string | null) => ({ registered: new Set<string>(), enabled: () => true, property: () => property })

test('the link opens the report of the right website, as Google names it', async () => {
  const d = await decide(signal('Soft 404'), ctx('https://worldaishow.com/'))
  const want = 'https://search.google.com/search-console/index?resource_id=https%3A%2F%2Fworldaishow.com%2F'
  assert.equal(d.steps[0].link, want); assert.equal(d.links[0].url, want)
  assert.ok(d.steps[0].detail.includes('click "Soft 404"') && !d.steps[0].detail.includes('Choose'))
  assert.equal((await decide(signal('x'), ctx('sc-domain:worldaishow.com'))).steps[0].link, 'https://search.google.com/search-console/index?resource_id=sc-domain%3Aworldaishow.com')
})
test('without a saved property nothing is guessed: the person is told which website to choose', async () => {
  const d = await decide(signal(null), ctx(null))
  assert.equal(d.steps[0].link, 'https://search.google.com/search-console/index')
  assert.ok(d.steps[0].detail.includes('Choose worldaishow.com') && d.steps[0].detail.includes('the newest reason'))
})
test('the steps say what to look for', async () => {
  const d = await decide(signal('Alternate page with proper canonical tag'), ctx(null))
  assert.ok(d.steps[1].detail.includes('/agenda') && d.steps[1].detail.includes('?utm_'))
  assert.ok((await decide(signal('Something new'), ctx(null))).steps[1].detail.startsWith('Decide for each address'))
  assert.equal(d.status, 'needs_human')
})
