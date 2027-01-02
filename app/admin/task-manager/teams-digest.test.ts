import test from 'node:test'
import assert from 'node:assert/strict'
import { isStaffMorningWindow } from './teams-digest'

const week = ['04', '05', '06', '07', '08', '09', '10']   // Mon 4 to Sun 10 Jan 2027
const runs = (tz: string, day: string) => Array.from({ length: 24 }, (_, h) => new Date(`2027-01-${day}T${String(h).padStart(2, '0')}:00:00Z`))
  .filter(d => { const w = isStaffMorningWindow(tz, [1, 2, 3, 4, 5], d); return w.isMorning && w.isWorkingDay })

test('hourly runs reach a person once on each working day and never at the weekend', () => {
  for (const tz of ['Asia/Dubai', 'Asia/Kolkata', 'Asia/Manila', 'Europe/London']) assert.deepEqual(week.map(d => runs(tz, d).length), [1, 1, 1, 1, 1, 0, 0], tz)
})
test('Dubai gets it at 9 am; India, if its own time zone is ever used, an hour earlier', () => {
  assert.equal(runs('Asia/Dubai', '04')[0].toISOString(), '2027-01-04T05:00:00.000Z')
  assert.equal(runs('Asia/Kolkata', '04')[0].toISOString(), '2027-01-04T04:00:00.000Z')
})
