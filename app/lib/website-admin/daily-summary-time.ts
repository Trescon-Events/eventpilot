/* Dubai is UTC+4 and India UTC+5:30, both all year. */
const DUBAI = 4 * 3600e3, DAY = 24 * 3600e3

export function dubaiNow(now = Date.now()): { today: string; minutes: number } {
  const d = new Date(now + DUBAI)
  return { today: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() }
}
export function isDue(minutes: number, sendTime: string): boolean {
  const [hh, mm] = sendTime.split(':').map(Number)
  return minutes >= hh * 60 + mm
}
/** Yesterday in Dubai, midnight to midnight: every contact falls in exactly one day's email, whenever the email goes out. */
export function dubaiYesterday(now = Date.now()): { from: number; to: number; label: string } {
  const to = Math.floor((now + DUBAI) / DAY) * DAY - DUBAI
  return { from: to - DAY, to, label: new Date(to - DAY + DUBAI).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) }
}
/** "06:30" Dubai -> "08:00" India. */
export function indiaTime(dubai: string): string {
  const [hh, mm] = dubai.split(':').map(Number)
  const t = (hh * 60 + mm + 90) % 1440
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}
