import { NextRequest, NextResponse } from 'next/server'
import { bad, guarded } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { checkEmail, guessCategories, profileLink, website } from '@/app/lib/smart-data/tools'
import { domainOf, emailOf, isEncodedLinkedin, linkedinKey, linkedinUrl } from '@/app/lib/smart-data/normalize'

/* One-off jobs for DRT, one row per call: the page sends the next row when this one is done, so nothing runs into the time limit. */
export const maxDuration = 90
export const POST = (req: NextRequest) => guarded(req, 'drt', async who => {
  const b = await req.json().catch(() => ({})) as Record<string, unknown>, t = (k: string) => String(b[k] ?? '').trim().slice(0, 500), payer = { staffId: who.staffId }
  const done = async (answer: string | null, note = '') => { await supabaseAdmin.from('ld_audit').insert({ staff_id: who.staffId, action: `tool_${t('tool')}`, detail: { found: !!answer } }); return NextResponse.json({ answer, note }) }
  switch (t('tool')) {
    case 'link': {
      const key = linkedinKey(t('link'))
      if (key && !isEncodedLinkedin(t('link'))) return done(linkedinUrl(key), 'Already a normal link')
      if (!t('firstName') || !t('lastName') || !t('company')) return done(null, 'Needs the first name, last name and company')
      const link = await profileLink({ firstName: t('firstName'), lastName: t('lastName'), company: t('company') })
      return done(link, link ? '' : 'No profile could be confirmed')
    }
    case 'website': { if (!t('company')) return done(null, 'Needs the company name'); const r = await website(t('company'), t('country') || null, payer); return done(r.domain, r.reason) }
    case 'category': { if (!t('company') && !t('website')) return done(null, 'Needs the company name or website'); const r = await guessCategories({ name: t('company') || t('website'), domain: domainOf(t('website')), country: t('country') || null }); return done(r.l2.join('; ') || null, `${r.sure ? 'Sure' : 'A guess, check it'}. ${r.why}`) }
    case 'email': {
      const e = emailOf(t('email'))
      if (!e) return done(null, 'Not an email address')
      const { status } = await checkEmail(e, payer)
      return done({ good: 'Can be used', risky: 'Can be used', unknown: 'Could not be confirmed', invalid: 'Does not work' }[status])
    }
  }
  return bad('Unknown tool.')
})
