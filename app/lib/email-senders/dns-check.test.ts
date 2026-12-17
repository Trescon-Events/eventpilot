import test from 'node:test'
import assert from 'node:assert/strict'
import { scoreDns } from './dns-check'

const m365 = { microsoft: true, expectsMail: true }
test('fully set up Microsoft 365 domain scores 39 of 40 (quarantine)', () => {
  const r = scoreDns({ mx: ['x.mail.protection.outlook.com'], spf: ['v=spf1 include:spf.protection.outlook.com -all'], dmarc: ['v=DMARC1; p=quarantine;'], dkim: { selector1: ['CNAME a'], selector2: ['CNAME b'] } }, m365)
  assert.equal(r.score, 39)
})
test('reject policy gives full marks', () => {
  const r = scoreDns({ mx: ['x.mail.protection.outlook.com'], spf: ['v=spf1 include:spf.protection.outlook.com -all'], dmarc: ['v=DMARC1; p=reject'], dkim: { selector1: ['CNAME a'], selector2: ['CNAME b'] } }, m365)
  assert.equal(r.score, 40)
})
test('nothing configured scores 0 and explains each gap', () => {
  const r = scoreDns({ mx: [], spf: [], dmarc: [], dkim: {} }, m365)
  assert.equal(r.score, 0)
  assert.ok([r.spf, r.dkim, r.dmarc, r.mx].every(x => x.findings.some(f => f.level === 'bad')))
})
test('two SPF records and a missing Microsoft include are flagged', () => {
  const r = scoreDns({ mx: ['x.mail.protection.outlook.com'], spf: ['v=spf1 -all', 'v=spf1 ip4:1.2.3.4 -all'], dmarc: ['v=DMARC1; p=none'], dkim: {} }, m365)
  assert.ok(r.spf.findings.some(f => /More than one/.test(f.text)))
  assert.ok(r.spf.findings.some(f => /Microsoft/.test(f.text)))
  assert.equal(r.dmarc.policy, 'none')
})
