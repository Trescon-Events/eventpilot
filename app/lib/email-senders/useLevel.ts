'use client'
import { useEffect, useState } from 'react'
import type { Level } from './access'

/** The signed-in person's Email Senders level (null while loading). Used only to hide controls; the server enforces. */
export function useLevel(): Level | null {
  const [level, setLevel] = useState<Level | null>(null)
  useEffect(() => { fetch('/api/marketing/email-senders/me').then(r => r.json()).then(d => setLevel(d.level ?? null)).catch(() => {}) }, [])
  return level
}
