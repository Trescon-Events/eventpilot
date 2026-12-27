import { GoogleGenerativeAI } from '@google/generative-ai'
import { GEMINI_FLASH_MODEL } from '@/app/lib/ai/models'
import { COPY_GENERATION_CONFIG, generateCopy } from '@/app/lib/ai/gemini-call'
import { SECTIONS, type Classified, type MailInput, type SectionKey } from './types'

/* Classifier step 2: unknown senders go to Gemini Flash (already integrated; the cheapest option that does the job).
   The AI may only say what section a notice belongs to, whether a person has to act, and summarise it. It can never pick
   level 1 or 2: automatic actions belong to named playbooks that rules unlock. Input is cut to 3,000 characters and discarded after. */

const MAX_INPUT = 3000

export type AiVerdict = { relevant: boolean; section: SectionKey; needs_human: boolean; title: string; summary: string; site_domain: string | null; deadline: string | null; vendor: string }

export function parseVerdict(raw: string): AiVerdict | null {
  let j: Record<string, unknown>
  try { j = JSON.parse(raw.replace(/^```(?:json)?|```$/g, '').trim()) } catch { return null }
  const section = SECTIONS.find(s => s.key === j.section)?.key
  if (typeof j.relevant !== 'boolean' || !section || typeof j.title !== 'string') return null
  const deadline = typeof j.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.deadline) ? j.deadline : null
  const site = typeof j.site_domain === 'string' && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(j.site_domain) ? j.site_domain.toLowerCase() : null
  return { relevant: j.relevant, section, needs_human: j.needs_human === true, title: j.title.slice(0, 160), summary: String(j.summary ?? '').slice(0, 400), site_domain: site, deadline, vendor: String(j.vendor ?? 'unknown').toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 40) }
}

export function toClassified(v: AiVerdict): Classified {
  return { source: v.vendor, kind: v.needs_human ? 'ai_needs_human' : 'ai_info', section: v.section, title: v.title, summary: v.summary, facts: { classified_by: 'ai' }, site_domain: v.site_domain, deadline: v.deadline }
}

export async function classifyWithAi(mail: MailInput): Promise<Classified | null> {
  if (!process.env.GEMINI_API_KEY) return null
  const prompt = `You triage automatic notice emails (Google, Cloudflare, GitHub, HubSpot, hosting, domains, billing) for an events company's platform team.
Decide if this email is an automated vendor/system notice about an account, site, service, bill or policy ("relevant"). Newsletters, sales pitches, and human-written mail are NOT relevant.
Sections: ${SECTIONS.map(s => `${s.key} (${s.label})`).join(', ')}.
"needs_human" is true only if a person must do something (pay, fix, approve, accept terms, renew, respond), not for pure information.
Return JSON only: {"relevant":bool,"vendor":"snake_case vendor name","section":"<key>","needs_human":bool,"title":"max 120 chars, plain English","summary":"1-2 sentences: what it is and what to do","site_domain":"domain mentioned or null","deadline":"YYYY-MM-DD or null"}.
From: ${mail.from}
Subject: ${mail.subject}
Text: ${mail.text.replace(/\s+/g, ' ').slice(0, MAX_INPUT)}`
  const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({ model: GEMINI_FLASH_MODEL, generationConfig: COPY_GENERATION_CONFIG })
  const v = parseVerdict(await generateCopy(model, prompt, 'signals-classify'))
  return v && v.relevant ? toClassified(v) : null
}
