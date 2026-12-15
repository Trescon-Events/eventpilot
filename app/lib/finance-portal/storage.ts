/*
  Where Finance Portal files (invoices, quotes, receipts, proof of payment) are kept. Always PRIVATE, never a public link.

  LIVE: Azure Blob Storage in UAE North (app/lib/storage/azure-blob.ts), the same private account the platform uses for sensitive
  documents (Madhu's decision of 26 Sep 2026: stored in the UAE, not in Supabase, which has no Middle East region).
  SANDBOX / TEST PROJECT ONLY: when Azure is not configured AND sandbox mode is on (a separate test database, fake data), files go to a
  private Supabase Storage bucket `fp-docs` in the test project, so a developer can test uploads without any live key.
  The fallback can never run against the live database or live site (sandboxStatus refuses both), so real documents never land in Supabase.
*/
import { supabaseAdmin } from '@/app/lib/supabase'
import { azureConfigured, azureUpload, azureDownload, azureDelete } from '@/app/lib/storage/azure-blob'
import { sandboxStatus } from '@/app/lib/access/sandbox'

const BUCKET = 'fp-docs'
const useAzure = () => azureConfigured()
const useSandbox = () => !azureConfigured() && sandboxStatus().on

/** Can files be stored on this server at all? */
export const fpStorageReady = () => useAzure() || useSandbox()

async function ensureBucket(): Promise<void> {
  const { error } = await supabaseAdmin.storage.createBucket(BUCKET, { public: false })
  if (error && !/already exists|duplicate/i.test(error.message)) throw new Error(`Could not prepare test file storage: ${error.message}`)
}

export async function fpUpload(path: string, body: Uint8Array, contentType: string): Promise<void> {
  if (useAzure()) return azureUpload('docs', path, body, contentType)
  if (!useSandbox()) throw new Error('File storage is not set up on this server')
  await ensureBucket()
  const { error } = await supabaseAdmin.storage.from(BUCKET).upload(path, body, { contentType, upsert: false })
  if (error) throw new Error(`Test file storage upload failed: ${error.message}`)
}

export async function fpDownload(path: string): Promise<Uint8Array | null> {
  if (useAzure()) return azureDownload('docs', path)
  if (!useSandbox()) throw new Error('File storage is not set up on this server')
  const { data, error } = await supabaseAdmin.storage.from(BUCKET).download(path)
  if (error || !data) return null
  return new Uint8Array(await data.arrayBuffer())
}

export async function fpDelete(path: string): Promise<void> {
  if (useAzure()) return azureDelete('docs', path)
  if (!useSandbox()) return
  await supabaseAdmin.storage.from(BUCKET).remove([path])
}
