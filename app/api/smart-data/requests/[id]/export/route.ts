import { NextRequest, NextResponse } from 'next/server'
import { bad, withRequest } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { allRows } from '@/app/lib/smart-data/db'
import { audit } from '@/app/lib/smart-data/requests'
import { REASONS } from '@/app/lib/smart-data/requirements'

/* The people of one request as CSV. DRT and admins only, and every download is noted in the history. */
export const GET = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => withRequest(req, params, async (who, r) => {
  if (!who.can.drt) return bad('Only the Data Research Team can download contacts.', 403)
  type Row = { status: string; reasons: string[]; input: Record<string, string>; l2: string[]; sent_at: string | null; contact: { first_name: string; last_name: string; job_title: string; country: string; linkedin_url: string; company: { name: string; domain: string } | null; emails: { email: string; status: string; former: boolean }[]; phones: { phone: string; do_not_call: boolean }[] } | null }
  const rows = await allRows<Row>((a, b) => supabaseAdmin.from('ld_request_people').select('status, reasons, input, l2, sent_at, contact:ld_contacts(first_name, last_name, job_title, country, linkedin_url, company:ld_companies(name, domain), emails:ld_emails(email, status, former), phones:ld_phones(phone, do_not_call))').eq('request_id', r.id).order('seq').range(a, b))
  await audit(r.id, who.staffId, 'download', { people: rows.length }, r.event_id)
  // A leading = + - @ would run as a formula when the file is opened in Excel.
  const cell = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` }, rank: Record<string, number> = { good: 3, risky: 2, unknown: 1 }
  const lines = rows.map(({ contact: c, ...x }) => {
    const e = c?.emails.filter(m => m.status !== 'invalid').sort((a, b) => Number(a.former) - Number(b.former) || rank[b.status] - rank[a.status])[0]
    return [x.status.replace(/_/g, ' '), x.reasons.map(k => REASONS[k] ?? k).join('; '), c?.first_name ?? x.input.firstName, c?.last_name ?? x.input.lastName, c?.job_title, c?.company?.name ?? x.input.company, c?.company?.domain, c?.country, c?.linkedin_url ?? x.input.linkedinUrl, e?.email, e && (e.status === 'unknown' ? 'Not confirmed yet' : 'Can be used'), c?.phones.map(p => `${p.phone}${p.do_not_call ? ' (do not call)' : ''}`).join('; '), x.l2.join('; '), x.sent_at?.slice(0, 10)].map(cell).join(',')
  })
  const head = ['Status', 'Reason', 'First name', 'Last name', 'Job title', 'Company', 'Website', 'Country', 'LinkedIn', 'Email', 'Email status', 'Phone', 'L2', 'Sent to HubSpot'].map(cell).join(',')
  return new NextResponse(`\uFEFF${[head, ...lines].join('\r\n')}`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="data-request-${r.number}.csv"`, 'Cache-Control': 'no-store' } })
})
