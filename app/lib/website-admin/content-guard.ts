import { GoogleGenerativeAI } from '@google/generative-ai'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getEventGuidelines, renderGuidelinesMarkdown, type EventGuidelines } from '@/app/lib/content/guidelines-api'
import { resolveEffectiveRules } from '@/app/lib/content/resolve-validation-rules'
import { validateText, type ValidationFinding, type ValidationRule, type Surface } from '@/app/lib/content/validate'
import { figuresContextFor, unapprovedIn, type FiguresContext } from '@/app/lib/content/figures-context'
import { GEMINI_FLASH_MODEL } from '@/app/lib/ai/models'

/* Content guard for the website: every piece of website text (page titles, descriptions, later banners and roster text) is written and checked against the event's reference docs
   (style guide, messaging, production pack), its validation rules and its approved figures: the same sources the press-release and announcement generators use.
   Rule breaches are WARNINGS here (Madhu 2026-12-13: warn, never block). While an event has no reference docs of its own, the site's `guidelines_fallback_event_id`
   (DFS 2027 -> DFS 2026) supplies them, and the UI says so. */

let _gemini: GoogleGenerativeAI | null = null
const gemini = () => (_gemini ??= new GoogleGenerativeAI(process.env.GEMINI_API_KEY!))

export type Guard = {
  eventId: string; eventName: string
  guidelinesText: string; guidelinesVersion: number; sourceEventName: string | null
  usedFallback: boolean; noDocs: boolean
  rules: Record<Surface, ValidationRule[]>
  figures: FiguresContext
}

export async function loadGuard(eventId: string): Promise<Guard | null> {
  // eventId is the site's permanent anchor; the reference documents, rules and figures come from the edition the site currently serves (event_sites.current_event_id), never a concluded one.
  const { data: site } = await supabaseAdmin.from('event_sites').select('*').eq('event_id', eventId).maybeSingle()
  const currentId = (site as { current_event_id?: string | null } | null)?.current_event_id ?? eventId
  const g = await getEventGuidelines(currentId)
  if (!g) return null
  const fallbackId = (site as { guidelines_fallback_event_id?: string | null } | null)?.guidelines_fallback_event_id ?? null
  let src: EventGuidelines = g, srcId = currentId, usedFallback = false
  const hasOwn = g.sections.some(s => s.source === 'event')
  if (!hasOwn && fallbackId) {
    const f = await getEventGuidelines(fallbackId)
    if (f && f.sections.length) { src = f; srcId = fallbackId; usedFallback = true }
  }
  const [social, longForm, figures] = await Promise.all([resolveEffectiveRules(srcId, 'social'), resolveEffectiveRules(srcId, 'long_form'), figuresContextFor(currentId)])
  return {
    eventId, eventName: g.event.name ?? 'the event',
    guidelinesText: src.sections.length ? renderGuidelinesMarkdown(src, ['style_guide', 'messaging', 'production_pack']) : '',
    guidelinesVersion: src.document_version, sourceEventName: usedFallback ? src.event.name : null,
    usedFallback, noDocs: src.sections.length === 0,
    rules: { social, long_form: longForm }, figures,
  }
}

export type Checked = { findings: ValidationFinding[]; unapprovedNumbers: string[] }
export function checkWith(guard: Guard, text: string, surface: Surface = 'social'): Checked {
  return { findings: validateText(text, guard.rules[surface]), unapprovedNumbers: unapprovedIn(text, guard.figures) }
}

/* STEP 1 of writing any page text: study the page. What kind of page is it, what is it for, who reads it, what would someone search to find it? The writer then works from that
   understanding plus the reference docs, never from the raw text alone. */
export type PageAnalysis = { page_type: string; purpose: string; audience: string; primary_topic: string; search_intent: string; key_terms: string[]; notes: string }

export async function analyzePage(guard: Guard, o: { path: string; current: { title: string; description: string }; pageText: string }): Promise<PageAnalysis> {
  const model = gemini().getGenerativeModel({ model: GEMINI_FLASH_MODEL })
  const prompt = [
    `You are studying one page of the website of "${guard.eventName}" before search-result text is written for it.`,
    'Read the page and decide what it IS. Use ONLY what the page says; do not guess.',
    `PAGE ADDRESS: ${o.path}\nCURRENT TITLE: ${o.current.title || '(none)'}\nCURRENT DESCRIPTION: ${o.current.description || '(none)'}\nPAGE TEXT:\n${o.pageText.slice(0, 6000) || '(the page text could not be read: rely on the address and current title)'}`,
    'Return ONLY valid JSON, no markdown:',
    '{"page_type":"one of: home | speakers roster | agenda | sponsors/partners roster | exhibitors | registration or enquiry form | application form | news article | blog index | past edition archive | about | legal/policy | other (say what)",',
    '"purpose":"what the page is for, one sentence","audience":"who reads it","primary_topic":"the one thing the page is about","search_intent":"what a person would type or ask to find this page, in one line",',
    '"key_terms":["3-6 words/phrases that genuinely appear on the page and matter"],"notes":"anything that matters for wording, e.g. the page lists named people, is a closed form, is about a past edition"}',
  ].join('\n\n')
  try {
    const r = await model.generateContent([{ text: prompt }])
    const m = r.response.text().match(/\{[\s\S]*\}/)
    const j = m ? JSON.parse(m[0]) as Partial<PageAnalysis> : {}
    const str = (x: unknown) => (typeof x === 'string' ? x.trim().slice(0, 300) : '')
    return { page_type: str(j.page_type) || 'other', purpose: str(j.purpose), audience: str(j.audience), primary_topic: str(j.primary_topic), search_intent: str(j.search_intent), key_terms: Array.isArray(j.key_terms) ? j.key_terms.map(x => str(x)).filter(Boolean).slice(0, 6) : [], notes: str(j.notes) }
  } catch { return { page_type: 'other', purpose: '', audience: '', primary_topic: '', search_intent: '', key_terms: [], notes: '' } }
}

/* STEP 2 input: the SEO / AEO playbook. THE EXTENSION POINT for the future SEO management system: when it exists, it supplies the current best practice (search and answer-engine
   guidance, what performs, what to avoid) here, per field, and every title and description generator picks it up with no other change. Until then: a short, conservative default. */
export const SEO_PLAYBOOK_VERSION = 'default-1'
export function seoPlaybook(kind: 'page_title' | 'page_description'): string {
  const common = ['Lead with what the page actually offers; put the most important words first.', 'Match the page honestly: never promise what the page does not contain.', 'Write for a person scanning results, in plain words, no hype, no keyword stuffing.', 'Make it answer-friendly: a clear, self-contained statement an answer engine could quote.']
  const own = kind === 'page_title' ? ['One primary topic per title; include the event name where it fits naturally.', 'Aim for 50–60 characters so it is not cut off.'] : ['Say what the visitor can do or learn here, and for whom.', 'Aim for 140–155 characters; a short call to action is fine if the page supports it.']
  return [...common, ...own].map(x => `- ${x}`).join('\n')
}

export type FieldKind = 'page_title' | 'page_description'
const LIMIT: Record<FieldKind, number> = { page_title: 60, page_description: 155 }

export async function generateOptions(guard: Guard, o: { kind: FieldKind; path: string; current: string; pageText: string; brandSuffix: string; instruction?: string; analysis?: PageAnalysis }): Promise<{ text: string; findings: ValidationFinding[]; unapprovedNumbers: string[] }[]> {
  const limit = LIMIT[o.kind]
  const what = o.kind === 'page_title' ? `the page TITLE (what Google shows as the blue headline). At most ${limit} characters INCLUDING the ending.${o.brandSuffix ? ` End it with exactly "${o.brandSuffix}" (except the home page).` : ''}` : `the page META DESCRIPTION (the grey text under the title in Google). 120–${limit} characters. A clear, specific summary; no hype.`
  const base = [
    `You write search-result text for the website of "${guard.eventName}".`,
    `Write ${what} Give THREE different options.`,
    'Follow the event guidelines, the validation rules and the statistics rule below. Use only facts that appear in the guidelines, the event facts or the page text; never invent dates, venues, numbers, names or claims.',
    `EVENT GUIDELINES:\n${guard.guidelinesText || '(none available: write plainly and factually)'}`,
    guard.figures.block, guard.figures.rule,
    `EVENT NAME: when you name the event write it exactly as "${guard.eventName}" (a short reference such as "the Summit" is fine).`,
    o.analysis ? `WHAT THIS PAGE IS (studied first; write for exactly this page):\n- Type: ${o.analysis.page_type}\n- Purpose: ${o.analysis.purpose}\n- Audience: ${o.analysis.audience}\n- Main topic: ${o.analysis.primary_topic}\n- What people search to find it: ${o.analysis.search_intent}\n- Terms that really appear on the page: ${o.analysis.key_terms.join(', ')}\n- Notes: ${o.analysis.notes}` : '',
    `SEO / ANSWER-ENGINE PLAYBOOK (${SEO_PLAYBOOK_VERSION}):\n${seoPlaybook(o.kind)}`,
    `PAGE: ${o.path}\nCURRENT ${o.kind === 'page_title' ? 'TITLE' : 'DESCRIPTION'}: ${o.current || '(none)'}\nPAGE TEXT (for context):\n${o.pageText.slice(0, 4000)}`,
    o.instruction ? `SPECIFIC INSTRUCTION: ${o.instruction}` : '',
    'Return ONLY valid JSON, no markdown: {"options":["...","...","..."]}',
  ].filter(Boolean).join('\n\n')
  const model = gemini().getGenerativeModel({ model: GEMINI_FLASH_MODEL })
  const ask = async (prompt: string): Promise<string[]> => {
    const r = await model.generateContent([{ text: prompt }])
    const m = r.response.text().match(/\{[\s\S]*\}/)
    const arr = m ? (JSON.parse(m[0]).options as unknown) : []
    return Array.isArray(arr) ? arr.map(x => String(x).replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 3) : []
  }
  let options = await ask(base)
  const errors = (t: string) => checkWith(guard, t).findings.filter(f => f.severity === 'error')
  // One rewrite for options that break an error-level rule, the same way the other generators do.
  const bad = options.filter(t => errors(t).length)
  if (bad.length) {
    const feedback = bad.map(t => `- "${t}" breaks: ${errors(t).map(f => `${f.message} (found "${f.match}"${f.suggested_fix ? `, use ${f.suggested_fix}` : ''})`).join('; ')}`).join('\n')
    const fixed = await ask(`${base}\n\nThese earlier options broke the rules; give three NEW options that do not:\n${feedback}`).catch(() => [])
    if (fixed.length) options = [...options.filter(t => !bad.includes(t)), ...fixed].slice(0, 3)
  }
  return options.map(text => ({ text, ...checkWith(guard, text) }))
}
