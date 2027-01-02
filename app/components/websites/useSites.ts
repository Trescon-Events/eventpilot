'use client'
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'

export type SiteListRow = { anchorId: string; siteUrl: string | null; title: string; role: string; archived: boolean; series: string | null; currentEventName: string | null; currentEventDate: string | null; waiting: number; failing: string[]; toArchive: boolean; seriesHome: boolean; edition: { series: string; country: string } | null; setup: { by: string | null; hidden: boolean } | null }   // edition = added on "Set up a website"; setup = not finished yet, hidden = not in the daily checks and emails so far
export type SiteList = { sites: SiteListRow[]; setupWaiting: number; canSetUp: boolean }

/** The websites this person may open, with what needs a person. Loaded again when they move between pages, so a finished item disappears straight away. */
export function useSites(): { data: SiteList | null; err: string; refresh: () => void } {
  const [data, setData] = useState<SiteList | null>(null); const [err, setErr] = useState('')
  const path = usePathname(), [turn, setTurn] = useState(0), refresh = () => setTurn(n => n + 1)
  useEffect(() => {
    let alive = true
    fetch('/api/events/website-admin/sites').then(r => r.json()).then(d => { if (!alive) return; if (d.error) setErr(d.error); else { setErr(''); setData(d) } }).catch(() => { if (alive) setErr('Could not load. Reload the page to try again.') })
    return () => { alive = false }
  }, [path, turn])
  return { data, err, refresh }
}
