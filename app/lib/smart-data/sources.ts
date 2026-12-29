// Company lists read from a directory link or a file, kept for DRT to look through before they are used. The reading itself runs in the data worker.
import { supabaseAdmin } from '@/app/lib/supabase'
import { extractPdfText } from '@/app/lib/pdf-text'
import { docxText } from '@/app/lib/proposals/files'
import { askAi, readPicture } from './ask-ai'
import { allRows, ok, parts } from './db'
import { GiveUp, NotCharged, OutOfCredits, RateLimited, SpendLimit } from './ledger'
import { companyKey, domainOf } from './normalize'
import { companiesIn, companyPage, inTurn, readDirectory, type FoundCompany, type Page } from './read-companies'
import { addCompanies, audit, LIVE_JOB, loadRequest, overBudget, type RequestRow } from './requests'
import { website, type Payer } from './tools'

const sources = () => supabaseAdmin.from('ld_sources'), found = () => supabaseAdmin.from('ld_source_companies')
export interface Source { id: string; request_id: string; kind: 'link' | 'file' | 'search' | 'similar'; label: string; file_id: string | null; status: 'reading' | 'done' | 'failed'; notes: string[]; added_as: string | null; created_at: string }
export interface SourceCompany { id: string; name: string; domain: string | null; country: string | null; info: string | null; keep: boolean }

/* Opens "load more" lists and scrolls, so a directory that fills itself in is complete. */
const UNFOLD = `let n=0;const t=setInterval(()=>{window.scrollTo(0,document.body.scrollHeight);const b=[...document.querySelectorAll('button,a')].find(e=>/^(load|show|view|see) (more|all)\\b/i.test((e.textContent||'').trim())&&e.offsetParent&&(e.tagName==='BUTTON'||!e.getAttribute('href')||e.getAttribute('href').startsWith('#')));if(b)b.click();if(++n>16)clearInterval(t)},600)`

/** One web page as text and links, through Firecrawl: our own servers never open an address someone typed. Null when it cannot be opened. */
export async function openPage(url: string, unfold = false): Promise<Page | null> {
  // Some sites do not allow the page to be scrolled for us. As it first loads is better than nothing.
  return unfold ? await scrape(url, true) ?? await scrape(url, false) : scrape(url, false)
}
async function scrape(url: string, unfold: boolean): Promise<Page | null> {
  const key = process.env.FIRECRAWL_API_KEY
  if (!key) throw new NotCharged('Reading web pages is not set up (FIRECRAWL_API_KEY is missing)')
  let res: Response
  for (let attempt = 0; ; attempt++) {
  try {
    res = await fetch('https://api.firecrawl.dev/v2/scrape', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(100_000),
      body: JSON.stringify({ url, formats: ['markdown', 'links'], onlyMainContent: false, waitFor: 1500, timeout: 90_000, ...(unfold ? { actions: [{ type: 'executeJavascript', script: UNFOLD }, { type: 'wait', milliseconds: 11_000 }] } : {}) }),
    })
  } catch { return null }
  if (res.status !== 429) break
  // Waiting here keeps the pages already read. Starting the whole directory again would pay for them twice.
  if (attempt === 3) throw new RateLimited('Firecrawl')
  await new Promise(x => setTimeout(x, 8000 * (attempt + 1)))
  }
  if (res.status === 402) throw new OutOfCredits('Firecrawl')
  if (!res.ok) return null
  const d = ((await res.json()) as { data?: { markdown?: string; links?: string[]; metadata?: { statusCode?: number } } }).data
  if (!d?.markdown?.trim() || (d.metadata?.statusCode ?? 200) >= 400) return null
  return { text: d.markdown, links: d.links ?? [] }
}

/** True: queued. False: one of this kind is already waiting or running. Null: the list has been closed meanwhile. */
const queue = async (r: RequestRow, kind: string, items: object[], staffId: string) => ok(await supabaseAdmin.rpc('ld_queue_work', { p_request: r.id, p_kind: kind, p_items: items, p_staff: staffId })) as boolean | null
const CLOSED = 'The list cannot be changed at this stage.'
const BLOCKED = /(^|\.)(linkedin|facebook|instagram|twitter|x)\.com$/i
export async function startReading(r: RequestRow, what: { url?: string; fileId?: string }, staffId: string): Promise<{ id: string } | { error: string }> {
  let label = '', file: string | null = null
  if (what.url) {
    let u: URL; try { u = new URL(/^https?:\/\//i.test(what.url) ? what.url : `https://${what.url}`) } catch { return { error: 'That is not a web address.' } }
    if (!domainOf(u.host) || !/^https?:$/.test(u.protocol)) return { error: 'That is not a web address.' }
    if (BLOCKED.test(u.hostname)) return { error: 'Social sites do not allow their pages to be read automatically. Use the exhibitor or member page instead.' }
    u.hash = ''; label = u.href.slice(0, 500)
  } else {
    const f = /^[0-9a-f-]{36}$/i.test(what.fileId ?? '') ? ok(await supabaseAdmin.from('ld_request_files').select('id, name').eq('id', what.fileId!).eq('request_id', r.id).maybeSingle()) : null
    if (!f) return { error: 'Choose a file from this request.' }
    if (!/\.(pdf|docx|png|jpe?g)$/i.test(f.name)) return { error: /\.(xlsx?|csv)$/i.test(f.name) ? 'Excel and CSV files are added on the request page, under Companies.' : 'Use a PDF, a Word file (.docx) or a picture. Save an old .doc file as .docx first.' }
    label = f.name; file = f.id
  }
  const s = ok(await sources().insert({ request_id: r.id, kind: file ? 'file' : 'link', label, file_id: file, added_by: staffId }).select('id').single())!
  const queued = await queue(r, 'read', [{ sourceId: s.id }], staffId).catch(async e => { await sources().delete().eq('id', s.id); throw e })
  if (!queued) { ok(await sources().delete().eq('id', s.id)); return { error: queued === null ? CLOSED : 'Another list is being read for this request. Wait for it to finish.' } }
  await audit(r.id, staffId, 'read_list', { note: label }, r.event_id)
  return { id: s.id }
}

const keyOf = (c: { name: string; domain?: string | null }) => companyKey(c.name)
async function keep(sourceId: string, list: FoundCompany[], final = false) {
  for (const part of parts(list, 500)) ok(await found().upsert(part.map(c => ({ source_id: sourceId, key: keyOf(c), name: c.name, domain: c.domain, country: c.country, page: c.page })), { onConflict: 'source_id,key', ignoreDuplicates: !final }))
}
const DETAILS = 600, PER_ITEM = 6, LONGEST = 600_000

/** First the whole list, then the companies' own pages, a few per item, so a restart loses little. */
export async function readSource(input: { sourceId: string; ids?: string[]; shared?: string[] }, jobId: string): Promise<unknown> {
  const s = ok(await sources().select('*').eq('id', input.sourceId).maybeSingle()) as Source | null
  if (!s) return { outcome: 'removed' }
  if (input.ids) {
    const rows = ok(await found().select('id, name, domain, country, page').in('id', input.ids)) as { id: string; name: string; domain: string | null; country: string | null; page: string }[], shared = new Set(input.shared)
    let missed = 0
    await inTurn(rows.filter(c => c.page && !c.domain), 3, async c => {
      const p = await openPage(c.page)
      if (!p) { missed++; return }
      const d = await companyPage(c.name, c.page, p, shared, askAi)
      if (d.domain || (d.country && !c.country)) ok(await found().update({ domain: d.domain, country: c.country ?? d.country }).eq('id', c.id))
    })
    return { pages: rows.length, missed }
  }
  const notes: string[] = []; let companies: FoundCompany[], shared: string[] = []
  if (s.kind === 'link') {
    const r = await readDirectory(s.label, (u, first) => openPage(u, first), askAi, list => keep(s.id, list))
    companies = r.companies; shared = r.shared; notes.push(...r.notes)
  } else {
    const f = ok(await supabaseAdmin.from('ld_request_files').select('name, path').eq('id', s.file_id!).maybeSingle())
    if (!f) throw new GiveUp('The file is no longer there')
    const buf = Buffer.from(await ok(await supabaseAdmin.storage.from('smart-data-files').download(f.path))!.arrayBuffer()), ext = f.name.split('.').pop()!.toLowerCase()
    let text = ext === 'pdf' ? await extractPdfText(buf).catch(e => { console.error('[smart-data] PDF text:', e instanceof Error ? e.message : e); return '' }) : ext === 'docx' ? docxText(buf) : ''
    if (text.replace(/\s/g, '').length < 40) {
      if (ext === 'docx') throw new GiveUp('No text was found in this Word file')
      text = await readPicture(buf, ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : 'image/jpeg'); notes.push('Read from a picture, so check the spelling of the names.')
    }
    if (text.length > LONGEST) { text = text.slice(0, LONGEST); notes.push('This file is very long. Only the first part was read.') }
    const r = await companiesIn({ text, links: [] }, null, askAi)
    companies = r.companies
    if (r.failed) notes.push(`${r.failed} part${r.failed === 1 ? '' : 's'} of the file could not be read. Read it again to try once more.`)
  }
  await keep(s.id, companies, true)
  const todo = (await allRows<{ id: string }>((a, b) => found().select('id').eq('source_id', s.id).is('domain', null).not('page', 'is', null).order('seq').range(a, b))).map(c => c.id)
  if (todo.length > DETAILS) notes.push(`Only the first ${DETAILS} company pages are opened. The rest keep their name without a website.`)
  if (!companies.length) notes.push('No companies were found here.')
  ok(await sources().update({ notes }).eq('id', s.id).eq('status', 'reading'))   // a cancelled list keeps its own note
  if (todo.length) ok(await supabaseAdmin.rpc('ld_add_items', { p_job: jobId, p_from: 1, p_items: parts(todo.slice(0, DETAILS), PER_ITEM).map(ids => ({ requestId: s.request_id, sourceId: s.id, ids, shared: shared.slice(0, 200) })) }))
  return { companies: companies.length, companyPages: todo.length }
}
/** Called when the job has nothing left to do, or its first step gave up. */
export async function sourceFinished(jobId: string): Promise<void> {
  const items = ok(await supabaseAdmin.from('ld_job_items').select('seq, status, input, error').eq('job_id', jobId).order('seq').limit(1)) as { status: string; input: { sourceId?: string }; error: string | null }[], first = items[0]
  if (!first?.input.sourceId) return
  const broke = first.status === 'failed'
  if (!broke) {
    // Company pages that would not open: those companies keep their name without a website.
    const rest = ok(await supabaseAdmin.from('ld_job_items').select('status, input, result').eq('job_id', jobId).gt('seq', 1).limit(1000)) as { status: string; input: { ids?: string[] }; result: { missed?: number } | null }[]
    const missed = rest.reduce((a, x) => a + (x.status === 'failed' ? x.input.ids?.length ?? 0 : x.result?.missed ?? 0), 0), s = ok(await sources().select('notes').eq('id', first.input.sourceId).eq('status', 'reading').maybeSingle())
    if (missed && s) ok(await sources().update({ notes: [...s.notes, `${missed} company page${missed === 1 ? '' : 's'} could not be opened, so ${missed === 1 ? 'that company has' : 'those companies have'} no website or country here.`] }).eq('id', first.input.sourceId))
  }
  ok(await sources().update(broke ? { status: 'failed', notes: [first.error ?? 'This could not be read.'] } : { status: 'done' }).eq('id', first.input.sourceId).eq('status', 'reading'))
}

export async function listSources(requestId: string): Promise<(Source & { companies: SourceCompany[]; total: number })[]> {
  const list = (ok(await sources().select('*').eq('request_id', requestId).order('created_at', { ascending: false }).limit(20)) ?? []) as Source[]
  return Promise.all(list.map(async s => { const companies = await allRows<SourceCompany>((a, b) => found().select('id, name, domain, country, info, keep').eq('source_id', s.id).order('seq').range(a, b)); return { ...s, companies, total: companies.length } }))
}
const mine = async (r: RequestRow, id: string) => /^[0-9a-f-]{36}$/i.test(id) ? ok(await sources().select('*').eq('id', id).eq('request_id', r.id).maybeSingle()) as Source | null : null

export async function tick(r: RequestRow, sourceId: string, ids: string[] | null, on: boolean): Promise<string | null> {
  if (!await mine(r, sourceId)) return 'This list was not found.'
  if (!ids) ok(await found().update({ keep: on }).eq('source_id', sourceId))
  else for (const part of parts(ids, 100)) ok(await found().update({ keep: on }).eq('source_id', sourceId).in('id', part))
  return null
}
export async function addSource(r: RequestRow, sourceId: string, as: string, staffId: string) {
  const s = await mine(r, sourceId)
  if (!s) return { error: 'This list was not found.' }
  if (s.status === 'reading') return { error: 'This list is still being read.' }
  const rows = await allRows<{ name: string; domain: string | null; country: string | null }>((a, b) => found().select('name, domain, country').eq('source_id', s.id).eq('keep', true).order('seq').range(a, b))
  if (!rows.length) return { error: 'Tick at least one company.' }
  const out = await addCompanies(r, as, rows.map(c => ({ name: c.name, domain: c.domain ?? undefined, country: c.country ?? undefined })), staffId)
  ok(await sources().update({ added_as: as }).eq('id', s.id))
  await audit(r.id, staffId, 'add_companies', { ...out, use: as, note: s.label }, r.event_id)
  return out
}
export async function removeSource(r: RequestRow, sourceId: string): Promise<string | null> {
  const s = await mine(r, sourceId)
  if (!s) return 'This list was not found.'
  if (s.status === 'reading') {   // stop it first, also when it is paused because credits ran out
    const jobs = (ok(await supabaseAdmin.from('ld_jobs').select('id, items:ld_job_items(input)').eq('request_id', r.id).eq('kind', 'read').in('status', LIVE_JOB).eq('items.seq', 1)) ?? []) as unknown as { items: { input: { sourceId?: string } }[] }[]
    if (jobs.some(j => j.items[0]?.input.sourceId === s.id)) await stopWork(r, 'read')
  }
  ok(await sources().delete().eq('id', s.id))
  return null
}
/** Keeps companies found by a search or by similarity as a list to look through. */
export async function saveFound(r: RequestRow, kind: 'search' | 'similar', label: string, list: { name: string; domain: string; country: string | null; info: string | null; keep: boolean }[], notes: string[], staffId: string): Promise<string> {
  const s = ok(await sources().insert({ request_id: r.id, kind, label: label.slice(0, 500), status: 'done', notes, added_by: staffId }).select('id').single())!
  for (const part of parts(list, 500)) ok(await found().upsert(part.map(c => ({ source_id: s.id, key: c.domain, ...c })), { onConflict: 'source_id,key', ignoreDuplicates: true }))
  return s.id
}

/** Looks for the websites of listed companies that have none: without one, Apollo cannot be asked about them. */
export async function findWebsites(r: RequestRow, staffId: string): Promise<{ n: number } | { error: string }> {
  const rows = await allRows<{ id: string }>((a, b) => supabaseAdmin.from('ld_request_companies').select('id').eq('request_id', r.id).in('use', ['at', 'similar']).is('domain', null).order('id').range(a, b))
  if (!rows.length) return { error: 'Every company already has a website.' }
  const queued = await queue(r, 'websites', rows.map(c => ({ companyId: c.id })), staffId)
  return queued ? { n: rows.length } : { error: queued === null ? CLOSED : 'Websites are already being looked for.' }
}
/** Stops the work of one kind. What was found so far is kept. */
export async function stopWork(r: RequestRow, kind: 'read' | 'websites'): Promise<void> {
  ok(await supabaseAdmin.from('ld_jobs').update({ status: 'cancelled', finished_at: new Date().toISOString() }).eq('request_id', r.id).eq('kind', kind).in('status', LIVE_JOB))
}
export async function findOneWebsite(companyId: string, requestId: string, payer: Payer): Promise<unknown> {
  const c = ok(await supabaseAdmin.from('ld_request_companies').select('id, name, domain, country').eq('id', companyId).maybeSingle()), r = await loadRequest(requestId)
  if (!c || !r || c.domain) return { outcome: 'not needed any more' }
  if (await overBudget(r)) throw new SpendLimit('This request has used the credits approved for it. The DRT lead can approve more')
  const w = await website(c.name, c.country, { ...payer, requestId, eventId: r.event_id })
  if (w.domain) ok(await supabaseAdmin.from('ld_request_companies').update({ domain: w.domain }).eq('id', c.id))
  return { domain: w.domain, reason: w.reason }
}
