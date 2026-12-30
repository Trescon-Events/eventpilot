'use client'
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'

export type SiteListRow = { anchorId: string; siteUrl: string | null; title: string; role: string; archived: boolean; series: string | null; currentEventName: string | null; currentEventDate: string | null; waiting: number; failing: string[]; toArchive: boolean; seriesHome: boolean }
export type SiteList = { sites: SiteListRow[]; setupWaiting: number; canSetUp: boolean }

/** The websites this person may open, with what needs a person. Loaded again when they move between pages, so a finished item disappears straight away. */
export function useSites(): { data: SiteList | null; err: string } {
  const [data, setData] = useState<SiteList | null>(null); const [err, setErr] = useState('')
  const path = usePathname()
  useEffect(() => {
    let alive = true
    fetch('/api/events/website-admin/sites').then(r => r.json()).then(d => { if (!alive) return; if (d.error) setErr(d.error); else { setErr(''); setData(d) } }).catch(() => { if (alive) setErr('Could not load. Reload the page to try again.') })
    return () => { alive = false }
  }, [path])
  return { data, err }
}
