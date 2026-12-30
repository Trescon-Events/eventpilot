import { supabaseAdmin } from '@/app/lib/supabase'
import { encryptToken, decryptToken } from '@/app/lib/security/token-crypto'

/* Global Integration Secrets (2026-09-21) — see supabase/
   global_integration_secrets_migration.sql for the full design/reasoning.
   A small, fixed set of global (cross-event) credentials, each keyed by a
   known id string. Callers that read these are expected to still fall back
   to their own env var (e.g. process.env.HUBSPOT_CRM_SERVICE_KEY) when
   nothing's stored here yet — this is an alternative source, not a
   replacement that breaks local dev/.env.local. */

export const GLOBAL_SECRET_IDS = {
  hubspotCrmServiceKey: 'hubspot_crm_service_key',
  hubspotDfsSummaryKey: 'hubspot_dfs_summary_key',   // read-only contacts key for the Website Admin daily summary
  youtubeOauthClientId: 'youtube_oauth_client_id',
  youtubeOauthClientSecret: 'youtube_oauth_client_secret',
  googleAdsOauthClientId: 'google_ads_oauth_client_id',          // OAuth client in Cloud project dfs-daily-summary (where Google Ads API access is granted)
  googleAdsOauthClientSecret: 'google_ads_oauth_client_secret',
  googleAdsRefreshToken: 'google_ads_refresh_token',            // read-only (adwords scope) grant by digital@tresconglobal.com
  hubspotSocialClientId: 'hubspot_social_client_id',
  hubspotSocialClientSecret: 'hubspot_social_client_secret',
  cloudflareRedirectTokenTrescon: 'cloudflare_redirect_token_trescon',   // Signals: Single Redirects edit + Zone read on the Trescon account (no DNS)
  githubFixTokenTrescon: 'github_fix_token_trescon',   // Signals: Contents + Pull requests write on the Trescon-Events GitHub org
  githubFixTokenDifc: 'github_fix_token_difc',         // same, on the DIFC-Innovation-Hub-Events GitHub org
  cloudflareRedirectTokenDifc: 'cloudflare_redirect_token_difc',         // same, on the DIFC IH Events account
  cloudflarePagesReadTrescon: 'cloudflare_pages_read_trescon',           // Websites > Post-event: Cloudflare Pages read on the Trescon account (finds the permanent address of a published version)
} as const

export async function getGlobalSecret(id: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from('global_integration_secrets').select('encrypted_value').eq('id', id).maybeSingle()
  if (!data?.encrypted_value) return null
  try {
    return decryptToken(data.encrypted_value)
  } catch (e) {
    console.error(`Could not decrypt global secret "${id}":`, e)
    return null
  }
}

export type GlobalSecretStatus = { configured: boolean; label: string | null; updatedAt: string | null; updatedByName: string | null }

export async function getGlobalSecretStatus(id: string): Promise<GlobalSecretStatus> {
  const { data } = await supabaseAdmin
    .from('global_integration_secrets')
    .select('label, updated_at, updated_by:staff_members(name)')
    .eq('id', id)
    .maybeSingle()
  if (!data) return { configured: false, label: null, updatedAt: null, updatedByName: null }
  const updatedBy = Array.isArray(data.updated_by) ? data.updated_by[0] : data.updated_by
  return { configured: true, label: data.label, updatedAt: data.updated_at, updatedByName: (updatedBy as { name: string } | null)?.name ?? null }
}

export async function setGlobalSecret(id: string, label: string, plaintext: string, updatedBy: string | null): Promise<void> {
  await supabaseAdmin.from('global_integration_secrets').upsert({
    id, label, encrypted_value: encryptToken(plaintext), updated_at: new Date().toISOString(), updated_by: updatedBy,
  })
}
