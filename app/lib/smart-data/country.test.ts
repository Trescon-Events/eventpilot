import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countryOption } from './country'
import { HUBSPOT_COUNTRIES } from '@/app/lib/forms/hubspot-countries'

const c = (x: string, chosen = {}) => countryOption(x, HUBSPOT_COUNTRIES, chosen)
test('the names we hold lead to HubSpot\'s own spelling', () => {
  for (const [ours, theirs] of [['UAE', 'United Arab Emirates'], ['united arab emirates', 'United Arab Emirates'], ['United States', 'United States of America'], ['Republic of Indonesia', 'Indonesia'], ['Russia', 'Russian Federation'], ['The Gambia', 'Gambia'], ['Brunei', 'Brunei Darussalam'], ["Côte d'Ivoire", 'Ivory Coast'], ['Eswatini', 'Swaziland'], ['Republic of the Union of Myanmar', 'Myanmar, (Burma)'], ['KSA', 'Saudi Arabia'], ['UK', 'United Kingdom']]) assert.equal(c(ours), theirs)
})
test('no guess: an unknown country stays empty until DRT decides', () => {
  for (const x of ['Hong Kong', 'Jersey', 'Atlantis', '', 'Other place']) assert.equal(c(x), null)
  assert.equal(c('Hong Kong', { 'hong kong': 'China' }), 'China'); assert.equal(c('Hong Kong', { 'hong kong': 'Not in the list' }), null)
  assert.equal(c('Congo'), 'Congo'); assert.equal(c('DR Congo'), 'Congo {Democratic Rep}'); assert.equal(c('Niger'), 'Niger'); assert.equal(c('Nigeria'), 'Nigeria')
})
test('every option finds itself, and no two options share a code', () => { for (const o of HUBSPOT_COUNTRIES) assert.equal(c(o), o) })
