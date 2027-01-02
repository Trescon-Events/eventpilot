import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { siteUrl } from '@/app/lib/badges/client-approval'
import { notifyWebsiteAdmins } from '@/app/lib/website-admin/notify'
import { quietWebsites } from '@/app/lib/website-admin/site-in-setup'
import { checkChanges, dueCards, makeTask, stepsLeft } from '@/app/lib/website-admin/site-changes-store'

/* GET /api/cron/website-changes   Auth: Authorization: Bearer <CRON_SECRET>   Scheduled daily by .github/workflows/website-changes.yml.
   Looks at every registered, non-archived website whose setup is finished for changes nobody pressed "Check my change" for, tells the people under Access once per change that needs a person, and turns a change that
   has been open for three days into one task. With ?event_id=X only that website. One website failing never stops the others. */
export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  const only = req.nextUrl.searchParams.get('event_id')
  const { data: sites, error } = await supabaseAdmin.from('event_sites').select('event_id, live_url, commissioning_state')
  if (error) return NextResponse.json({ error: 'The list of websites could not be read.' }, { status: 500 })
  const inSetup = await quietWebsites()      // still being set up: nobody is told anything about them yet
  const { data: looks } = await supabaseAdmin.from('website_content_state').select('event_id, checked_at').eq('path', '__pages__'), last = new Map((looks ?? []).map(l => [l.event_id as string, String(l.checked_at)]))
  const todo = (sites ?? []).filter(s => s.live_url && s.commissioning_state !== 'archived' && !inSetup.has(s.event_id as string) && (!only || s.event_id === only)).map(s => s.event_id as string).sort((a, b) => (last.get(a) ?? '').localeCompare(last.get(b) ?? '')), out: Record<string, string> = {}
  const one = async (id: string) => {
    const link = `${siteUrl()}/admin/websites/${id}/changes`, esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    let r = await checkChanges(id)
    if ('error' in r && r.broken) { await new Promise(x => setTimeout(x, 20_000)); r = await checkChanges(id) }      // looked at twice, so a short hiccup wakes nobody
    if ('error' in r) {
      if (!r.broken) return `skipped: ${r.error}`
      const n = await notifyWebsiteAdmins(id, { subject: 'Urgent: pages of a website do not open', html: `<p>${esc(r.error)}</p><p>EventPilot tried twice. <b>What to do:</b> open the website in a private window. If pages are missing there too, the last publish of its code probably failed: undo it, or ask the person who published it to do that now. Then press Check my change.</p><p><a href="${link}">Open this website in EventPilot</a></p>`, bellTitle: 'Urgent: website pages do not open', bellBody: r.error.slice(0, 160), link: `/admin/websites/${id}/changes` })
      return `broken, ${n} told: ${r.error}`
    }
    const due = await dueCards(id)
    let told = 0, tasks = 0
    if (due.untold.length) {
      told = await notifyWebsiteAdmins(id, {
        subject: `${due.name}: ${due.untold.length === 1 ? 'a change needs' : `${due.untold.length} changes need`} a few steps`,
        html: `<p>Something changed on <b>${esc(due.name)}</b> and EventPilot needs a person for a few steps:</p><ul>${due.untold.slice(0, 15).map(c => `<li><a href="${link}?change=${c.id}">${esc(c.title)}</a>: ${stepsLeft(c)} step${stepsLeft(c) === 1 ? '' : 's'} left</li>`).join('')}</ul><p>EventPilot shows what to do in each step. Whoever made the change should finish it.</p>`,
        bellTitle: 'Website change to finish', bellBody: `${due.name}: ${due.untold[0].title}${due.untold.length > 1 ? ` and ${due.untold.length - 1} more` : ''}.`, link: `/admin/websites/${id}/changes`,
      })
      if (told) await due.markTold()
    }
    for (const c of due.late) { const t = await makeTask(id, due.name, c, `${link}?change=${c.id}`); if (t) { tasks++; await due.markTask(c.id, t) } }
    return `${r.first ? 'first look, ' : ''}${r.pages} pages, ${r.found} new, ${r.open} open, ${told} told, ${tasks} task(s)${r.thin ? ', pages are drawn by scripts' : ''}`
  }
  // Two websites at a time; the one looked at longest ago comes first, so every website gets its turn.
  const stop = Date.now() + 200_000
  await Promise.all([0, 1].map(async () => { while (todo.length) { const id = todo.shift()!; if (Date.now() > stop) { out[id] = 'not reached this time'; continue } try { out[id] = await one(id) } catch (e) { out[id] = `failed: ${e instanceof Error ? e.message : 'unknown'}` } } }))
  return NextResponse.json({ ok: true, sites: out })
}
