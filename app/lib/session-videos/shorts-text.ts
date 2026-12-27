import { GoogleGenerativeAI } from '@google/generative-ai'
import { GEMINI_PRO_MODEL } from '@/app/lib/ai/models'
import { supabaseAdmin } from '@/app/lib/supabase'
import { referenceForTools } from '@/app/lib/content/copy-library'
import { resolveEffectiveRules } from '@/app/lib/content/resolve-validation-rules'
import { validateText, type ValidationFinding, type ValidationRule } from '@/app/lib/content/validate'
import { shortNameHits } from '@/app/lib/content/copy-event-name'
import { eventFigureHits } from '@/app/lib/session-videos/logic'
import { sessionSpeakers } from '@/app/lib/session-videos/speakers'
import { youtubeWatchUrl } from '@/app/lib/session-videos/youtube'
import { lineText, mergeShortsConfig, type CapLine } from '@/app/lib/session-videos/shorts-logic'

/* The post description for each short (the copy that goes with the clip when it is posted), written like the full video's text pack:
   grounded in what is said in the clip, the speakers from the RECORDS, the event's live reference documents and style notes, then checked
   against the event's effective rules ('social' surface) and rewritten ONCE with the problems named. Titles are checked against the same
   rules; a title is replaced only when it breaks one. The captions are the speaker's own words and are never touched. */

export type ShortTextFindings = { title: ValidationFinding[]; summary: ValidationFinding[] }

/** The checks for one short's title and description (shown under the fields in the editor). */
export function checkShortText(title: string, summary: string | null, rules: ValidationRule[]): ShortTextFindings {
  return { title: validateText(title, rules), summary: summary ? validateText(summary, rules) : [] }
}

const errorsOf = (f: ValidationFinding[]) => f.filter(x => x.severity === 'error')

/** Writes (or rewrites) the description of the given shorts of one video — all of them when `shortIds` is omitted. Returns how many were written. */
export async function writeShortsText(videoId: string, shortIds?: string[], log: (m: string) => unknown = () => undefined): Promise<number> {
  const key = process.env.GEMINI_API_KEY; if (!key) throw new Error('GEMINI_API_KEY is not set.')
  const { data: v } = await supabaseAdmin.from('session_videos').select('id, event_id, agenda_session_id, youtube_video_id').eq('id', videoId).single()
  if (!v) throw new Error('Video not found.')
  const eventId = v.event_id as string
  let q = supabaseAdmin.from('session_video_shorts').select('id, title, captions, speaker_id').eq('session_video_id', videoId).order('rank')
  if (shortIds?.length) q = q.in('id', shortIds)
  const { data: rows } = await q
  if (!rows?.length) return 0
  const [{ data: ev }, { data: st }, { data: ses }, speakers, ref, rules] = await Promise.all([
    supabaseAdmin.from('events').select('name, public_name').eq('id', eventId).single(),
    supabaseAdmin.from('event_thumbnail_settings').select('shorts_config').eq('event_id', eventId).maybeSingle(),
    v.agenda_session_id ? supabaseAdmin.from('event_agenda_sessions').select('title').eq('id', v.agenda_session_id).single() : Promise.resolve({ data: null }),
    v.agenda_session_id ? sessionSpeakers(eventId, v.agenda_session_id as string) : Promise.resolve([]),
    referenceForTools({ kind: 'event', id: eventId }),
    resolveEffectiveRules(eventId, 'social').catch(() => [] as ValidationRule[]),
  ])
  const guidance = mergeShortsConfig(st?.shorts_config).guidance.trim()
  const eventName = (ev?.public_name as string | null) || (ev?.name as string | null) || ''
  const speakerList = speakers.map(s => `- ${s.name}${s.moderator ? ' (Moderator)' : ''}${s.title ? `, ${s.title}` : ''}${s.company ? `, ${s.company}` : ''}`).join('\n') || '(none recorded)'
  const clips = rows.map((r, i) => {
    const lines = (r.captions as CapLine[]).filter(l => l.part === 'main').map(lineText).join(' ')
    const main = speakers.find(s => s.id === r.speaker_id)
    return { n: i, id: r.id as string, title: r.title as string, main: main?.name ?? null, text: lines.slice(0, 6000) }
  })

  const base = `You write the post description for short video clips cut from ONE recorded conference session, for Trescon, an event organiser. The description is the text posted with the clip on social media (LinkedIn, Instagram, YouTube Shorts).

EVENT: ${eventName}
SESSION: ${String(ses?.title ?? '')}
SPEAKERS (from the records: the only names, titles and companies you may use):
${speakerList}

REFERENCE DOCUMENTS (voice, positioning and rules; follow them):
${ref.docBlock || '(none)'}
${ref.noteBlock}
${guidance ? `\nEDITORIAL GUIDANCE (from the Shorts template; it applies to the descriptions too):\n${guidance}\n` : ''}
CLIPS (title, main speaker, and exactly what is said in the clip):
${clips.map(c => `#${c.n} TITLE: ${c.title}\nMAIN SPEAKER: ${c.main ?? '(see the words)'}\nWORDS: ${c.text}`).join('\n\n')}

Return JSON only: {"clips":[{"n":0,"description":"...","comment":"..."}]}
RULES for each description
- 2 or 3 short sentences, 220 to 420 characters in all. Open with what makes the clip worth watching, then say who is speaking and where.
- Name the main speaker with their title and company exactly as in the SPEAKERS list, and name the event exactly as "${eventName}" (never shortened, never without the year).
- Only what is actually said in the clip: no claims, numbers or conclusions the speaker did not make. Attribute opinions to the speaker.
- NO EVENT FIGURES: no attendee, speaker, session, country, partner or exhibitor counts, no deals or reach. Numbers the speaker gives about their topic are fine.
- "comment" is the first comment pinned under the YouTube Short: ONE short line (under 140 characters), ideally a question to the viewer about the clip's topic, that makes them want to watch the full session. Do NOT write any link or URL (it is added for you), do not name the event, no claims or numbers. Same voice and rules as the description.
- No em dashes, no emojis, no hashtags, no clickbait, no filler such as "excited to share" or "don't miss". Plain, specific language.`

  const model = new GoogleGenerativeAI(key).getGenerativeModel({ model: GEMINI_PRO_MODEL, generationConfig: { maxOutputTokens: 8192, temperature: 0.4, responseMimeType: 'application/json' } })
  const problemsOf = (d: string): string[] => {
    const out: string[] = []
    if (d.length < 120) out.push('It is too short: write 2 or 3 sentences.')
    if (d.length > 520) out.push('It is too long: keep it under 420 characters.')
    if (/—/.test(d)) out.push('It uses an em dash. Use a comma or a full stop.')
    if (/#\w/.test(d)) out.push('It has hashtags. Remove them.')
    if (eventName && shortNameHits(d, eventName)) out.push(`The event is named without its year: write "${eventName}".`)
    const figs = eventFigureHits(d); if (figs.length) out.push(`It states event figures (${figs.join('; ')}). Remove them.`)
    for (const f of errorsOf(validateText(d, rules)).slice(0, 4)) out.push(`It breaks a rule: ${f.message} Found: "${f.match}".${f.suggested_fix ? ` Use: ${f.suggested_fix}.` : ''}`)
    return out
  }
  const comments = new Map<number, string>()
  const read = (raw: string): Map<number, string> => {
    const m = raw.match(/\{[\s\S]*\}/); if (!m) return new Map()
    const j = JSON.parse(m[0]) as { clips?: Array<{ n?: number; description?: string; comment?: string }> }
    for (const c of j.clips ?? []) if (typeof c.n === 'number' && typeof c.comment === 'string' && c.comment.trim()) comments.set(c.n, c.comment.trim())
    return new Map((j.clips ?? []).filter(c => typeof c.n === 'number' && typeof c.description === 'string' && c.description.trim()).map(c => [c.n as number, (c.description as string).trim()]))
  }

  let got = new Map<number, string>()
  try { got = read((await model.generateContent(base)).response.text()) } catch { got = new Map() }
  // one rewrite for the clips that are missing or have problems, with the problems named
  const redo = clips.map(c => ({ c, d: got.get(c.n), p: got.has(c.n) ? problemsOf(got.get(c.n)!) : ['It is missing.'] })).filter(x => x.p.length)
  if (redo.length) {
    await log(`Descriptions: rewriting ${redo.length} with the problems named`)
    const fix = `\n\nFIX THESE DESCRIPTIONS FROM YOUR LAST ATTEMPT (return only these clips):\n${redo.map(x => `#${x.c.n}: ${x.d ? `"${x.d}"` : '(missing)'}\nProblems: ${x.p.join(' ')}`).join('\n')}`
    try { for (const [n, d] of read((await model.generateContent(base + fix)).response.text())) got.set(n, d) } catch { /* keep the first attempt */ }
  }

  const fullUrl = v.youtube_video_id ? youtubeWatchUrl(v.youtube_video_id as string) : null
  let written = 0
  for (const c of clips) {
    const d = got.get(c.n); if (!d) continue
    // a title is only replaced when it breaks one of the event's rules
    const patch: Record<string, unknown> = { summary: d.replace(/\s*—\s*/g, ', ').slice(0, 1000), updated_at: new Date().toISOString() }
    const line = (comments.get(c.n) ?? '').replace(/\s*—\s*/g, ', ').replace(/#\w+/g, '').replace(/https?:\/\/\S+/g, '').trim().slice(0, 200)
    if (line) patch.first_comment = fullUrl ? `${line}\nWatch the full session: ${fullUrl}` : line
    const titleErrs = errorsOf(validateText(c.title, rules))
    if (titleErrs.length) {
      let t = c.title
      for (const f of titleErrs) if (f.suggested_fix && f.match) t = t.split(f.match).join(f.suggested_fix)
      if (t !== c.title) patch.title = t.slice(0, 120)
    }
    await supabaseAdmin.from('session_video_shorts').update(patch).eq('id', c.id)
    written++
  }
  await log(`Descriptions written for ${written} of ${clips.length} clips`)
  return written
}
