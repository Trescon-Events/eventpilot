// The one way to call Serper and Firecrawl. Counts each call by the part of EventPilot that made it, so the Credits page can say who uses them (PRD phase 2A, 4.1).
// Counting never slows down or breaks the call itself.
import { supabaseAdmin } from '@/app/lib/supabase'

export type Module = 'Smart Data' | 'Speaker Proposals' | 'Market Intelligence' | 'Knowledge Base'
export interface Answer { ok: boolean; status: number; json: Record<string, any> | null } // eslint-disable-line @typescript-eslint/no-explicit-any
export type Count = (tool: string, module: Module, credits: number) => void

const count: Count = (tool, module, credits) => {
  void supabaseAdmin.rpc('tool_count', { p_tool: tool, p_module: module, p_credits: credits }).then(({ error }) => { if (error) console.error(`[credits] ${tool} call not counted:`, error.message) }, () => undefined)
}
async function call(tool: 'serper' | 'firecrawl', module: Module, url: string, init: RequestInit, credits: (j: NonNullable<Answer['json']>) => unknown, tally: Count): Promise<Answer> {
  const res = await fetch(url, init), json = await res.json().catch(() => null) as Answer['json']
  if (res.ok) { const c = json && credits(json); tally(tool, module, typeof c === 'number' && c >= 0 ? c : 1) }
  return { ok: res.ok, status: res.status, json }
}
export function serper(module: Module, kind: 'search' | 'videos' | 'images', body: object, timeoutMs = 20_000, tally = count): Promise<Answer> {
  const key = process.env.SERPER_API_KEY
  if (!key) throw new Error('SERPER_API_KEY not configured')
  return call('serper', module, `https://google.serper.dev/${kind}`, { method: 'POST', headers: { 'X-API-KEY': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) }, j => j.credits, tally)
}
export const firecrawlReady = () => !!process.env.FIRECRAWL_API_KEY
const fc = (init: RequestInit, timeoutMs: number): RequestInit => ({ ...init, headers: { Authorization: `Bearer ${process.env.FIRECRAWL_API_KEY}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs) })
export const firecrawlScrape = (module: Module, body: object, timeoutMs: number, tally = count): Promise<Answer> =>
  call('firecrawl', module, 'https://api.firecrawl.dev/v2/scrape', fc({ method: 'POST', body: JSON.stringify(body) }, timeoutMs), j => j.data?.metadata?.creditsUsed, tally)
/** A crawl is charged as it runs, so it is counted once, when it is complete. */
export const firecrawlCrawl = (module: Module, body: object, timeoutMs: number): Promise<Answer> =>
  call('firecrawl', module, 'https://api.firecrawl.dev/v2/crawl', fc({ method: 'POST', body: JSON.stringify(body) }, timeoutMs), () => 0, () => undefined)
export const firecrawlCrawlStatus = (module: Module, id: string, timeoutMs: number, tally = count): Promise<Answer> =>
  call('firecrawl', module, `https://api.firecrawl.dev/v2/crawl/${encodeURIComponent(id)}`, fc({ method: 'GET' }, timeoutMs), j => (j.status === 'completed' && typeof j.creditsUsed === 'number' ? j.creditsUsed : 0), (t, m, c) => { if (c > 0) tally(t, m, c) })
