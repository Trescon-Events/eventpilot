// What a contact needs before HubSpot (PRD 5.1), and the plain words for what is missing. Pure.
import type { Person } from './engine'
import { domainOf, linkedinKey, isEncodedLinkedin } from './normalize'

export const REASONS: Record<string, string> = {
  link: 'The LinkedIn link could not be turned into a normal one',
  not_found: 'Nobody was found with these details',
  name: 'First or last name is missing',
  email: 'No usable email was found',
  email_unknown: 'The email could not be confirmed yet',
  job_title: 'Job title is missing',
  company: 'Company name is missing',
  website: 'Company website was not found',
  country: 'Country is missing',
  linkedin: 'LinkedIn profile link is missing',
  category: 'Company category (L2) is missing',
  category_check: 'The category is a guess. Check it',
  job_change: 'HubSpot has this LinkedIn profile with another email. Possible job change',
  company_match: 'HubSpot has another company at this website',
  error: 'Something went wrong. Try again',
}

export function missing(p: Person, l2: string[], l2Guess = false): string[] {
  const out: string[] = []
  if (!p.firstName || !p.lastName) out.push('name')
  if (!p.email) out.push('email'); else if (p.email.status !== 'good' && p.email.status !== 'risky') out.push('email_unknown')
  if (!p.jobTitle) out.push('job_title')
  if (!p.company?.name) out.push('company')
  else if (!domainOf(p.company.domain ?? p.company.website)) out.push('website')
  if (!p.country) out.push('country')
  if (!linkedinKey(p.linkedinUrl) || isEncodedLinkedin(p.linkedinUrl)) out.push('linkedin')
  if (!l2.length) out.push(l2Guess ? 'category_check' : 'category')
  return out
}

/** The company's categories that matter for this request: the ones asked for, or all of them when none match. */
export const relevantL2 = (company: string[], wanted: string[]) => { const hit = company.filter(c => wanted.includes(c)); return hit.length ? hit : company }
