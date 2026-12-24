'use client'
import { useEffect, useState } from 'react'
import type { Level } from './access'

/** The signed-in person's Email Senders level (null while loading). Used only to hide controls; the server enforces. */
export function useLevel(module: 'email-senders' | 'domains' = 'email-senders'): Level | null {
  const [level, setLevel] = useState<Level | null>(null)
  useEffect(() => { fetch(`/api/marketing/email-senders/me${module === 'domains' ? '?m=domains' : ''}`).then(r => r.json()).then(d => setLevel(d.level ?? null)).catch(() => {}) }, [module])
  return level
}
