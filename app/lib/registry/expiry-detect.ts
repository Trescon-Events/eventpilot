import { getGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'

/* Reads the expiry date straight from the platform for the tokens EventPilot holds itself (stored encrypted in the database), so those dates
   never depend on someone typing them. Read-only calls; the token value is never logged or returned. Returns YYYY-MM-DD, or null when the platform
   says it does not expire / does not tell us. Everything else is entered by hand on Keys & Credentials. */
const GH: Record<string, string> = { 'signals-github-trescon': GLOBAL_SECRET_IDS.githubFixTokenTrescon, 'signals-github-difc': GLOBAL_SECRET_IDS.githubFixTokenDifc }
const CF: Record<string, string> = { 'signals-cloudflare-trescon': GLOBAL_SECRET_IDS.cloudflareRedirectTokenTrescon, 'signals-cloudflare-difc': GLOBAL_SECRET_IDS.cloudflareRedirectTokenDifc }
export const AUTO_IDS = [...Object.keys(GH), ...Object.keys(CF)]

export function parseGithubExpiry(header: string | null): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec((header ?? '').trim()); return m ? m[1] : null
}

export async function detectExpiry(id: string): Promise<{ ok: boolean; expiresOn: string | null; detail: string }> {
  try {
    if (GH[id]) {
      const t = await getGlobalSecret(GH[id]); if (!t) return { ok: false, expiresOn: null, detail: 'No token saved.' }
      const r = await fetch('https://api.github.com/rate_limit', { headers: { Authorization: `Bearer ${t}`, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) })
      if (r.status === 401) return { ok: false, expiresOn: null, detail: 'GitHub says the token is invalid or already expired.' }
      return { ok: true, expiresOn: parseGithubExpiry(r.headers.get('github-authentication-token-expiration')), detail: 'Read from GitHub.' }
    }
    if (CF[id]) {
      const t = await getGlobalSecret(CF[id]); if (!t) return { ok: false, expiresOn: null, detail: 'No token saved.' }
      const r = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(15_000) })
      const j = await r.json().catch(() => ({})) as { success?: boolean; result?: { expires_on?: string | null } }
      if (!j.success) return { ok: false, expiresOn: null, detail: 'Cloudflare says the token is invalid or expired.' }
      return { ok: true, expiresOn: j.result?.expires_on ? j.result.expires_on.slice(0, 10) : null, detail: 'Read from Cloudflare.' }
    }
  } catch (e) { return { ok: false, expiresOn: null, detail: e instanceof Error ? e.message : 'Check failed.' } }
  return { ok: false, expiresOn: null, detail: 'Not detectable.' }
}
