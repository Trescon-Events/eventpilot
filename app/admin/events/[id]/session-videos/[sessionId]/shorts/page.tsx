'use client'

import { use, useEffect, useState } from 'react'
import PageHeader from '@/app/components/PageHeader'
import ShortsBoard from '@/app/components/session-videos/shorts/ShortsBoard'

/* Short clips of one session (Session Videos → a session → Short clips). The template (watermark, music, rules) is in
   Admin Console → Creative Templates → Shorts. */

export default function SessionShortsPage({ params }: { params: Promise<{ id: string; sessionId: string }> }) {
  const { id: eventId, sessionId } = use(params)
  const [state, setState] = useState<{ videoId: string | null; title: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    fetch(`/api/events/session-videos?event_id=${eventId}`).then(r => r.json()).then((j: { videos?: Array<{ id: string; agenda_session_id: string | null }>; sessions?: Array<{ id: string; title: string }>; error?: string }) => {
      if (!j.videos) { setErr(j.error ?? 'Could not load the session.'); return }
      setState({ videoId: j.videos.find(v => v.agenda_session_id === sessionId)?.id ?? null, title: j.sessions?.find(s => s.id === sessionId)?.title ?? 'Session' })
    }).catch(() => setErr('Could not load the session.'))
  }, [eventId, sessionId])

  const back = `/admin/events/${eventId}/session-videos/${sessionId}`
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <PageHeader eyebrow="Session Videos · Short clips" title={state?.title ?? 'Short clips'} backHref={back} backLabel="Back to the session" />
      {err ? <div style={{ color: 'var(--red)', fontSize: 13 }}>{err}</div>
        : !state ? <div style={{ color: 'var(--ink3)', fontSize: 13 }}>Loading…</div>
          : !state.videoId ? <div style={{ color: 'var(--ink3)', fontSize: 13 }}>This session has no video yet. Upload it in the session first.</div>
            : <ShortsBoard eventId={eventId} videoId={state.videoId} />}
    </div>
  )
}
