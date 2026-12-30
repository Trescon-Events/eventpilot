// Every paid tool EventPilot uses, and how its balance is read (PRD phase 2A, 4.1). All reads are free calls, checked on 30 December 2026.
// Server only: the keys are read here and never leave. A failure is told in our own words, because a provider's reply or address can contain the key.
export interface Reading { amount: number; total?: number | null; cycleStart?: string | null; cycleEnd?: string | null }
export interface Tool {
  id: string; name: string; does: string; usedBy: string[]; billingUrl: string
  unit: 'credits' | 'USD' | 'images' | 'checks' | 'searches'
  /** 'spent': the tool has no balance, so the figure is what was spent this month. */
  measure: 'left' | 'spent'
  /** Environment variable the reading needs. Empty = entered by hand. */
  key?: string
  read?: (key: string, http: typeof fetch) => Promise<Reading>
  /** Why it is entered by hand. */
  byHand?: string
}
/** A reading failed. The message is safe to show. */
export class CannotRead extends Error {}

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
async function get(http: typeof fetch, url: string, headers: Record<string, string> = {}): Promise<Json> {
  let r: Response
  try { r = await http(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(15_000) }) } catch { throw new CannotRead('The tool did not answer') }
  if (r.status === 401 || r.status === 403) throw new CannotRead('The tool refused our key')
  if (!r.ok) throw new CannotRead(`The tool answered with an error (${r.status})`)
  try { return await r.json() } catch { throw new CannotRead('The answer could not be understood') }
}
/** Only a real, non-negative number counts. Anything else is "could not be read", never zero. */
const num = (v: unknown): number => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw new CannotRead('The answer held no balance')
  return n
}
const maybe = (v: unknown) => (typeof v === 'number' && v > 0 ? v : null)

export const TOOLS: Tool[] = [
  { id: 'zerobounce', name: 'ZeroBounce', does: 'Checks that an email address works. It checks every address alone until MillionVerifier is set up.', usedBy: ['Smart Data'], unit: 'checks', measure: 'left', billingUrl: 'https://www.zerobounce.net/members/pricing', key: 'ZEROBOUNCE_API_KEY',
    // An invalid key is answered with -1, which num() refuses.
    read: async (k, http) => ({ amount: num((await get(http, `https://api.zerobounce.net/v2/getcredits?api_key=${encodeURIComponent(k)}`)).Credits) }) },
  { id: 'millionverifier', name: 'MillionVerifier', does: 'First check of an email address, before ZeroBounce.', usedBy: ['Smart Data'], unit: 'checks', measure: 'left', billingUrl: 'https://app.millionverifier.com/', key: 'MILLION_VERIFIER_API_KEY',
    read: async (k, http) => { const b = await get(http, `https://api.millionverifier.com/api/v3/credits?api=${encodeURIComponent(k)}`); if (b.error) throw new CannotRead('The tool refused our key'); return { amount: num(b.credits) } } },
  { id: 'apollo', name: 'Apollo', does: 'Finds people and companies: name, job, company, email and phone.', usedBy: ['Smart Data'], unit: 'credits', measure: 'left', billingUrl: 'https://app.apollo.io/#/settings/credits/current', key: 'APOLLO_API_KEY',
    read: async (k, http) => { const b = await get(http, 'https://api.apollo.io/api/v1/users/api_profile?include_credit_usage=true', { 'x-api-key': k }); return { amount: num(b.num_credits_remaining), total: maybe(b.effective_num_lead_credits) } } },
  { id: 'lusha', name: 'Lusha', does: 'Finds phone numbers, and emails that Apollo does not have.', usedBy: ['Smart Data'], unit: 'credits', measure: 'left', billingUrl: 'https://dashboard.lusha.com/', key: 'LUSHA_API_KEY',
    read: async (k, http) => { const c = (await get(http, 'https://api.lusha.com/account/usage', { api_key: k })).usage?.credits; return { amount: num(c?.remaining), total: maybe(c?.total) } } },
  { id: 'firecrawl', name: 'Firecrawl', does: 'Reads web pages: exhibitor lists, company websites, speaker pages, news.', usedBy: ['Smart Data', 'Speaker Proposals', 'Market Intelligence', 'Knowledge Base'], unit: 'credits', measure: 'left', billingUrl: 'https://www.firecrawl.dev/app/billing', key: 'FIRECRAWL_API_KEY',
    read: async (k, http) => { const d = (await get(http, 'https://api.firecrawl.dev/v2/team/credit-usage', { Authorization: `Bearer ${k}` })).data; return { amount: num(d?.remainingCredits), total: maybe(d?.planCredits), cycleStart: d?.billingPeriodStart ?? null, cycleEnd: d?.billingPeriodEnd ?? null } } },
  { id: 'serper', name: 'Serper', does: 'Google search results.', usedBy: ['Smart Data', 'Speaker Proposals', 'Knowledge Base'], unit: 'searches', measure: 'left', billingUrl: 'https://serper.dev/billing', key: 'SERPER_API_KEY',
    read: async (k, http) => ({ amount: num((await get(http, 'https://google.serper.dev/account', { 'X-API-KEY': k })).balance) }) },
  { id: 'photoroom', name: 'PhotoRoom', does: 'Removes the background from speaker photos.', usedBy: ['Speakers'], unit: 'images', measure: 'left', billingUrl: 'https://app.photoroom.com/api-dashboard', key: 'PHOTOROOM_API_KEY',
    read: async (k, http) => { const i = (await get(http, 'https://image-api.photoroom.com/v2/account', { 'x-api-key': k })).images; return { amount: num(i?.available), total: maybe(i?.subscription) } } },
  { id: 'cloudconvert', name: 'CloudConvert', does: 'Converts EPS logos to images and Word bios to PDF.', usedBy: ['Speakers'], unit: 'credits', measure: 'left', billingUrl: 'https://cloudconvert.com/dashboard/billing', key: 'CLOUDCONVERT_API_KEY',
    read: async (k, http) => ({ amount: num((await get(http, 'https://api.cloudconvert.com/v2/users/me', { Authorization: `Bearer ${k}` })).data?.credits) }) },
  // fal's documented billing call needs an admin key, which ours is not. This older call is not documented, so it may stop one day; the page would then say "could not be read".
  { id: 'fal', name: 'fal.ai', does: 'Enlarges and repairs photos.', usedBy: ['Speakers'], unit: 'USD', measure: 'left', billingUrl: 'https://fal.ai/dashboard/billing', key: 'FAL_API_KEY',
    read: async (k, http) => ({ amount: num(await get(http, 'https://rest.alpha.fal.ai/billing/user_balance', { Authorization: `Key ${k}` })) }) },
  { id: 'audo', name: 'Audo AI', does: 'Studio-quality sound for session videos.', usedBy: ['Session Videos'], unit: 'credits', measure: 'left', billingUrl: 'https://audo.ai/', byHand: 'Audo has no call that tells the balance' },
  { id: 'openai', name: 'OpenAI', does: 'Completes speaker photos, double-checks proposed speakers, and turns short clips into text.', usedBy: ['Speakers', 'Speaker Proposals', 'Session Videos'], unit: 'USD', measure: 'left', billingUrl: 'https://platform.openai.com/settings/organization/billing/overview', byHand: 'Our key may not see billing' },
  { id: 'gemini', name: 'Google Gemini', does: 'Most writing, reading and checking by AI.', usedBy: ['Most of EventPilot'], unit: 'USD', measure: 'spent', billingUrl: 'https://aistudio.google.com/usage', byHand: 'Google bills afterwards and has no balance' },
]
export const toolById = (id: unknown) => TOOLS.find(t => t.id === id)
