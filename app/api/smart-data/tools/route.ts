import { NextRequest, NextResponse } from 'next/server'
import { bad, guarded } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { guessCategories, profileLink, website } from '@/app/lib/smart-data/tools'
import { paidCall, NotCharged } from '@/app/lib/smart-data/ledger'
import { liveProviders } from '@/app/lib/smart-data/providers'
import { ledgerStore } from '@/app/lib/smart-data/store'
import { mvSettles, verdict } from '@/app/lib/smart-data/email-rules'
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
      const e = emailOf(t('email')), p = liveProviders()
      if (!e) return done(null, 'Not an email address')
      const day = 864e5, meta = (provider: string) => ({ provider, operation: 'verify', callKey: `${provider}:verify:${e}`, ...payer })
      const mv = await paidCall(ledgerStore, meta('millionverifier'), () => p.millionVerifier(e), { reusable: (v, age) => v.result !== 'unknown' || age < day }).catch(x => { if (x instanceof NotCharged) return null; throw x })
      const zb = mvSettles(mv?.value ?? null) ? null : await paidCall(ledgerStore, meta('zerobounce'), () => p.zeroBounce(e), { reusable: (v, age) => v.status !== 'unknown' || age < day })
      const v = verdict(mv?.value ?? null, zb?.value ?? null)
      return done({ good: 'Good', risky: 'Risky', unknown: 'Could not be confirmed', invalid: 'Invalid, will bounce' }[v])
    }
  }
  return bad('Unknown tool.')
})
