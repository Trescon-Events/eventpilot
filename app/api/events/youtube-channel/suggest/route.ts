import { NextRequest, NextResponse } from 'next/server'
import { GoogleGenerativeAI } from '@google/generative-ai'
import { getSession } from '@/app/lib/access/session'
import { hasEventPermission } from '@/app/lib/access/event-access'
import { GEMINI_FLASH_MODEL } from '@/app/lib/ai/models'
import { COPY_GENERATION_CONFIG, generateCopy } from '@/app/lib/ai/gemini-call'
import { referenceForTools } from '@/app/lib/content/copy-library'
import { supabaseAdmin } from '@/app/lib/supabase'

/* POST /api/events/youtube-channel/suggest?event_id=X
   Drafts the Shorts YouTube tags and the first comment from the event's own content guidelines (messaging doc, style guide, style notes),
   the same reference the copy generator uses. Returns a suggestion only; nothing is saved until the user clicks Save Shorts settings. */
export async function POST(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id')
  if (!eventId) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req)
  if (!session || !(session.adm || (await hasEventPermission(session.sid, eventId, 'sae.integrations.manage')))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  try {
    const { data: e } = await supabaseAdmin.from('events').select('name, public_name, event_hashtag, website_url, registration_url').eq('id', eventId).maybeSingle()
    if (!e) return NextResponse.json({ error: 'Event not found.' }, { status: 404 })
    const { docBlock, noteBlock } = await referenceForTools({ kind: 'event', id: eventId })
    const name = (e.public_name as string | null) || (e.name as string)
    const prompt = `You write YouTube metadata for short video clips from the event "${name}".
Event hashtag: ${e.event_hashtag ?? 'none'}. Website: ${e.website_url ?? e.registration_url ?? 'none'}.

Follow the event's own guidelines below exactly (naming, tone, forbidden words, approved hashtags).
${noteBlock}

${docBlock}

Return JSON only: {"tags": [...], "firstComment": "..."}
- tags: 10 to 15 YouTube tags, plain words or short phrases, no # symbol, no spaces inside a single-word tag. Put the event name first. Event and topic relevant only. Total under 400 characters.
- firstComment: one short pinned-style comment (under 200 characters) that invites viewers to watch the full sessions or visit the website, in the event's voice. No hashtags, no emoji, no claims or statistics.`
    const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!).getGenerativeModel({ model: GEMINI_FLASH_MODEL, generationConfig: COPY_GENERATION_CONFIG })
    const out = JSON.parse(await generateCopy(model, prompt, 'shorts-yt-suggest')) as { tags?: unknown; firstComment?: unknown }
    const tags = (Array.isArray(out.tags) ? out.tags : []).map(t => String(t).replace(/^#/, '').trim()).filter(Boolean).slice(0, 15)
    return NextResponse.json({ tags, firstComment: typeof out.firstComment === 'string' ? out.firstComment.trim() : '' })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not draft suggestions.' }, { status: 500 })
  }
}
