'use client'
import { useEffect, useState } from 'react'

export type Overview = {
  role: 'admin' | 'approver' | 'editor'; title: string | null
  site: null | { live_url: string | null; repo_url: string | null; preview_url: string | null; hosting_provider: string | null; commissioning_state: string | null }
  connections: { provider: string; status: string; property_ref: string | null; last_verified_at: string | null; last_error: string | null }[]
  health: { check_key: string; status: string; detail: string; checked_at: string }[]
  waiting: { kind: string; created_at: string }[]; approvers: number; told?: number | null; lastChange: { action: string; actor_name: string | null; created_at: string } | null
  seriesHome?: boolean; cookieBanner?: boolean | null   // the page of a series; the shared cookie banner (null = this website has none)
  alertsWaiting?: boolean   // the traffic alerts can start, and nobody has decided yet
  setup?: { by: string | null } | null; canSetUp?: boolean   // a guided setup that is not finished; canSetUp = this website is set up on the "Set up a website" page
  changes?: number   // changes on the website that still need a person
  forms?: { checked: boolean; fix: number } | null   // websites of a series only
}
export function useOverview(eventId: string): { ov: Overview | null; err: string } {
  const [ov, setOv] = useState<Overview | null>(null); const [err, setErr] = useState('')
  useEffect(() => {
    let alive = true
    fetch(`/api/events/website-admin/overview?event_id=${eventId}`).then(r => r.json()).then(d => { if (!alive) return; if (d.error) setErr(d.error); else setOv(d) }).catch(() => { if (alive) setErr('Could not load. Reload the page to try again.') })
    return () => { alive = false }
  }, [eventId])
  return { ov, err }
}
