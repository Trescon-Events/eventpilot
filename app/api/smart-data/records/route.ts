import { NextRequest, NextResponse } from 'next/server'
import { guarded } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { ok } from '@/app/lib/smart-data/db'
import { domainOf, emailOf, linkedinKey, nameKey } from '@/app/lib/smart-data/normalize'

/* Contacts and companies held here, 50 at a time. DRT only. */
const PAGE = 50
export const GET = (req: NextRequest) => guarded(req, 'drt', async () => {
  const p = req.nextUrl.searchParams, term = (p.get('q') ?? '').trim().slice(0, 200), page = Math.max(0, Number(p.get('page')) || 0), from = page * PAGE, like = `%${nameKey(term).replace(/[%_]/g, '')}%`
  if (p.get('kind') === 'companies') {
    let q = supabaseAdmin.from('ld_companies').select('id, name, domain, country, industry, size_range, l2, updated_at').order('name_key').order('id').range(from, from + PAGE)
    if (term) q = domainOf(term) ? q.eq('domain', domainOf(term)!) : q.like('name_key', like)
    const rows = ok(await q)!
    return NextResponse.json({ rows: rows.slice(0, PAGE), more: rows.length > PAGE })
  }
  const email = emailOf(term), link = linkedinKey(term)
  const cols = `id, full_name, job_title, country, linkedin_url, enriched_at, source, company:ld_companies(name, domain), emails:ld_emails(email, status, former), phones:ld_phones(phone, do_not_call)`
  let q = supabaseAdmin.from('ld_contacts').select(cols).order('name_key').order('id').range(from, from + PAGE)
  if (email) q = q.in('id', (ok(await supabaseAdmin.from('ld_emails').select('contact_id').eq('email', email).limit(50)) ?? []).map(e => e.contact_id))
  else if (link) q = q.eq('linkedin_key', link)
  else if (term) q = q.like('name_key', like)
  const rows = ok(await q)!
  return NextResponse.json({ rows: rows.slice(0, PAGE), more: rows.length > PAGE })
})
