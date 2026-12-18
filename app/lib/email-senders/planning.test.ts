import test from 'node:test'
import assert from 'node:assert/strict'
import { capacityByWeek, setupChecklist } from './planning'
import type { Mailbox, Domain } from './types'

const box = (aud: Mailbox['audience'], start: string | null, limit: number | null = 100): Mailbox => ({ id: Math.random().toString(), domain_id: 'd', address: 'a@b.c', display_name: null, person: null, audience: aud, licence_state: 'licensed', warmup_tool: 'Mailivery', warmup_started_at: start, warmup_days: 28, daily_limit: limit, lifecycle: 'warming', notes: null })
test('capacity is zero until warmup completes, then safe volume per mailbox', () => {
  const rows = capacityByWeek([box('commercial', '2026-12-17'), box('commercial', '2026-12-17'), box('delegates', '2026-12-17')], 30, 6, new Date('2026-12-18T00:00:00Z'))
  assert.equal(rows[0].commercial, 0); assert.equal(rows[3].commercial, 0)
  assert.equal(rows[4].commercial, 60); assert.equal(rows[4].delegates, 30)
})
test('safe volume is capped by the mailbox daily limit; unstarted warmup never counts', () => {
  const rows = capacityByWeek([box('commercial', '2026-12-17', 20), box('commercial', null)], 30, 6, new Date('2026-12-18T00:00:00Z'))
  assert.equal(rows[5].commercial, 20)
})
test('checklist shows unknown (null) checks as not yet run', () => {
  const d = { id: 'd', domain: 'a.com', kind: 'outreach', tenant_id: 't', registrar: 'GoDaddy', dns_host: null, expiry_date: null } as unknown as Domain
  const c = setupChecklist(d, [box('commercial', '2026-12-17')])
  assert.equal(c.find(x => x.label.startsWith('SPF'))!.done, null)
  assert.equal(c.find(x => x.label.startsWith('Expiry'))!.done, false)
  assert.equal(c.find(x => x.label.startsWith('Warmup started'))!.done, true)
})
