import { supabaseAdmin } from '@/app/lib/supabase'

/* Creates a domain's onboarding record (one row in email_tasks, kind 'domain_onboarding'). Kept free of the DNS code so the task sync can call it without an import cycle. */
export const onboardingKey = (domainId: string) => `onboarding:${domainId}`
export async function ensureOnboarding(domainId: string, domain: string): Promise<string | null> {
  const { data: ex } = await supabaseAdmin.from('email_tasks').select('id').eq('dedupe_key', onboardingKey(domainId)).maybeSingle()
  if (ex) return ex.id
  const { data } = await supabaseAdmin.from('email_tasks').insert({ kind: 'domain_onboarding', dedupe_key: onboardingKey(domainId), domain_id: domainId, title: `Onboard ${domain}`, summary: 'Set the domain up step by step. EventPilot does what it can and shows what is left for a person.', steps: [], progress: {} }).select('id').single()
  return data?.id ?? null
}
