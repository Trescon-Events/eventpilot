import test from 'node:test'
import assert from 'node:assert/strict'
import { fromText, guessColumns, toRows } from './read-list'
import { summary } from './summary'

const read = (rows: unknown[][], kind: 'people' | 'companies' = 'people') => { const g = guessColumns(rows, kind); return toRows(rows, g.header, g.columns) }

test('columns are recognised by their heading, and the company\'s own link is not the person\'s', () => {
  assert.deepEqual(read([['First Name', 'Last_Name', 'Designation', 'Organisation', 'Company LinkedIn URL', 'Person Linkedin Url', 'E-mail'], ['Test', 'Person', 'CTO', 'Example Bank', 'https://linkedin.com/company/x', 'https://www.linkedin.com/in/test-person', 't@example.com']]),
    [{ firstName: 'Test', lastName: 'Person', jobTitle: 'CTO', company: 'Example Bank', linkedinUrl: 'https://www.linkedin.com/in/test-person', email: 't@example.com' }])
})
test('a bare list of links or emails needs no heading', () => {
  assert.deepEqual(read(fromText('https://www.linkedin.com/in/a-one\n\nhttps://www.linkedin.com/in/b-two\n')), [{ linkedinUrl: 'https://www.linkedin.com/in/a-one' }, { linkedinUrl: 'https://www.linkedin.com/in/b-two' }])
  assert.deepEqual(read([['x@example.com'], ['y@example.com']]), [{ email: 'x@example.com' }, { email: 'y@example.com' }])
})
test('a full name is split, and empty rows are left out', () => {
  assert.deepEqual(read([['Name', 'Company'], ['Maria Dela Cruz', 'Example'], ['', '']]), [{ firstName: 'Maria', lastName: 'Dela Cruz', company: 'Example' }])
})
test('companies with and without a heading', () => {
  assert.deepEqual(read([['Company Name', 'Website'], ['Example Bank', 'example.com']], 'companies'), [{ name: 'Example Bank', domain: 'example.com' }])
  assert.deepEqual(read(fromText('Example Bank\nOther Group'), 'companies'), [{ name: 'Example Bank' }, { name: 'Other Group' }])
})
test('the summary says exactly what was chosen', () => {
  const s = summary({ event: 'TEST Forum', purpose: 'delegate', brief: { l1: ['Banking'], l2: ['Retail Banks'], titles: ['CIO', 'CTO'], seniorities: [], countries: ['India'], sizes: [], description: '', directory: '' }, wanted: 200, neededBy: '2027-02-03', wantsPhone: false, people: 0, companies: { at: 12, exclude: 1, similar: 0 } })
  assert.deepEqual(s, ['Delegates for TEST Forum.', 'Find about 200 CIO or CTO, in Retail Banks, based in India.', 'Look at the 12 companies given.', 'Leave out 1 company.', 'Email addresses only, no phone numbers.', 'Needed by 03/02/2027.'])
})
