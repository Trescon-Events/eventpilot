/* Unit tests only: a small database in memory that answers the way Supabase does, so the real storage code runs unchanged. Call fakeSupabase() before the first query of a test. */
type Row = Record<string, unknown>
const UNIQUE: Record<string, string[]> = { website_admin_approvers: ['event_id', 'staff_id'], website_admin_recipients: ['event_id', 'staff_id'], website_content_state: ['event_id', 'path'], event_sites: ['event_id'], site_connections: ['site_id', 'provider'], task_manager_tasks: ['id'] }
export function fakeSupabase(db: Record<string, Row[]>) {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://fake.test'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'x'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'x'
  /** fail('website_versions', 2) = the second write to that table from now on fails, once. */
  const outside: { web: ((url: URL) => { status: number; body?: string; location?: string } | null) | null } = { web: null }, failing = new Map<string, number>(), before: ((table: string, method: string) => void)[] = [], log: string[] = []; let n = 0
  const keep = (row: Row, q: URLSearchParams) => [...q].every(([k, v]) => {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) return true
    const i = v.indexOf('.'), op = v.slice(0, i), arg = v.slice(i + 1), x = row[k] == null ? null : String(row[k])
    if (op === 'eq') return x === arg
    if (op === 'neq') return x !== arg
    if (op === 'lt') return x !== null && x < arg
    if (op === 'gte') return x !== null && x >= arg
    if (op === 'is') return x === null
    if (op === 'like') return new RegExp(`^${arg.replace(/\\?[\s\S]/g, c => (c[0] === '\\' ? c[1] : c === '%' ? '[\\s\\S]*' : c.replace(/[.*+?^${}()|[\]]/g, '\\$&')))}$`).test(x ?? '')
    if (op === 'in') return arg.slice(1, -1).split(',').map(s => s.replace(/^"|"$/g, '')).includes(x ?? '')
    if (op === 'not' && arg === 'is.null') return x !== null
    throw new Error(`fake database: filter ${op} is not known`)
  })
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input)), table = url.pathname.split('/').pop()!, method = init.method ?? 'GET', h = new Headers(init.headers)
    const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (url.host !== 'fake.test') { const r = outside.web?.(url); if (!r) return answer(404, {}); const res = new Response(r.body ?? '', { status: r.status, headers: { 'content-type': 'text/html', ...(r.location ? { location: r.location } : {}) } }); Object.defineProperty(res, 'url', { value: url.href }); return res }
    before.forEach(f => f(table, method))
    const rows = (db[table] ??= [])
    if (method !== 'GET' && method !== 'HEAD') { log.push(`${method} ${table}`); const left = failing.get(table); if (left) { if (left === 1) { failing.delete(table); return answer(500, { message: 'injected' }) } failing.set(table, left - 1) } }
    const out = (x: Row[], ok = 200) => ((h.get('accept') ?? '').includes('pgrst.object') ? (x.length === 1 ? answer(ok, x[0]) : answer(406, { code: 'PGRST116', details: `${x.length} rows`, message: 'not one row' })) : answer(ok, x))
    const hit = rows.filter(r => keep(r, url.searchParams)), body = init.body ? JSON.parse(String(init.body)) : null
    if (method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `*/${hit.length}` } })
    if (method === 'GET') { const [key, dir] = (url.searchParams.get('order') ?? '').split('.'), lim = Number(url.searchParams.get('limit') ?? 1e9); return out((key ? [...hit].sort((a, b) => String(a[key] ?? '').localeCompare(String(b[key] ?? '')) * (dir === 'desc' ? -1 : 1)) : hit).slice(0, lim)) }
    if (method === 'PATCH') { hit.forEach(r => Object.assign(r, body)); return out(hit) }
    if (method === 'DELETE') { db[table] = rows.filter(r => !hit.includes(r)); return out(hit) }
    const made: Row[] = [], prefer = h.get('prefer') ?? ''
    for (const a of [body].flat() as Row[]) {
      const key = UNIQUE[table], old = key && rows.find(r => key.every(c => r[c] === a[c]))
      if (old && prefer.includes('ignore-duplicates')) continue
      if (old && prefer.includes('merge-duplicates')) { Object.assign(old, a); made.push(old); continue }
      if (old) return answer(409, { code: '23505', message: 'duplicate' })
      const row = { id: `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`, created_at: new Date().toISOString(), ...a }; rows.push(row); made.push(row)
    }
    return out(made, 201)
  }) as typeof fetch
  /** What websites answer: set .web to a function; without it every address is "not found". */
  return Object.assign(outside, { db, log, fail: (table: string, nth = 1) => { failing.set(table, nth) }, onCall: (f: (table: string, method: string) => void) => { before.push(f) } })
}
