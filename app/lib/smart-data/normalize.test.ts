import test from 'node:test'
import assert from 'node:assert/strict'
import { companyTokens, sameCompany } from './normalize'

test('two names that are the same company always share a token, so a long exclude list can be narrowed safely', () => {
  const names = ['State Bank of India', 'SBI', 'Emirates NBD', 'EmiratesNBD PJSC', 'Acme Holdings Ltd', 'Acme', 'Acme Dubai', 'Dubai Police', 'Abu Dhabi Police', 'PT Bank Central Asia Tbk', 'BCA', 'Trescon Global Business Solutions', 'Trescon Global', 'Al Futtaim', 'Al-Futtaim Group', 'International Business Machines', 'IBM', 'Vodafone Idea', 'Bank']
  const all = names.flatMap(name => [{ name, domain: null }, { name, domain: `${name.toLowerCase().replace(/\W/g, '')}.com` }])
  let same = 0
  for (const a of all) for (const b of all) if (sameCompany(a, b)) { same++; assert.ok(companyTokens(a).some(t => companyTokens(b).includes(t)), `${a.name} | ${b.name} | ${b.domain}`) }
  assert.ok(same > all.length)
})
