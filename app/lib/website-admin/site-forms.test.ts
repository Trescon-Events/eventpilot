import test from 'node:test'
import assert from 'node:assert/strict'
import { groupsFor } from './daily-summary'
import { checkForm, formIdsIn, kindOf, OPTIN_TEXT, readDef, scriptsIn, suggestForms, type Expect } from './site-forms'

const A = '41243cdb-eefa-400b-9542-a434674cfbc6', TICK = `I agree to Trescon's <a href="https://tresconglobal.com/privacy-policy/" rel="noopener">Privacy Policy</a> and <a href="https://tresconglobal.com/general-terms-conditions/">Terms</a>, and to hearing from Trescon about my enquiry or registration.`
type F = Record<string, unknown>
const good: F[] = [{ name: 'email', label: 'Email', required: true }, { name: 'agreed_to_privacy_policy_and_terms', label: TICK, required: true }, { name: 'marketing_optin', label: OPTIN_TEXT, required: false },
  ...Object.entries({ consent_source_form: 'WAIS27-Philippines-Media-Enquiry', consent_wording_version: '2026-12 v2', form_interest_area: 'AI', form_event_country: 'Philippines', form_event_brand: 'World AI Show' }).map(([name, defaultValue]) => ({ name, label: name, hidden: true, defaultValue }))]
const def = (change: Record<string, F | null> = {}, form: F = {}) => readDef({ form: { guid: A, inlineMessage: '<b>Thank you</b>', captchaEnabled: true, ...form, formFieldGroups: good.filter(f => change[f.name as string] !== null).map(f => ({ fields: [{ ...f, ...change[f.name as string] }] })) } })!
const X: Expect = { site: 'World AI Show Philippines', brand: 'World AI Show', country: 'Philippines', interestArea: 'AI', host: 'worldaishow.com', base: '/philippines/', homeDates: ['2027-04-14'], otherPlaces: ['Malaysia', 'Indonesia'] }
const keys = (d = def(), x = X, l: Parameters<typeof checkForm>[2] = null, p: string[] = []) => checkForm(d, x, l, p).map(f => f.key)

test('forms are recognised in pages and scripts; tickets and pictures are not forms', () => {
  assert.deepEqual(formIdsIn(`[\\"$\\",{\\"portalId\\":\\"2953901\\",\\"formId\\":\\"${A}\\"}]`), [A]); assert.deepEqual(formIdsIn(`{portalId:"1",formId:"${A}",region:"na1"}`), [A]); assert.deepEqual(formIdsIn(`<div data-form-id="${A}">`), [A])
  assert.deepEqual(formIdsIn(`https://share.hsforms.com/x/${A}`), [A]); assert.deepEqual(formIdsIn(`"https://konfhub.com/widget/id/${A}?t=1","event_id":"${A}","/speakers/1-${A}.png"`), [])
  assert.deepEqual(scriptsIn('src="/x/_next/a.js" import("./b-1.js") "assets/c.js" "https://other.com/d.js"', 'https://w.com/x/assets/m.js', '/x/'), ['/x/_next/a.js', '/x/assets/b-1.js', '/x/assets/c.js'])
})
test('a form set up as approved has no findings, and an unknown answer is not judged', () => { assert.deepEqual(keys(), []); assert.equal(readDef({}), null); assert.equal(readDef('<html>'), null) })
test('each difference from the approved setup is found', () => {
  const only = (c: Record<string, F | null>, k: string) => assert.deepEqual(keys(def(c)), [k], k)
  only({ form_event_country: { defaultValue: 'Indonesia' } }, 'country'); only({ form_event_country: null }, 'country'); only({ form_event_brand: null }, 'brand'); only({ form_interest_area: { defaultValue: 'Fintech' } }, 'area')
  only({ agreed_to_privacy_policy_and_terms: null }, 'privacy'); only({ agreed_to_privacy_policy_and_terms: { required: false } }, 'privacy-required'); only({ agreed_to_privacy_policy_and_terms: { label: 'I agree' } }, 'privacy-text'); only({ agreed_to_privacy_policy_and_terms: { label: TICK.replace(/<a [^>]+>/g, '') } }, 'privacy-text')
  only({ marketing_optin: { required: true } }, 'optin-required'); only({ marketing_optin: { defaultValue: 'true' } }, 'optin-ticked'); only({ marketing_optin: { label: 'News' } }, 'optin-text'); only({ consent_wording_version: null }, 'version'); only({ form_event_brand: { hidden: false } }, 'visible')
})
test('text copied from another edition, dates, redirects, notifications and the wrong page', () => {
  const m = (inlineMessage: string) => keys(def({}, { inlineMessage }))
  assert.deepEqual(m('See you on 2-3 March 2027'), ['date']); assert.deepEqual(m('See you on 13–14 April 2027'), []); assert.deepEqual(m('World AI Show - Malaysia'), ['place']); assert.deepEqual(m(''), ['thanks'])
  assert.deepEqual(keys(def({}, { inlineMessage: '2-3 March 2027' }), { ...X, homeDates: [] }), [])   // nothing to compare with
  assert.deepEqual(keys(def({}, { redirectUrl: 'https://worldaishow.com/malaysia/thanks/' })), ['redirect']); assert.deepEqual(keys(def({}, { redirectUrl: 'https://worldaishow.com/philippines/thanks' })), [])
  const l = { id: A, name: 'WAIS27-Philippines-Media-Enquiry', notified: 0, updatedAt: null }; assert.deepEqual(keys(def(), X, l), ['notify']); assert.deepEqual(keys(def(), X, { ...l, notified: null }), []); assert.deepEqual(keys(def(), X, { ...l, notified: 2, name: 'WAIS27-Philippines-Media (copy)' }), ['source-name'])
  assert.deepEqual(keys(def(), X, null, ['/general-enquiry/']), ['kind']); assert.deepEqual(keys(def(), X, null, ['/media-enquiry/', '/attend/']), [])
})
test('kinds and suggestions follow the names in use', () => {
  assert.equal(kindOf('WAIS27-Dubai-BFSI-Association-Partner-Onboarding'), 'onboarding'); assert.equal(kindOf('WAIS27 Malaysia-General Enquiry'), 'general'); assert.equal(kindOf('/sponsorship-enquiry/'), 'sponsorship')
  const all = ['WAIS27-Mumbai-Enterprise-Media-Enquiry', 'WAIS27 Malaysia-General Enquiry', 'WAIS26-Malaysia-Media Enquiry', 'WAIS27-Malaysia-Magure-X', 'WAIS27-Malaysia-Media-Enquiry'].map((name, i) => ({ id: String(i), name, notified: 1, updatedAt: null }))
  assert.deepEqual(suggestForms(all, 'WAIS', 'Malaysia', '2027', ['4']).map(f => f.id), ['1']); assert.deepEqual(suggestForms(all, 'WAIS', 'Malaysia', '', []), [])
})
test('two editions in one country are counted by their own forms', () => {
  const site = { brand: 'World AI Show', country: 'UAE', name: 'x', short: 'x', repo: null, visitorProperty: null, featuredSlots: [] }
  assert.equal(groupsFor(site)[0].filters.length, 2); assert.deepEqual(groupsFor({ ...site, sourceForms: ['WAIS27-Dubai-BFSI-Media-Enquiry'] })[0].filters[2], { propertyName: 'consent_source_form', operator: 'IN', values: ['wais27-dubai-bfsi-media-enquiry'] })
})
