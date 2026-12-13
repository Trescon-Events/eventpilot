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
  const g = await getEventGuidelines(eventId)
  if (!g) return null
  const { data: site } = await supabaseAdmin.from('event_sites').select('*').eq('event_id', eventId).maybeSingle()
  const fallbackId = (site as { guidelines_fallback_event_id?: string | null } | null)?.guidelines_fallback_event_id ?? null
  let src: EventGuidelines = g, srcId = eventId, usedFallback = false
  const hasOwn = g.sections.some(s => s.source === 'event')
  if (!hasOwn && fallbackId) {
    const f = await getEventGuidelines(fallbackId)
    if (f && f.sections.length) { src = f; srcId = fallbackId; usedFallback = true }
  }
  const [social, longForm, figures] = await Promise.all([resolveEffectiveRules(srcId, 'social'), resolveEffectiveRules(srcId, 'long_form'), figuresContextFor(eventId)])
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

export type FieldKind = 'page_title' | 'page_description'
const LIMIT: Record<FieldKind, number> = { page_title: 60, page_description: 155 }

export async function generateOptions(guard: Guard, o: { kind: FieldKind; path: string; current: string; pageText: string; brandSuffix: string; instruction?: string }): Promise<{ text: string; findings: ValidationFinding[]; unapprovedNumbers: string[] }[]> {
  const limit = LIMIT[o.kind]
  const what = o.kind === 'page_title' ? `the page TITLE (what Google shows as the blue headline). At most ${limit} characters INCLUDING the ending.${o.brandSuffix ? ` End it with exactly "${o.brandSuffix}" (except the home page).` : ''}` : `the page META DESCRIPTION (the grey text under the title in Google). 120–${limit} characters. A clear, specific summary; no hype.`
  const base = [
    `You write search-result text for the website of "${guard.eventName}".`,
    `Write ${what} Give THREE different options.`,
    'Follow the event guidelines, the validation rules and the statistics rule below. Use only facts that appear in the guidelines, the event facts or the page text; never invent dates, venues, numbers, names or claims.',
    `EVENT GUIDELINES:\n${guard.guidelinesText || '(none available: write plainly and factually)'}`,
    guard.figures.block, guard.figures.rule,
    `EVENT NAME: when you name the event write it exactly as "${guard.eventName}" (a short reference such as "the Summit" is fine).`,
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
