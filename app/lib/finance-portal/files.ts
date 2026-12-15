/* What files the Finance Portal accepts (shared by request attachments and proof of payment). */
export const MAX_BYTES = 15 * 1024 * 1024
export const MIME = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic', 'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'message/rfc822'])
export const safeName = (n: string) => n.normalize('NFKD').replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '_').slice(-80) || 'file'
