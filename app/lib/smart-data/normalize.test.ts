import test from 'node:test'
import assert from 'node:assert/strict'
import { clearlyDifferent, companyTokens, sameCompany, surelySame } from './normalize'

test('two names that are the same company always share a token, so a long exclude list can be narrowed safely', () => {
  const names = ['State Bank of India', 'SBI', 'Emirates NBD', 'EmiratesNBD PJSC', 'Acme Holdings Ltd', 'Acme', 'Acme Dubai', 'Dubai Police', 'Abu Dhabi Police', 'PT Bank Central Asia Tbk', 'BCA', 'Trescon Global Business Solutions', 'Trescon Global', 'Al Futtaim', 'Al-Futtaim Group', 'International Business Machines', 'IBM', 'Vodafone Idea', 'Bank']
  const all = names.flatMap(name => [{ name, domain: null }, { name, domain: `${name.toLowerCase().replace(/\W/g, '')}.com` }])
  let same = 0
  for (const a of all) for (const b of all) if (sameCompany(a, b)) { same++; assert.ok(companyTokens(a).some(t => companyTokens(b).includes(t)), `${a.name} | ${b.name} | ${b.domain}`) }
  assert.ok(same > all.length)
})
test('certainly one person: the same full name or profile, and never a missing name', () => {
  const n = (firstName?: string, lastName?: string, linkedinUrl?: string) => ({ firstName, lastName, linkedinUrl })
  assert.ok(surelySame(n('José', 'Díaz'), n('jose', 'diaz'))); assert.ok(surelySame(n('A', 'B', 'https://linkedin.com/in/x-y'), n('C', 'D', 'https://www.linkedin.com/in/x-y/')))
  for (const [x, y] of [[n('Mohammed', 'Khan'), n('Mohsin', 'Khan')], [n('Asha', 'Rao'), n('Ashok', 'Rao')], [n('Priya', 'Shah'), n('Priyanka', 'Shah')], [n('Asha', 'Rao'), n()], [n(), n()], [n('', 'Rao'), n('', 'Rao')]]) assert.ok(!surelySame(x, y))
})

test('clearly different names at one website', () => {
  for (const [a, b] of [['Trescon', 'Brics Chamber of Commerce and Industry'], ['Department of Finance - Abu Dhabi', 'Department of Education'], ['Dubai Chamber', 'Sharjah Chamber'], ['Astro', 'Measat Broadcast Network Systems Sdn Bhd'], ['Hilton', 'Umana Bali, LXR Hotels & Resorts'], ['Acme Industry Group', 'Zeta Industry Group'], ['LinkedIn', 'Samsung']]) assert.ok(clearlyDifferent(a, b) && clearlyDifferent(b, a), `${a} / ${b}`)
  for (const [a, b] of [['Trescon', 'Trescon Global'], ['Trescon', 'TRESCON'], ['Aon', 'Aon Insurance'], ['UOB Private Bank', 'UOB'], ['Hilton', 'Hilton Bali Resort'], ['Dubai Chamber', 'Dubai Chamber of Commerce'], ['International Organization for Migration', 'IOM - UN Migration'], ['Scan Steels', 'Scansteel'], ['Trescon', null], ['', 'Acme']]) assert.ok(!clearlyDifferent(a, b) && !clearlyDifferent(b, a), `${a} / ${b}`)
})
