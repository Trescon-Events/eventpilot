import { NextRequest, NextResponse } from 'next/server'
import { bad, listClosed, mayWork, withRequest } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { askAi } from '@/app/lib/smart-data/ask-ai'
import { draftFilters } from '@/app/lib/smart-data/brief'
import { howMany, ok } from '@/app/lib/smart-data/db'
import { cleanFilters, INDUSTRY_NAMES, type Place } from '@/app/lib/smart-data/filters'
import { addFound, MOST, preview, tooWide } from '@/app/lib/smart-data/find'
import { findCompanies, findSisters, SISTERS } from '@/app/lib/smart-data/find-companies'
import { InProgress, NotCharged, Uncertain } from '@/app/lib/smart-data/ledger'
import { act, audit, exclusionLists, excludePeople, letBack, LIVE_JOB, loadRequest } from '@/app/lib/smart-data/requests'
import { findWebsites, listSources, removeSource, startReading, stopWork, tick, addSource } from '@/app/lib/smart-data/sources'
import { categories } from '@/app/lib/smart-data/tools'

type Ctx = { params: Promise<{ id: string }> }
export const maxDuration = 90

export const GET = (req: NextRequest, { params }: Ctx) => withRequest(req, params, async (who, r) => {
  if (!who.can.drt) return bad('Only the Data Research Team can look for people.', 403)
  const db = supabaseAdmin, of = (use: string, bare = false) => { const q = db.from('ld_request_companies').select('id', { count: 'exact' }).eq('request_id', r.id).eq('use', use); return howMany((bare ? q.is('domain', null) : q).limit(1)) }
  const [sources, cats, ex, at, atBare, similar, similarBare, files, jobs, people, named] = await Promise.all([
    listSources(r.id), categories(), exclusionLists(r.id), of('at'), of('at', true), of('similar'), of('similar', true),
    db.from('ld_request_files').select('id, name').eq('request_id', r.id).order('created_at'), db.from('ld_jobs').select('id, kind, status, paused_why').eq('request_id', r.id).in('status', LIVE_JOB),
    howMany(db.from('ld_request_people').select('id', { count: 'exact' }).eq('request_id', r.id).eq('status', 'listed').limit(1)),
    db.from('ld_request_companies').select('name').eq('request_id', r.id).order('name').limit(1000),
  ])
  const names = cats.map(c => c.l2), saved = r.search ?? {}, used = Object.keys(saved).length > 0
  return NextResponse.json({
    request: { name: r.name, number: r.number, stage: r.stage, side: r.side, wanted: r.wanted, estimate: r.estimate, brief: r.brief }, mayWork: mayWork(who, r) && !listClosed(who, r),
    filters: cleanFilters(used ? saved : { ...r.brief, listOnly: at > 0 }, names), fresh: !used, industries: INDUSTRY_NAMES, categories: names, sources, files: ok(files), jobs: ok(jobs), people,
    companies: { at, atBare, similar, similarBare, excluded: ex.companies.length, excludedPeople: ex.people.length, elsewhere: ex.elsewhere }, most: MOST, named: [...new Set((ok(named) ?? []).map(c => c.name as string))], sisters: SISTERS,
  })
})

export const POST = (req: NextRequest, { params }: Ctx) => withRequest(req, params, async (who, r) => {
  const closed = listClosed(who, r)
  if (closed) return closed
  const b = await req.json().catch(() => ({})) as Record<string, unknown>, op = String(b.op ?? ''), me = who.staffId, id = String(b.sourceId ?? '')
  const say = (e: string | null) => e ? bad(e, 409) : NextResponse.json({ ok: true })
  /* Adding to a request that nobody has started yet starts it, as on the request page. */
  const added = async (out: object) => { if (r.stage !== 'building') { const now = await loadRequest(r.id); if (now) await act(now, 'start', me, who.can) } return NextResponse.json({ ok: true, ...out }) }
  try {
    const f = cleanFilters(b.filters, (await categories()).map(c => c.l2)), at: Place = b.at === 'apollo' ? 'apollo' : 'hubspot'
    if (op === 'draft') return NextResponse.json(await draftFilters(r.brief, String(b.text ?? '').slice(0, 3000), await categories(), askAi))
    if (op === 'preview' || op === 'add') {
      const wide = tooWide(f, at)
      if (wide) return bad(wide)
      if (op === 'preview') { ok(await supabaseAdmin.from('ld_requests').update({ search: f }).eq('id', r.id)); return NextResponse.json({ ...await preview(r, at, f), filters_used: f }) }
      return added(await addFound(r, at, f, Number(b.limit) || MOST, me))
    }
    if (op === 'companies') { const x = await findCompanies(r, b.how === 'similar' ? 'similar' : 'search', f, Number(b.pages), me); if ('error' in x) return bad(x.error, 409); await audit(r.id, me, 'found_companies', { credits: x.credits }, r.event_id); return NextResponse.json(x) }
    if (op === 'sisters') { const x = await findSisters(r, (Array.isArray(b.names) ? b.names : []).map(String).slice(0, 1000), me); if ('error' in x) return bad(x.error, 409); await audit(r.id, me, 'found_companies', { credits: x.credits }, r.event_id); return NextResponse.json(x) }
    if (op === 'read') { const x = await startReading(r, { url: typeof b.url === 'string' ? b.url.trim() : undefined, fileId: typeof b.fileId === 'string' ? b.fileId : undefined }, me); return 'error' in x ? bad(x.error, 409) : NextResponse.json(x) }
    if (op === 'tick') return say(await tick(r, id, Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 10_000) : null, b.on === true))
    if (op === 'remove_source') return say(await removeSource(r, id))
    if (op === 'use_source') {
      if (!['at', 'exclude', 'similar'].includes(String(b.use))) return bad('Say what this list is for.')
      const x = await addSource(r, id, String(b.use), me)
      return 'error' in x ? bad(x.error, 409) : added(x)
    }
    if (op === 'websites') { const x = await findWebsites(r, me); return 'error' in x ? bad(x.error, 409) : NextResponse.json(x) }
    if (op === 'stop_websites') { await stopWork(r, 'websites'); return NextResponse.json({ ok: true }) }
    if (op === 'let_back') { const x = await letBack(r, (Array.isArray(b.links) ? b.links : []).map(String).slice(0, 10_000)); await audit(r.id, me, 'let_back', { people: x.back }, r.event_id); return NextResponse.json({ ok: true, ...x }) }
    if (op === 'exclude_people') {
      const links = (Array.isArray(b.links) ? b.links : []).map(String).slice(0, 10_000)
      if (!links.length) return bad('Give at least one LinkedIn link.')
      const x = await excludePeople(r, links, me)
      await audit(r.id, me, 'exclude_people', { people: x.added }, r.event_id)
      return NextResponse.json({ ok: true, ...x })
    }
  } catch (e) {
    if (e instanceof Uncertain) return bad(e.message, 409)   // repeating it could pay twice, so "try again" would be wrong
    if (e instanceof NotCharged || e instanceof InProgress) return bad(`${e.message.replace(/\.$/, '')}. Try again in a minute.`, 409)
    throw e
  }
  return bad('Unknown action.')
})
