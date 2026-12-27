import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyByRules } from './classify'

const sc = 'Google Search Console Team <sc-noreply@google.com>'
const gcp = 'Google Cloud Platform <CloudPlatform-noreply@google.com>'

test('milestone mail is level-0 good news', () => {
  const c = classifyByRules({ subject: 'Congrats on reaching 600 clicks in 28 days!', from: sc, text: 'Google Search Impact 600 tresconglobal.com Congratulations! Your site reached 600 clicks from Google Search in the past 28 days Dec 20, 2026' })
  assert.equal(c?.kind, 'gsc_milestone'); assert.equal(c?.site_domain, 'tresconglobal.com'); assert.equal(c?.facts.clicks, 600)
})

test('events critical: missing startDate', () => {
  const c = classifyByRules({ subject: 'New Events structured data issues detected for https://dubaifintechsummit.com/', from: sc, text: 'Events structured data issues detected in https://dubaifintechsummit.com/ To the owner of https://dubaifintechsummit.com/: Search Console has identified that your site is affected by 4 Events structured data issue(s). Top critical issues* Missing field "startDate" *Critical issues prevent your page' })
  assert.equal(c?.kind, 'gsc_events_critical'); assert.equal(c?.site_domain, 'dubaifintechsummit.com'); assert.equal(c?.facts.missing_fields, 'startDate'); assert.equal(c?.facts.issue_count, 4)
})

test('events non-critical: missing offers', () => {
  const c = classifyByRules({ subject: 'New Events structured data issues detected for https://worldaishow.com/', from: sc, text: 'affected by 1 Events structured data issue(s). Top non-critical issues‡ Missing field "offers" ‡Non-critical issues are suggestions' })
  assert.equal(c?.kind, 'gsc_events_noncritical'); assert.equal(c?.site_domain, 'worldaishow.com')
})

test('indexing: duplicate without canonical', () => {
  const c = classifyByRules({ subject: 'New reasons prevent pages from being indexed on site aiinfranext.com', from: sc, text: 'New reason preventing your pages from being indexed Search Console has identified that some pages on your site are not being indexed due to the following new reason: Duplicate without user-selected canonical If this reason is not intentional, we recommend that you fix it Message type: [WNC-20237596]' })
  assert.equal(c?.kind, 'gsc_index_duplicate_canonical'); assert.equal(c?.site_domain, 'aiinfranext.com'); assert.equal(c?.facts.message_code, 'WNC-20237596')
})

test('indexing: noindex', () => {
  const c = classifyByRules({ subject: 'New reasons prevent pages from being indexed on site https://worldaishow.com/', from: sc, text: 'due to the following new reason: Excluded by ‘noindex’ tag If this reason is not intentional, we recommend' })
  assert.equal(c?.kind, 'gsc_index_noindex'); assert.equal(c?.site_domain, 'worldaishow.com')
})

test('google cloud workspace policy carries the Feb 1 2027 deadline', () => {
  const c = classifyByRules({ subject: '[Pricing Update] Changes to Google Workspace API usage limits starting Feb 2027 and new AI policies', from: gcp, text: 'Technical enforcement begins on February 1, 2027.' })
  assert.equal(c?.kind, 'gcp_workspace_policy'); assert.equal(c?.deadline, '2027-02-01'); assert.equal(c?.section, 'cloud')
})

test('unknown sender falls through to the AI step', () => {
  assert.equal(classifyByRules({ subject: 'Hello', from: 'a@example.com', text: 'hi' }), null)
})
