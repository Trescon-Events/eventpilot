'use client'

/* eslint-disable @next/next/no-img-element */

import { use, useCallback, useEffect, useRef, useState } from 'react'
import CueReview, { type CueReviewSummary } from '@/app/components/session-videos/CueReview'
import PageHeader from '@/app/components/PageHeader'
import { Button, Input } from '@/app/components/ui'
import DrivePickerButton, { type DriveFile } from '@/app/components/session-videos/DrivePickerButton'
import PrepareCard from '@/app/components/session-videos/PrepareCard'
import type { AudioReport } from '@/app/lib/session-videos/audio-cost'
import { ApprovalStep, PublishStep, approvalSummary, usePublishState } from '@/app/components/session-videos/PublishSteps'

type VoiceRow = { voice_id: string; speaker_id: string | null; rejected: boolean }
type Suggestion = { voice_id: string; suggested_speaker_id: string | null; confidence: string }
type VoiceSummary = { voice_id: string; seconds: number; segments: number; quotes: Array<{ start: number; text: string }> }
type Speaker = { id: string; name: string; public_name: string | null }
type Job = { id: string; kind: string; status: string; error: string | null; log: Array<{ at: string; line: string }> | null; created_at?: string | null; started_at?: string | null; finished_at?: string | null }
type TextRec = { titles: string[]; selected_title: string | null; description_working: string; tags: string[]; findings: Record<string, unknown>; approved_at: string | null }
type VideoRec = { id: string; status: string; source_ref: string | null; size_bytes: number | null; bytes_transferred: number | null; drive_file_id: string | null; agenda_session_id: string | null; duration_s: number | null; error: string | null; render_status: string | null; render_error: string | null; preview_path: string | null; render_path: string | null; cues_fingerprint: string | null; audio_cleanup?: string | null; audio_cleanup_report?: unknown }
type Cue = { id: string; session_video_id: string; speaker_id: string; start_s: number }
type Detail = {
  video: VideoRec; jobs: Job[]
  session: { title: string; content_type: string | null } | null
  speakers: Speaker[]; proxy_url: string | null; preview_url: string | null; preview_download_url: string | null; render_url: string | null; render_download_url: string | null; clean_download_url: string | null
  preview_share: { token: string; expires_at: string } | null
  final_share: { token: string; expires_at: string } | null
  transcript: { voices: VoiceRow[]; summaries: VoiceSummary[]; named_at: string | null; voice_clip_urls: Record<string, string>; voice_suggestions: Suggestion[] } | null
  text: TextRec | null
  thumbnail: { png_url: string | null; jpg_url: string | null; approved: boolean } | null
  footer_approved: boolean
  playlist?: { ok: boolean; id: string | null; title: string | null; source: 'session' | 'stage' | 'event' | null; group: string | null }
}
type ListVideo = { id: string; status: string; agenda_session_id: string | null; source_ref: string | null; size_bytes: number | null; bytes_transferred: number | null; drive_file_id: string | null; error: string | null }
type SessItem = { id: string; title: string; content_type: string | null; speakers: string[] }
type ThumbSess = { id: string; state: 'new' | 'ready' | 'changed' | 'needs_attention' | 'approved'; issues: Array<{ level: string; text: string }>; jpg_url: string | null; png_url: string | null; approved_at: string | null }

const BUSY = new Set(['uploaded', 'ingesting', 'ingested', 'transcribing', 'text_pending'])
const STATUS_LABEL: Record<string, string> = {
  uploading: 'Uploading', uploaded: 'Preparing', ingesting: 'Preparing', ingested: 'Analysing audio',
  transcribing: 'Transcribing', transcribed: 'Name voices', text_pending: 'Writing text',
  ready: 'Review text', approved: 'Approved', failed: 'Failed',
}
const THUMB_LABEL: Record<string, string> = { new: 'Not generated', ready: 'Ready', changed: 'Out of date', needs_attention: 'Needs attention', approved: 'Approved' }
const THUMB_COLOR: Record<string, string> = { new: 'var(--ink3)', ready: 'var(--teal-mid)', changed: 'var(--red)', needs_attention: 'var(--amber)', approved: 'var(--success)' }

function fmt(s: number) { const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}` }
function spkName(sp: Speaker) { return sp.public_name || sp.name }

export default function SessionFlowPage({ params }: { params: Promise<{ id: string; sessionId: string }> }) {
  const { id: eventId, sessionId } = use(params)

  const [list, setList] = useState<{ storage_ready: boolean; videos: ListVideo[]; sessions: SessItem[]; on_youtube?: Record<string, { videoId: string; title: string; privacy: string | null; url: string }> } | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [thumb, setThumb] = useState<ThumbSess | null>(null)
  const [thumbMissing, setThumbMissing] = useState<string[]>([])
  const [thumbLoad, setThumbLoad] = useState<'loading' | 'ok' | 'error'>('loading')
  const [titleCard, setTitleCard] = useState<{ state: string; png_url: string | null } | null>(null)
  const [thumbCanEdit, setThumbCanEdit] = useState(false)

  const [voices, setVoices] = useState<VoiceRow[] | null>(null)
  const [voiceSaving, setVoiceSaving] = useState(false)

  const [titles, setTitles] = useState<string[]>([])
  const [selTitle, setSelTitle] = useState<string | null>(null)
  const [desc, setDesc] = useState('')
  const [textEdited, setTextEdited] = useState(false)
  const [textSaving, setTextSaving] = useState(false)
  const [textMsg, setTextMsg] = useState<string | null>(null)

  const [uploading, setUploading] = useState(false)
  const [uploadPct, setUploadPct] = useState(0)
  const [uploadErr, setUploadErr] = useState<string | null>(null)
  const [driveLink, setDriveLink] = useState('')
  const [dragOn, setDragOn] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const resumeRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)   // import / retry / remove in flight: no double clicks

  const [thumbBusy, setThumbBusy] = useState(false)
  const [titleBusy, setTitleBusy] = useState(false)   // the title card has its own flag, so the thumbnail button does not say "Regenerating" while only the title card is being made
  // "Find clearer sample clips": the old clips are hidden the moment it starts (so they are never mistaken for the new ones), a progress line shows
  // while the worker runs, and a green tick says when the new clips are in.
  const [clipsRefresh, setClipsRefresh] = useState<{ baseId: string | null; phase: 'running' | 'done' | 'failed'; error?: string } | null>(null)
  const [thumbMsg, setThumbMsg] = useState<string | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [openStep, setOpenStep] = useState<number | null>(null)
  const [sectionSel, setSectionSel] = useState<'prepare' | 'full' | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)

  // Cues + render
  const [cueSummary, setCueSummary] = useState<CueReviewSummary>({ count: 0, confirmed: false })
  const [renderBusy, setRenderBusy] = useState(false)
  const [renderMsg, setRenderMsg] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [shareBusy, setShareBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  // ── API helpers ─────────────────────────────────────────────────────────────

  const vpost = useCallback(async (body: Record<string, unknown>) => {
    const r = await fetch('/api/events/session-videos', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_id: eventId, ...body }),
    })
    const j = await r.json().catch(() => ({})) as Record<string, unknown>
    if (!r.ok) throw new Error((j.error as string | undefined) ?? 'Request failed.')
    return j
  }, [eventId])

  const tpost = useCallback(async (body: Record<string, unknown>) => {
    const r = await fetch('/api/events/thumbnails', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_id: eventId, ...body }),
    })
    const j = await r.json().catch(() => ({})) as Record<string, unknown>
    if (!r.ok) throw new Error((j.error as string | undefined) ?? 'Failed.')
    return j
  }, [eventId])

  // ── Load ─────────────────────────────────────────────────────────────────────

  const loadList = useCallback(async () => {
    const r = await fetch(`/api/events/session-videos?event_id=${eventId}`, { cache: 'no-store' })
    const j = await r.json().catch(() => null) as { storage_ready: boolean; videos: ListVideo[]; sessions: SessItem[]; on_youtube?: Record<string, { videoId: string; title: string; privacy: string | null; url: string }> } | null
    if (r.ok && j) { setLoadErr(null); setList(j) } else setLoadErr((j as { error?: string } | null)?.error ?? 'Could not load.')
    return j
  }, [eventId])

  const loadDetail = useCallback(async (videoId: string) => {
    const r = await fetch(`/api/events/session-videos?event_id=${eventId}&id=${videoId}`, { cache: 'no-store' })
    const j = await r.json().catch(() => null) as Detail | null
    if (r.ok && j) setDetail(j)
    return j
  }, [eventId])

  const loadThumb = useCallback(async () => {
    const r = await fetch(`/api/events/thumbnails?event_id=${eventId}`, { cache: 'no-store' }).catch(() => null)
    const j = r ? await r.json().catch(() => null) as { sessions: ThumbSess[]; missing?: string[]; can_edit?: boolean; title_cards?: { sessions: Array<{ id: string; state: string; png_url: string | null }> } } | null : null
    if (r?.ok && j) {
      setThumbLoad('ok')
      setThumb((j.sessions ?? []).find(s => s.id === sessionId) ?? null)
      setTitleCard(j.title_cards?.sessions.find(s => s.id === sessionId) ?? null)
      setThumbMissing(j.missing ?? [])
      setThumbCanEdit(!!j.can_edit)
    } else setThumbLoad(prev => prev === 'ok' ? 'ok' : 'error')   // a failed load is said as such, never shown as "Not generated"
  }, [eventId, sessionId])

  const reloading = useRef(false)
  const reload = useCallback(async (opts?: { thumb?: boolean }) => {
    if (reloading.current) return   // a slow tick must not overlap the next one (an older answer could overwrite a newer one)
    reloading.current = true
    try {
    const j = await loadList()
    if (!j) return
    const v = j.videos.find(v => v.agenda_session_id === sessionId) ?? null
    if (v) {
      await loadDetail(v.id)
      // Step 7 only mounts when open, so read its summary here too — Step 8 stays unlocked after a past confirmation.
      fetch(`/api/events/session-videos/${v.id}/cues?event_id=${eventId}`, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then((j: { cues?: unknown[]; confirmed?: boolean } | null) => { if (j?.cues) setCueSummary({ count: j.cues.length, confirmed: !!j.confirmed }) }).catch(() => undefined)
    }
    if (opts?.thumb !== false) await loadThumb()
    } finally { reloading.current = false }
  }, [loadList, loadDetail, loadThumb, sessionId, eventId])

  useEffect(() => { void reload() }, [reload])

  // Play / download links are signed for an hour: coming back to the tab fetches fresh ones (and any news — another producer's change).
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') void reload({ thumb: false }) }
    document.addEventListener('visibilitychange', onFocus); window.addEventListener('focus', onFocus)
    return () => { document.removeEventListener('visibilitychange', onFocus); window.removeEventListener('focus', onFocus) }
  }, [reload])

  // Merge AI face-detection suggestions into initial voices state
  useEffect(() => {
    if (!detail?.transcript || voices !== null) return
    const sugMap = new Map((detail.transcript.voice_suggestions).map(s => [s.voice_id, s]))
    setVoices(detail.transcript.voices.map(v => {
      if (v.speaker_id !== null || v.rejected) return v
      const sg = sugMap.get(v.voice_id)
      return sg?.suggested_speaker_id && sg.confidence !== 'low' ? { ...v, speaker_id: sg.suggested_speaker_id } : v
    }))
  }, [detail, voices])

  // Reset voices when video changes
  const prevVidId = useRef<string | null>(null)
  useEffect(() => {
    const cur = detail?.video.id ?? null
    if (prevVidId.current !== cur) { prevVidId.current = cur; setVoices(null) }
  }, [detail?.video.id])

  // Sync text fields from server when text lands (only when not currently editing)
  useEffect(() => {
    if (textEdited || !detail?.text) return
    setTitles(detail.text.titles)
    setSelTitle(detail.text.selected_title)
    setDesc(detail.text.description_working)
  }, [detail?.text, textEdited])

  // Auto-poll while pipeline is busy
  useEffect(() => {
    const v = list?.videos?.find(v => v.agenda_session_id === sessionId)
    if (!v || (!BUSY.has(v.status) && v.status !== 'uploading')) return
    const t = setInterval(() => { void reload({ thumb: false }) }, 5000)
    return () => clearInterval(t)
  }, [list, sessionId, reload])

  // Sample clips being found again: look at the job every few seconds (it is not a video status, so the polling above does not cover it)
  const identifyJob = detail?.jobs?.find(j => j.kind === 'identify') ?? null
  const clipsBusy = clipsRefresh?.phase === 'running' || identifyJob?.status === 'queued' || identifyJob?.status === 'running'
  const detailId = detail?.video.id ?? null
  useEffect(() => {
    if (!clipsBusy || !detailId) return
    const t = setInterval(() => { void loadDetail(detailId) }, 4000)
    return () => clearInterval(t)
  }, [clipsBusy, detailId, loadDetail])
  useEffect(() => {
    if (clipsRefresh?.phase !== 'running' || !identifyJob || identifyJob.id === clipsRefresh.baseId) return
    if (identifyJob.status === 'done') setClipsRefresh({ baseId: clipsRefresh.baseId, phase: 'done' })   // eslint-disable-line react-hooks/set-state-in-effect -- a job finishing is an external event
    else if (identifyJob.status === 'failed') setClipsRefresh({ baseId: clipsRefresh.baseId, phase: 'failed', error: identifyJob.error ?? 'The worker could not finish.' })
  }, [identifyJob, clipsRefresh])

  // The cleaned video is finished in the background after processing: check now and then until its download link appears.
  const cleanPending = !!detail && !detail.clean_download_url && (detail.jobs ?? []).some(j => j.kind === 'enhance_prep' && (j.status === 'queued' || j.status === 'running'))
  useEffect(() => {
    if (!cleanPending || !detail?.video.id) return
    const id = detail.video.id
    const t = setInterval(() => { void loadDetail(id) }, 30_000)
    return () => clearInterval(t)
  }, [cleanPending, detail?.video.id, loadDetail])

  // Poll while a preview / final render is running, so the progress bar moves and the video appears when it is done
  // (no reload needed). Status lives in the database, so leaving and coming back picks the progress up again.
  const renderBusyNow = ['preview_rendering', 'rendering'].includes((detail?.video as VideoRec | null)?.render_status ?? '')
  const detailVideoId = detail?.video.id ?? null
  useEffect(() => {
    if (!renderBusyNow || !detailVideoId) return
    const t = setInterval(() => { void loadDetail(detailVideoId) }, 5000)
    return () => clearInterval(t)
  }, [renderBusyNow, detailVideoId, loadDetail])

  // ── Computed ──────────────────────────────────────────────────────────────────

  const video = list?.videos?.find(v => v.agenda_session_id === sessionId) ?? null
  const sess = list?.sessions?.find(s => s.id === sessionId) ?? null

  // Steps run strictly in order: a step opens only when every step before it is done (see stepDone below).
  const processed = !!video && ['transcribed', 'text_pending', 'ready', 'approved'].includes(video.status)
  const renderSt = (detail?.video as VideoRec | null)?.render_status ?? null
  const pub = usePublishState(eventId, video?.id ?? null, renderSt === 'done')
  const stepDone: Record<number, boolean> = {
    1: thumb?.state === 'approved',
    2: processed,
    3: !!detail?.transcript?.named_at,
    4: video?.status === 'approved',
    5: cueSummary.confirmed,
    6: renderSt === 'done',
    7: !!pub.st && pub.st.youtube.upToDate && pub.st.internal.satisfied && pub.st.client.satisfied,
    8: !!pub.st && (pub.st.published || pub.st.scheduled),
  }
  // Order of the steps on the page: PREPARE = upload (2), video kit (1), name voices (3), title & description (4), lower thirds (5);
  // FULL VIDEO = render (6), YouTube & approval (7), publish (8). The numbers are the long-standing internal ids; DISP is what the page shows.
  // The video kit gates the steps after it up to the render only: a kit that goes "changed" later (e.g. a speaker's name edited) must not
  // lock a finished video out of approval and publishing.
  const ORDER = [2, 1, 3, 4, 5, 6, 7, 8]
  const DISP: Record<number, number> = { 2: 1, 1: 2, 3: 3, 4: 4, 5: 5, 6: 1, 7: 2, 8: 3 }
  const PREPARE_IDS = [2, 1, 3, 4, 5], FULL_IDS = [6, 7, 8]
  const gates = (k: number, n: number) => ORDER.indexOf(k) < ORDER.indexOf(n) && (k !== 1 || [3, 4, 5, 6].includes(n))
  const lockedBy = (n: number) => ORDER.find(k => gates(k, n) && !stepDone[k]) ?? null
  const lockedText = (n: number): string | undefined => { const k = lockedBy(n); return k === null ? undefined : PREPARE_IDS.includes(k) !== PREPARE_IDS.includes(n) ? 'Finish Prepare first' : `Finish step ${DISP[k]} first` }
  const firstOpen = ORDER.find(n => !stepDone[n] && lockedBy(n) === null) ?? ORDER.find(n => !stepDone[n]) ?? 8
  const toggle = (n: number) => { if (lockedBy(n) === null) setOpenStep(p => p === n ? null : n) }
  const prepareDone = PREPARE_IDS.every(k => stepDone[k])
  const prepareLeft = PREPARE_IDS.filter(k => !stepDone[k]).length
  const section: 'prepare' | 'full' = sectionSel ?? (prepareDone ? 'full' : 'prepare')
  const audioRunning = (detail?.jobs ?? []).some(j => j.kind === 'audio_prep' && (j.status === 'queued' || j.status === 'running'))
  // the step that is open: the one the user clicked, else the sound redo while it runs, else the first one still to do
  const inSection = (n: number) => (section === 'prepare' ? PREPARE_IDS : FULL_IDS).includes(n)
  const wanted = openStep !== null && lockedBy(openStep) === null ? openStep : audioRunning && section === 'prepare' ? 2 : firstOpen
  const active = inSection(wanted) ? wanted : -1
  const shortsReady = !!detail?.clean_download_url && !!detail?.transcript?.named_at   // all the shorts need: the cleaned video and the named voices
  const tr = detail?.transcript ?? null
  const spNames = new Map((detail?.speakers ?? []).map(s => [s.id, spkName(s)]))
  const voicesComplete = (voices ?? []).every(v => v.rejected || v.speaker_id !== null) && (voices?.length ?? 0) > 0

  // ── Upload actions ────────────────────────────────────────────────────────────

  /** Sends the parts not yet in storage, 3 at a time, each retried up to 4 times (a Wi-Fi blip no longer loses a 4 GB upload). */
  async function sendParts(file: File, vid: string, ps: number, pc: number, have: Set<number>) {
    let done = have.size; setUploadPct(done / pc)
    const todo = Array.from({ length: pc }, (_, i) => i + 1).filter(p => !have.has(p))
    const put = async (p: number) => {
      for (let attempt = 1; ; attempt++) {
        try {
          const r2 = await vpost({ action: 'presign_parts', id: vid, part_numbers: [p] })
          const url = (r2.urls as Array<{ url: string }>)[0].url
          const res = await fetch(url, { method: 'PUT', body: file.slice((p - 1) * ps, p * ps) })
          if (!res.ok) throw new Error(`storage refused part ${p} (${res.status})`)
          return
        } catch (e) {
          if (attempt >= 4) throw e
          await new Promise(r => setTimeout(r, 2000 * attempt * attempt))
        }
      }
    }
    let next = 0
    const lane = async () => { while (next < todo.length) { const p = todo[next++]; await put(p); done++; setUploadPct(done / pc) } }
    await Promise.all([lane(), lane(), lane()])
  }

  async function startFileUpload(file: File) {
    if (uploading) return
    setUploading(true); setUploadPct(0); setUploadErr(null)
    try {
      const r1 = await vpost({ action: 'create', file_name: file.name, size: file.size, content_type: file.type || 'video/mp4', agenda_session_id: sessionId })
      await sendParts(file, r1.id as string, r1.part_size as number, r1.parts as number, new Set())
      await vpost({ action: 'complete', id: r1.id })
    } catch (e) { setUploadErr(`Upload interrupted: ${e instanceof Error ? e.message : 'network error'}. Choose the same file again to continue where it stopped.`) }
    finally { setUploading(false); await reload() }
  }

  /** An upload that stopped (closed tab, network): pick the same file and only the missing parts are sent. */
  async function resumeFileUpload(file: File) {
    if (uploading || !video) return
    if (file.name !== video.source_ref || (video.size_bytes && file.size !== video.size_bytes)) { setUploadErr(`That is not the same file — choose "${video.source_ref}" to continue, or cancel the upload.`); return }
    setUploading(true); setUploadErr(null)
    try {
      const lp = await vpost({ action: 'list_parts', id: video.id }) as { parts: Array<{ PartNumber: number; Size: number }>; part_size?: number }
      const ps = lp.part_size ?? 64 * 1024 * 1024, pc = Math.ceil(file.size / ps)
      const have = new Set(lp.parts.filter(p => p.Size === Math.min(ps, file.size - (p.PartNumber - 1) * ps)).map(p => p.PartNumber))
      await sendParts(file, video.id, ps, pc, have)
      await vpost({ action: 'complete', id: video.id })
    } catch (e) { setUploadErr(`Upload interrupted: ${e instanceof Error ? e.message : 'network error'}. Choose the same file again to continue.`) }
    finally { setUploading(false); await reload() }
  }

  async function cancelUpload() {
    if (!video || busy) return
    setBusy(true); setUploadErr(null)
    try { await vpost({ action: 'abort', id: video.id }) } catch (e) { setUploadErr(e instanceof Error ? e.message : 'Failed.') }
    finally { setBusy(false); await reload() }
  }

  // Leaving the page mid-upload stops it: warn first.
  useEffect(() => {
    if (!uploading) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [uploading])

  async function startDriveLink() {
    const url = driveLink.trim(); if (!url || busy) return
    setUploadErr(null); setBusy(true)
    try {
      await vpost({ action: 'import_drive_link', url, agenda_session_id: sessionId })
      setDriveLink(''); await reload()
    } catch (e) { setUploadErr(e instanceof Error ? e.message : 'Failed.') }
    finally { setBusy(false) }
  }

  async function startDrivePick(f: DriveFile) {
    if (busy) return
    setUploadErr(null); setBusy(true)
    try {
      await vpost({ action: 'create_from_drive', drive_file_id: f.id, access_token: f.accessToken, file_name: f.name, size: f.sizeBytes, content_type: f.mimeType, agenda_session_id: sessionId })
      await reload()
    } catch (e) { setUploadErr(e instanceof Error ? e.message : 'Failed.') }
    finally { setBusy(false) }
  }

  async function doRemove() {
    if (!video || busy) return
    setActionErr(null); setConfirmRemove(false); setBusy(true)
    try {
      await vpost({ action: 'remove', id: video.id })
      setDetail(null); setVoices(null); setTitles([]); setDesc(''); setSelTitle(null); setTextEdited(false)
      await reload()
    } catch (e) { setActionErr(e instanceof Error ? e.message : 'Failed.') }
    finally { setBusy(false) }
  }

  // ── Voice / text / approve ────────────────────────────────────────────────────

  async function saveVoicesAndRequest() {
    if (!voices || !video) return
    setVoiceSaving(true); setActionErr(null)
    try {
      await vpost({ action: 'save_voices', id: video.id, voices })
      await vpost({ action: 'make_text', id: video.id })
      setOpenStep(null); await reload()
    } catch (e) { setActionErr(e instanceof Error ? e.message : 'Failed.') }
    finally { setVoiceSaving(false) }
  }

  async function doSaveText() {
    if (!video) return
    setTextSaving(true); setTextMsg(null)
    try {
      await vpost({ action: 'save_text', id: video.id, titles, selected_title: selTitle, description_working: desc })
      setTextEdited(false)   // only once it is really saved — a failed save must keep "Save & approve" (it saves first)
      await loadDetail(video.id); setTextMsg('Saved.')
    } catch (e) { setTextMsg(e instanceof Error ? e.message : 'Failed.') }
    finally { setTextSaving(false) }
  }

  async function doApprove() {
    if (!video) return
    setActionErr(null); setTextMsg(null); setTextSaving(true)
    try {
      if (textEdited) { await vpost({ action: 'save_text', id: video.id, titles, selected_title: selTitle, description_working: desc }); setTextEdited(false) }
      await vpost({ action: 'approve', id: video.id }); setOpenStep(null); await reload()
    } catch (e) { setActionErr(e instanceof Error ? e.message : 'Failed.') }
    finally { setTextSaving(false) }
  }

  async function doShareFinal(on: boolean) {
    if (!video) return
    setShareBusy(true); setRenderMsg(null)
    try { await vpost({ action: on ? 'share_final' : 'unshare_final', id: video.id }); await loadDetail(video.id) }
    catch (e) { setRenderMsg(e instanceof Error ? e.message : 'Failed.') }
    finally { setShareBusy(false) }
  }

  async function doShare(on: boolean) {
    if (!video) return
    setShareBusy(true); setRenderMsg(null)
    try { await vpost({ action: on ? 'share_preview' : 'unshare_preview', id: video.id }); await loadDetail(video.id) }
    catch (e) { setRenderMsg(e instanceof Error ? e.message : 'Failed.') }
    finally { setShareBusy(false) }
  }

  async function doRetry() {
    if (!video || busy) return
    setActionErr(null); setBusy(true)
    try { await vpost({ action: 'retry', id: video.id }); await reload() }
    catch (e) { setActionErr(e instanceof Error ? e.message : 'Failed.') }
    finally { setBusy(false) }
  }

  // ── Render ─────────────────────────────────────────────────────────────────────

  async function doRequestPreview() {
    if (!video) return
    setRenderBusy(true); setRenderMsg(null)
    try { await vpost({ action: 'request_render_preview', id: video.id }); await reload() }
    catch (e) { setRenderMsg(e instanceof Error ? e.message : 'Failed.') }
    finally { setRenderBusy(false) }
  }

  async function doRequestRender() {
    if (!video) return
    setRenderBusy(true); setRenderMsg(null)
    try { await vpost({ action: 'request_render', id: video.id }); await reload() }
    catch (e) { setRenderMsg(e instanceof Error ? e.message : 'Failed.') }
    finally { setRenderBusy(false) }
  }

  // ── Thumbnail ─────────────────────────────────────────────────────────────────

  async function thumbGenerate() {
    setThumbBusy(true); setThumbMsg(null)
    try { await tpost({ action: 'generate', session_ids: [sessionId] }); await loadThumb() }
    catch (e) { setThumbMsg(e instanceof Error ? e.message : 'Failed.') }
    finally { setThumbBusy(false) }
  }

  /** The title card (the picture shown at the start of the final video) is made here too, not only in the Video Kit. */
  async function titleGenerate() {
    setTitleBusy(true); setThumbMsg(null)
    try {
      const r = await tpost({ action: 'generate_title_cards', session_ids: [sessionId] }) as { failed?: Array<{ id: string; error: string }> }
      const f = r.failed?.find(x => x.id === sessionId) ?? r.failed?.[0]
      if (f) setThumbMsg(`The title card was not generated: ${f.error}`)
      await loadThumb()
    } catch (e) { setThumbMsg(e instanceof Error ? e.message : 'Failed.') }
    finally { setTitleBusy(false) }
  }

  async function thumbApproveAct(action: 'approve' | 'unapprove') {
    setThumbBusy(true); setThumbMsg(null)
    try { await tpost({ action: action === 'approve' ? 'approve_all' : 'unapprove_all', session_id: sessionId }); await loadThumb() }
    catch (e) { setThumbMsg(e instanceof Error ? e.message : 'Failed.') }
    finally { setThumbBusy(false) }
  }

  // Take a new playback link only when there is a NEW preview. Every poll returns a freshly signed link for the same file;
  // swapping it into the player each time reloaded the video every 5 s (the flicker during a render).
  const previewKey = detail?.jobs?.find(j => j.kind === 'render_preview' && j.status === 'done')?.id ?? (detail?.video as VideoRec | undefined)?.preview_path ?? null
  const [finalUrl, setFinalUrl] = useState<string | null>(null)
  const finalKey = detail?.jobs?.find(j => j.kind === 'render' && j.status === 'done')?.id ?? null
  const shownFinalKey = useRef<string | null>(null)
  useEffect(() => {
    if (!detail?.render_url || shownFinalKey.current === finalKey) return
    shownFinalKey.current = finalKey
    setFinalUrl(detail.render_url)
  }, [finalKey, detail?.render_url])
  const shownPreviewKey = useRef<string | null>(null)
  useEffect(() => {
    if (!detail?.preview_url || shownPreviewKey.current === previewKey) return
    shownPreviewKey.current = previewKey
    setPreviewUrl(detail.preview_url)
  }, [previewKey, detail?.preview_url])

  // ── Loading / not found states ────────────────────────────────────────────────

  if (!list) return (
    <div>
      <PageHeader eyebrow="Session Videos" title="Loading…" backHref={`/admin/events/${eventId}/session-videos`} backLabel="All sessions" />
      {loadErr ? <div style={{ color: 'var(--red)', fontSize: 13, padding: '16px 0' }}>{loadErr}</div>
               : <div style={{ color: 'var(--ink3)', fontSize: 13, padding: '16px 0' }}>Loading…</div>}
    </div>
  )

  if (!sess) return (
    <div>
      <PageHeader eyebrow="Session Videos" title="Session not found" backHref={`/admin/events/${eventId}/session-videos`} backLabel="All sessions" />
      <div style={{ color: 'var(--red)', fontSize: 13, padding: '16px 0' }}>This session was not found on the event's agenda, or it is not a speaker session.</div>
    </div>
  )

  const isApproved = video?.status === 'approved'
  const renderStatus = (detail?.video as VideoRec | null)?.render_status ?? null
  const hasCues = cueSummary.count > 0
  const cuesConfirmed = cueSummary.confirmed
  const renderDone = renderStatus === 'done'
  // A failed FINAL keeps its preview (retry the final without a new preview); a failed preview shows "Generate preview" again.
  const lastRenderJob = detail?.jobs?.find(j => j.kind === 'render_preview' || j.kind === 'render')
  const finalFailed = renderStatus === 'failed' && lastRenderJob?.kind === 'render'
  const previewDone = renderStatus === 'preview_done' || renderStatus === 'rendering' || renderDone || finalFailed

  return (
    <div style={{ display: 'grid', gap: 0 }}>
      <PageHeader
        eyebrow={sess.content_type ?? 'Session Videos'}
        title={sess.title}
        description={sess.speakers.length > 0 ? sess.speakers.slice(0, 3).join(' · ') + (sess.speakers.length > 3 ? ` +${sess.speakers.length - 3}` : '') : undefined}
        backHref={`/admin/events/${eventId}/session-videos`}
        backLabel="All sessions"
      />

      {list.on_youtube?.[sessionId] && (
        <div style={{ fontSize: 13, padding: '10px 14px', background: 'var(--card)', border: '1.5px solid var(--success)', borderRadius: 10, margin: '0 0 12px', lineHeight: 1.55 }}>
          <strong style={{ color: 'var(--success)' }}>Already on YouTube — uploaded by the team.</strong>{' '}
          <a href={list.on_youtube[sessionId].url} target="_blank" rel="noreferrer" style={{ color: 'var(--teal)', fontWeight: 700 }}>{list.on_youtube[sessionId].title || 'Watch'}</a>
          {list.on_youtube[sessionId].privacy && list.on_youtube[sessionId].privacy !== 'public' ? ` (${list.on_youtube[sessionId].privacy})` : ''}.
          {' '}There&apos;s no need to process it here. Wrong match? Fix it in <a href={`/admin/events/${eventId}/session-videos?tab=youtube`} style={{ color: 'var(--teal)', fontWeight: 700 }}>Session Videos → YouTube</a>.
        </div>
      )}
      {actionErr && <div style={{ fontSize: 13, color: 'var(--red)', padding: '8px 14px', background: 'var(--card)', border: '1px solid var(--border-light)', borderRadius: 8, margin: '0 0 12px' }}>{actionErr}</div>}


      <div style={{ display: 'flex', gap: 18, alignItems: 'flex-start', flexWrap: 'wrap', padding: '8px 0' }}>
        <nav aria-label="Session video sections" style={{ flex: '0 0 210px', display: 'grid', gap: 8, position: 'sticky', top: 12 }}>
          <SectionTab label="Prepare" sub={prepareDone ? 'All steps done' : `${PREPARE_IDS.length - prepareLeft} of ${PREPARE_IDS.length} steps done`} done={prepareDone} selected={section === 'prepare'} onClick={() => { setSectionSel('prepare'); setOpenStep(null) }} />
          <SectionTab label="Full session video" sub={stepDone[8] ? 'Published' : prepareDone ? 'Render, approve, publish' : 'Finish Prepare first'} done={stepDone[8]} ready={prepareDone && !stepDone[8]} dim={!prepareDone} selected={section === 'full'} onClick={() => { setSectionSel('full'); setOpenStep(null) }} />
          {video
            ? <SectionTab label="Short clips" sub={shortsReady ? 'Opens the shorts editor' : 'Needs the cleaned video and named voices'} ready={prepareDone || shortsReady} dim={!shortsReady} selected={false} href={shortsReady ? `/admin/events/${eventId}/session-videos/${sessionId}/shorts` : undefined} />
            : null}
        </nav>
        <div style={{ flex: '1 1 520px', minWidth: 0, display: 'grid', gap: 8 }}>
        {section === 'prepare' && (<>
        <div style={{ fontSize: 12.5, color: 'var(--ink3)', lineHeight: 1.5, padding: '0 2px' }}>Do these in order — each step opens when the one before it is done. Both the full video and the short clips start from here.</div>

        {/* ── Step 2: Upload ────────────────────────────────────────── */}
        <StepCard n={DISP[2]} active={active === 2} done={stepDone[2]} lockedBy={lockedBy(2)} lockedText={lockedText(2)}
          title="Upload & clean the video" summary={audioRunning ? 'Redoing the sound…' : !video ? 'No video yet' : video.status === 'uploading' ? 'Uploading…' : video.status === 'failed' ? 'Processing failed — retry' : BUSY.has(video.status) ? `${video.source_ref ?? 'Video'} — ${STATUS_LABEL[video.status] ?? 'processing'}…` : (video.source_ref ?? 'Video uploaded')}
          onToggle={() => toggle(2)}>
          <div style={{ display: 'grid', gap: 14 }}>
            {/* Existing video */}
            {video && video.status !== 'uploading' && (
              <div style={{ display: 'grid', gap: 6 }}>
                <div style={{ fontSize: 13 }}><strong>{video.source_ref}</strong>{video.size_bytes ? ` · ${(video.size_bytes / 1024 / 1024 / 1024).toFixed(2)} GB` : ''}</div>
                {detail?.clean_download_url
                  ? <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                      <Button variant="ghost" href={detail.clean_download_url}>Download cleaned video</Button>
                      <span style={{ fontSize: 12, color: 'var(--ink3)' }}>Steadied, colour-corrected, sound cleaned — no titles, lower thirds, intro or outro.</span>
                    </div>
                  : cleanPending && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>The cleaned video (for download and short clips) is being prepared in the background…</div>}
                {!confirmRemove
                  ? <div><Button variant="ghost" onClick={() => setConfirmRemove(true)}>Replace video…</Button></div>
                  : <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 13, color: 'var(--red)' }}>Remove this video and all processing? This cannot be undone.</span>
                      <Button variant="ghost" disabled={busy} onClick={() => void doRemove()}>{busy ? 'Removing…' : 'Yes, remove'}</Button>
                      <Button variant="ghost" onClick={() => setConfirmRemove(false)}>Cancel</Button>
                    </div>}
              </div>
            )}

            {/* Processing (automatic — no action needed unless it fails) */}
            {video?.status === 'failed' && (
              <div style={{ display: 'grid', gap: 8 }}>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--red)' }}>Processing failed</div>
                {video.error && <div style={{ fontSize: 12.5, color: 'var(--ink2)', fontFamily: 'monospace', whiteSpace: 'pre-wrap' }}>{video.error}</div>}
                <div><Button variant="teal" disabled={busy} onClick={() => void doRetry()}>{busy ? 'Retrying…' : 'Retry'}</Button></div>
              </div>
            )}
            {video && BUSY.has(video.status) && (
              <div style={{ display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--amber)', display: 'inline-block' }} />
                  <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--amber)' }}>{STATUS_LABEL[video.status] ?? video.status}…</span>
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>Preparing the video and transcribing the audio. This runs by itself — you can leave the page; Name voices opens when it&apos;s done.</div>
              </div>
            )}
            {processed && <div style={{ fontSize: 12.5, color: 'var(--success)', fontWeight: 700 }}>✓ Processed and transcribed</div>}

            {/* Drive import progress */}
            {video?.status === 'uploading' && !video.drive_file_id && (
              <div style={{ display: 'grid', gap: 8 }}>
                {uploadErr && <div style={{ fontSize: 13, color: 'var(--red)' }}>{uploadErr}</div>}
                {uploading ? (
                  <div>
                    <div style={{ height: 4, background: 'var(--border-light)', borderRadius: 99, maxWidth: 280, overflow: 'hidden' }}>
                      <div style={{ width: `${Math.round(uploadPct * 100)}%`, height: '100%', background: 'var(--teal-mid)', transition: 'width .3s' }} />
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 4 }}>{Math.round(uploadPct * 100)}% uploading… keep this page open.</div>
                  </div>
                ) : (
                  <>
                    <div style={{ fontSize: 13, color: 'var(--amber)' }}>The upload of <strong>{video.source_ref}</strong> stopped before it finished. Choose the same file to continue where it stopped, or cancel it.</div>
                    <input ref={resumeRef} type="file" accept="video/mp4,video/quicktime,.mp4,.mov,.m4v" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void resumeFileUpload(f) }} />
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <Button variant="teal" onClick={() => resumeRef.current?.click()}>Continue upload…</Button>
                      <Button variant="ghost" disabled={busy} onClick={() => void cancelUpload()}>{busy ? 'Cancelling…' : 'Cancel upload'}</Button>
                    </div>
                  </>
                )}
              </div>
            )}
            {video?.status === 'uploading' && !!video.drive_file_id && (
              <div style={{ display: 'grid', gap: 6 }}>
                <div style={{ fontSize: 13, color: 'var(--amber)' }}>Importing from Google Drive…</div>
                {video.bytes_transferred != null && video.size_bytes ? (
                  <>
                    <div style={{ height: 4, background: 'var(--border-light)', borderRadius: 99, maxWidth: 300, overflow: 'hidden' }}>
                      <div style={{ width: `${Math.round(video.bytes_transferred / video.size_bytes * 100)}%`, height: '100%', background: 'var(--teal-mid)', transition: 'width .3s' }} />
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink3)' }}>{Math.round(video.bytes_transferred / video.size_bytes * 100)}%</div>
                  </>
                ) : null}
              </div>
            )}

            {/* Upload forms */}
            {!video && !list?.storage_ready && (
              <div style={{ fontSize: 13, color: 'var(--amber)' }}>Video storage is not configured (VIDEO_R2_* on Railway).</div>
            )}
            {!video && list?.storage_ready && (
              <div style={{ display: 'grid', gap: 16 }}>
                {uploadErr && <div style={{ fontSize: 13, color: 'var(--red)' }}>{uploadErr}</div>}

                <div onDragOver={e => { e.preventDefault(); if (!uploading) setDragOn(true) }} onDragLeave={() => setDragOn(false)}
                  onDrop={e => { e.preventDefault(); setDragOn(false); const f = e.dataTransfer.files?.[0]; if (f && !uploading) { if (/\.(mp4|mov|m4v)$/i.test(f.name) || f.type.startsWith('video/')) void startFileUpload(f); else setUploadErr('That is not a video file (MP4, MOV or M4V).') } }}
                  style={{ border: `2px dashed ${dragOn ? 'var(--teal-mid)' : 'var(--border-light)'}`, background: dragOn ? 'var(--teal-light)' : 'transparent', borderRadius: 10, padding: 14, transition: 'border-color .15s, background .15s' }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6, color: 'var(--ink2)' }}>From your computer — drag the video file here, or</div>
                  <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,.mp4,.mov,.m4v" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) void startFileUpload(f) }} />
                  {uploading ? (
                    <div>
                      <div style={{ height: 4, background: 'var(--border-light)', borderRadius: 99, maxWidth: 280, overflow: 'hidden' }}>
                        <div style={{ width: `${Math.round(uploadPct * 100)}%`, height: '100%', background: 'var(--teal-mid)', transition: 'width .3s' }} />
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 4 }}>{Math.round(uploadPct * 100)}% uploading…</div>
                    </div>
                  ) : (
                    <Button variant="teal" onClick={() => fileRef.current?.click()}>Choose a video file…</Button>
                  )}
                </div>

                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6, color: 'var(--ink2)' }}>From Google Drive (file picker)</div>
                  <DrivePickerButton disabled={uploading || busy} onPick={f => void startDrivePick(f)} />
                </div>

                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6, color: 'var(--ink2)' }}>From Google Drive (share link)</div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                    <div style={{ flex: 1, minWidth: 220 }}><Input placeholder="https://drive.google.com/file/d/…" value={driveLink} disabled={uploading} onChange={e => setDriveLink(e.target.value)} /></div>
                    <Button variant="ghost" disabled={uploading || busy || !driveLink.trim()} onClick={() => void startDriveLink()}>{busy ? 'Importing…' : 'Import'}</Button>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 4 }}>File must be shared with "Anyone with the link".</div>
                </div>
              </div>
            )}
            {video && (
        <PrepareCard embedded eventId={eventId} sessionId={sessionId} video={video} jobs={detail?.jobs ?? []} cleanReady={!!detail?.clean_download_url} voicesNamed={!!detail?.transcript?.named_at} onRetry={() => void doRetry()}
          audio={{ mode: ((detail?.video as VideoRec | undefined)?.audio_cleanup ?? null) as 'standard' | 'studio' | null, report: ((detail?.video as VideoRec | undefined)?.audio_cleanup_report ?? null) as AudioReport | null, seconds: (detail?.video as VideoRec | undefined)?.duration_s ?? null, busy, downloadUrl: detail?.clean_download_url ?? null,
            onSet: m => { setActionErr(null); setBusy(true); vpost({ action: 'set_audio', id: video.id, mode: m }).then(() => reload()).catch(e => setActionErr(e instanceof Error ? e.message : 'Failed.')).finally(() => setBusy(false)) },
            onRedo: () => { setActionErr(null); setBusy(true); vpost({ action: 'redo_audio', id: video.id }).then(() => reload()).catch(e => setActionErr(e instanceof Error ? e.message : 'Failed.')).finally(() => setBusy(false)) } }} />
      )}
          </div>
        </StepCard>

        {/* ── Step 1: Thumbnail ─────────────────────────────────────── */}
        <StepCard n={DISP[1]} active={active === 1} done={stepDone[1]} lockedBy={lockedBy(1)} lockedText={lockedText(1)}
          title="Video kit" summary={thumb ? `${THUMB_LABEL[thumb.state]} — thumbnail, title card, lower thirds` : thumbLoad === 'loading' ? 'Loading…' : thumbLoad === 'error' ? 'Could not load the kit — reload the page' : 'Not generated'}
          onToggle={() => toggle(1)}>
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
              {([
                { key: 'thumb', label: 'Thumbnail', url: thumb?.jpg_url ?? null, download: thumb?.jpg_url ? `/api/events/thumbnails/download?event_id=${eventId}&session_id=${sessionId}&format=jpg` : null,
                  exists: !!thumb?.png_url, stale: !thumb || thumb.state === 'new' || thumb.state === 'changed', busy: thumbBusy, blocked: thumbMissing.length > 0 || (thumb?.issues ?? []).some(i => i.level === 'attention'), go: () => void thumbGenerate() },
                { key: 'title', label: 'Title Card', url: titleCard?.png_url ?? null, download: titleCard?.png_url ? `/api/events/title-cards/download?event_id=${eventId}&session_id=${sessionId}` : null,
                  exists: !!titleCard?.png_url, stale: !titleCard || titleCard.state === 'new' || titleCard.state === 'changed', busy: titleBusy, blocked: thumbMissing.length > 0, go: () => void titleGenerate() },
              ] as const).map(it => (
                <div key={it.key} style={{ display: 'grid', gap: 6, width: 240 }}>
                  <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--ink3)' }}>{it.label}</span>
                  <a href={it.url ?? undefined} target="_blank" rel="noreferrer" style={{ width: 240, aspectRatio: '16/9', background: 'var(--surface)', border: '1px solid var(--border-light)', borderRadius: 6, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {it.url ? <img src={it.url} alt="" style={{ width: '100%', display: 'block' }} /> : <span style={{ color: 'var(--ink3)', fontSize: 11 }}>Not generated</span>}
                  </a>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    {thumbCanEdit && (
                      <Button variant={it.stale ? 'teal' : 'ghost'} disabled={it.busy || it.blocked} onClick={it.go}>
                        {it.busy ? (it.exists ? 'Regenerating…' : 'Generating…') : `${it.exists ? 'Regenerate' : 'Generate'} ${it.label}`}
                      </Button>
                    )}
                    {it.download && (
                      <a href={it.download} aria-label={`Download ${it.label}`} title={`Download ${it.label}`}
                        style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 34, height: 34, borderRadius: 8, border: '1px solid var(--border-light)', color: 'var(--ink2)', flexShrink: 0 }}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 3v12" /><path d="m7 11 5 5 5-5" /><path d="M5 20h14" /></svg>
                      </a>
                    )}
                  </div>
                </div>
              ))}
              <div style={{ display: 'grid', gap: 6, flex: '1 1 260px', minWidth: 0 }}>
                {thumb && <div style={{ fontSize: 13, fontWeight: 800, color: THUMB_COLOR[thumb.state] }}>● {THUMB_LABEL[thumb.state]}</div>}
                {thumb?.issues.map((i, k) => <div key={k} style={{ fontSize: 12.5, color: i.level === 'attention' ? 'var(--red)' : i.level === 'warning' ? 'var(--amber)' : 'var(--ink3)' }}>{i.text}</div>)}
                {thumbMsg && <div style={{ fontSize: 12.5, color: 'var(--red)' }}>{thumbMsg}</div>}
                {thumbMissing.length > 0 && <div style={{ fontSize: 12.5, color: 'var(--amber)' }}>Templates not configured — set them in Admin Console → Thumbnails.</div>}
                {(!titleCard || titleCard.state === 'new' || titleCard.state === 'changed') && <div style={{ fontSize: 12.5, color: 'var(--amber)' }}>{!titleCard || titleCard.state === 'new' ? 'The title card is not generated yet' : 'The title card is out of date'} — press “Generate Title Card” under it.</div>}
              </div>
            </div>
            {thumbCanEdit && (
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', paddingTop: 10, borderTop: '1px solid var(--border-light)' }}>
                {thumb?.state === 'ready' && <Button variant="lime" disabled={thumbBusy || titleBusy || !titleCard || titleCard.state === 'new' || titleCard.state === 'changed'} onClick={() => void thumbApproveAct('approve')}>Approve Video Kit</Button>}
                {thumb?.state === 'approved' && <Button variant="ghost" disabled={thumbBusy || titleBusy} onClick={() => void thumbApproveAct('unapprove')}>Remove approval</Button>}
                <span style={{ fontSize: 12, color: 'var(--ink3)' }}>One approval covers the thumbnail, title card and lower thirds. <a href={`/admin/events/${eventId}/session-videos?tab=kit`} style={{ color: 'var(--teal)', fontWeight: 700 }}>Open the Video Kit</a> to review the lower thirds.</span>
              </div>
            )}
          </div>
        </StepCard>

        {/* ── Step 3: Name voices ───────────────────────────────────── */}
        <StepCard n={DISP[3]} active={active === 3} done={stepDone[3]} lockedBy={lockedBy(3)} lockedText={lockedText(3)}
          title="Name voices" summary={tr?.named_at ? 'Named' : (video?.status === 'transcribed' ? 'Ready to name' : 'Waiting for transcript')}
          onToggle={() => toggle(3)}>
          {!tr ? (
            <div style={{ fontSize: 13, color: 'var(--ink3)' }}>Waiting for transcript…</div>
          ) : (
            <div style={{ display: 'grid', gap: 16 }}>
              {!tr.named_at && (
                <div style={{ display: 'grid', gap: 8 }}>
                  <style>{'@keyframes sv-spin { to { transform: rotate(360deg) } }'}</style>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Button variant="ghost" disabled={busy || clipsBusy} onClick={() => {
                      setActionErr(null); setBusy(true); setClipsRefresh({ baseId: identifyJob?.id ?? null, phase: 'running' })
                      vpost({ action: 'refresh_clips', id: video!.id }).then(() => reload()).catch(e => { setClipsRefresh(null); setActionErr(e instanceof Error ? e.message : 'Failed.') }).finally(() => setBusy(false))
                    }}>{clipsBusy ? 'Finding clips…' : 'Find clearer sample clips'}</Button>
                    <span style={{ fontSize: 12, color: 'var(--ink3)' }}>Each sample is a stretch where only that voice speaks, with that person on screen.</span>
                  </div>
                  {clipsBusy && (
                    <div role="status" style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 12px', borderRadius: 8, border: '1px solid var(--teal-mid)', fontSize: 13, color: 'var(--ink)' }}>
                      <span aria-hidden style={{ width: 16, height: 16, borderRadius: '50%', border: '2px solid var(--border-light)', borderTopColor: 'var(--teal-mid)', animation: 'sv-spin .9s linear infinite', flexShrink: 0 }} />
                      <span><b>Finding clearer sample clips…</b> {identifyJob?.log?.length ? identifyJob.log[identifyJob.log.length - 1].line : 'waiting for a free worker'}. This takes a minute or two; the old clips are hidden until the new ones are ready.</span>
                    </div>
                  )}
                  {!clipsBusy && clipsRefresh?.phase === 'done' && (
                    <div role="status" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 12px', borderRadius: 8, border: '1.5px solid var(--success)', fontSize: 13, color: 'var(--ink)' }}>
                      <span aria-hidden style={{ width: 20, height: 20, borderRadius: '50%', background: 'var(--success)', color: 'white', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 800, flexShrink: 0 }}>✓</span>
                      <span><b>New sample clips found.</b> Each voice below now shows a new clip.</span>
                      <Button variant="ghost" onClick={() => setClipsRefresh(null)}>Dismiss</Button>
                    </div>
                  )}
                  {!clipsBusy && clipsRefresh?.phase === 'failed' && (
                    <div role="alert" style={{ padding: '8px 12px', borderRadius: 8, border: '1.5px solid var(--red)', fontSize: 13, color: 'var(--red)' }}>The clips could not be found again: {clipsRefresh.error}. The previous clips are shown.</div>
                  )}
                </div>
              )}
              {(voices ?? tr.voices).map(v => {
                const summary = tr.summaries?.find(s => s.voice_id === v.voice_id)
                const clipUrl = tr.voice_clip_urls?.[v.voice_id] ?? null
                const aiSug = tr.voice_suggestions?.find(s => s.voice_id === v.voice_id)
                const localV = voices?.find(x => x.voice_id === v.voice_id) ?? v

                return (
                  <div key={v.voice_id} style={{ background: 'var(--card)', border: '1px solid var(--border-light)', borderRadius: 10, padding: 14, display: 'grid', gap: 10 }}>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 14, fontWeight: 800 }}>{v.voice_id}</span>
                      {!clipsBusy && clipsRefresh?.phase === 'done' && <span style={{ fontSize: 11.5, padding: '2px 8px', borderRadius: 20, border: '1px solid var(--success)', color: 'var(--success)', fontWeight: 700 }}>✓ New clip</span>}
                      {summary && <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{Math.floor(summary.seconds / 60)}m {summary.seconds % 60}s · {summary.segments} segments</span>}
                      {aiSug?.suggested_speaker_id && aiSug.confidence !== 'low' && (
                        <span style={{ fontSize: 11.5, padding: '2px 8px', borderRadius: 20, background: 'var(--teal-mid)', color: 'white', fontWeight: 700 }}>
                          AI: {spNames.get(aiSug.suggested_speaker_id) ?? aiSug.suggested_speaker_id}
                        </span>
                      )}
                    </div>

                    {/* Video clip (best for identification) */}
                    {clipsBusy ? (
                      <div style={{ height: 120, borderRadius: 6, border: '1px dashed var(--border-light)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, fontSize: 13, color: 'var(--ink3)' }}>
                        <span aria-hidden style={{ width: 16, height: 16, borderRadius: '50%', border: '2px solid var(--border-light)', borderTopColor: 'var(--teal-mid)', animation: 'sv-spin .9s linear infinite' }} />
                        Finding a clearer sample for {v.voice_id}…
                      </div>
                    ) : clipUrl && (
                      <video key={clipUrl} controls src={clipUrl} style={{ width: '100%', maxHeight: 220, borderRadius: 6, background: 'black', display: 'block' }}>
                        Your browser does not support video playback.
                      </video>
                    )}

                    {/* Text quotes when no clip */}
                    {!clipUrl && summary?.quotes?.slice(0, 2).map((q, qi) => (
                      <div key={qi} style={{ fontSize: 12.5, color: 'var(--ink3)', fontStyle: 'italic', borderLeft: '3px solid var(--border-light)', paddingLeft: 10 }}>
                        <span style={{ fontSize: 11, color: 'var(--ink3)', fontStyle: 'normal' }}>{fmt(q.start)} </span>"{q.text}"
                      </div>
                    ))}

                    {/* Speaker chips */}
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {(detail?.speakers ?? []).map(sp => {
                        const sel = localV.speaker_id === sp.id && !localV.rejected
                        return (
                          <button key={sp.id} type="button"
                            onClick={() => setVoices(prev => (prev ?? tr.voices).map(x => x.voice_id === v.voice_id ? { ...x, speaker_id: sp.id, rejected: false } : x))}
                            style={{ padding: '5px 13px', borderRadius: 20, border: `1.5px solid ${sel ? 'var(--teal-mid)' : 'var(--border-light)'}`, background: sel ? 'var(--teal-mid)' : 'var(--surface)', color: sel ? 'white' : 'var(--ink2)', fontSize: 12.5, fontWeight: sel ? 700 : 400, cursor: 'pointer', fontFamily: 'inherit' }}>
                            {spkName(sp)}
                          </button>
                        )
                      })}
                      <button type="button"
                        onClick={() => setVoices(prev => (prev ?? tr.voices).map(x => x.voice_id === v.voice_id ? { ...x, speaker_id: null, rejected: true } : x))}
                        style={{ padding: '5px 13px', borderRadius: 20, border: `1.5px solid ${localV.rejected ? 'var(--red)' : 'var(--border-light)'}`, background: localV.rejected ? 'var(--red)' : 'var(--surface)', color: localV.rejected ? 'white' : 'var(--ink3)', fontSize: 12.5, fontWeight: localV.rejected ? 700 : 400, cursor: 'pointer', fontFamily: 'inherit' }}>
                        Not a speaker
                      </button>
                    </div>
                  </div>
                )
              })}

              {detail?.playlist && (detail.playlist.ok ? (
                <div style={{ fontSize: 12.5, color: 'var(--ink2)', display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <span style={{ color: 'var(--success)', fontWeight: 800 }}>✓ YouTube playlist set</span>
                  <span>{detail.playlist.title ?? detail.playlist.id}{detail.playlist.group ? ` (${detail.playlist.group})` : ''}. Its link goes into the description.</span>
                  {detail.playlist.source === 'event' && <span style={{ color: 'var(--amber)' }}>This is the event&apos;s general playlist: no playlist is set for this stage.</span>}
                </div>
              ) : (
                <div role="alert" style={{ display: 'grid', gap: 8, padding: '10px 14px', borderRadius: 10, border: '1.5px solid var(--amber)', fontSize: 13, color: 'var(--ink)' }}>
                  <div><b>Set the YouTube playlist first.</b> The description links to the playlist for {detail.playlist.group ?? 'this session'}, so it has to exist before the text is written. Choose it under Session Videos → YouTube, then come back here: the button below unlocks by itself.</div>
                  <div><Button variant="teal" href={`/admin/events/${eventId}/session-videos?tab=youtube`}>Open YouTube playlists</Button></div>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <Button variant="teal" disabled={!voicesComplete || voiceSaving || (!!detail?.playlist && !detail.playlist.ok)} onClick={() => void saveVoicesAndRequest()}>
                  {voiceSaving ? 'Saving…' : tr.named_at ? 'Re-save & regenerate text →' : 'Save & generate text →'}
                </Button>
                {!voicesComplete && <span style={{ fontSize: 12, color: 'var(--ink3)' }}>Assign each voice or mark "Not a speaker"</span>}
              </div>
            </div>
          )}
        </StepCard>

        {/* ── Step 4: Title & description (edit + approve) ─────────── */}
        <StepCard n={DISP[4]} active={active === 4} done={stepDone[4]} lockedBy={lockedBy(4)} lockedText={lockedText(4)}
          title="Title & description" summary={detail?.text ? `${isApproved ? 'Approved — ' : 'To approve — '}${selTitle ?? titles[0] ?? 'no title selected'}` : (video?.status === 'text_pending' ? 'Generating…' : 'Waiting for text generation')}
          onToggle={() => toggle(4)}>
          {!detail?.text ? (
            <div style={{ fontSize: 13, color: 'var(--ink3)' }}>
              {video?.status === 'text_pending' ? 'Generating text — this takes about a minute…' : 'Complete the Name voices step first.'}
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 16 }}>
              {/* Titles on the left, description on the right (stacked on a narrow screen) */}
              <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'flex-start' }}>
              <div style={{ flex: '1 1 340px', minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 10 }}>YouTube titles <span style={{ fontWeight: 400, color: 'var(--ink3)', fontSize: 12 }}>(select one to use)</span></div>
                <div style={{ display: 'grid', gap: 8 }}>
                  {titles.map((t, i) => (
                    <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <input type="radio" name="selTitle" checked={selTitle === t} onChange={() => { setSelTitle(t); setTextEdited(true) }} style={{ flexShrink: 0 }} />
                      <input type="text" value={t}
                        onChange={e => { const nv = [...titles]; nv[i] = e.target.value; setTitles(nv); if (selTitle === t) setSelTitle(e.target.value); setTextEdited(true) }}
                        style={{ flex: 1, fontSize: 16, fontWeight: 700, padding: '7px 11px', border: '1px solid var(--border-light)', borderRadius: 7, background: 'var(--surface)', fontFamily: 'inherit', color: 'var(--ink1)' }}
                      />
                      {titles.length > 1 && (
                        <button type="button" onClick={() => { const nv = titles.filter((_, j) => j !== i); setTitles(nv); if (selTitle === t) setSelTitle(nv[0] ?? null); setTextEdited(true) }}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink3)', fontSize: 18, lineHeight: 1, padding: 2 }}>×</button>
                      )}
                    </div>
                  ))}
                  {titles.length < 5 && (
                    <button type="button" onClick={() => { setTitles(prev => [...prev, '']); setTextEdited(true) }}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 13, color: 'var(--teal-mid)', fontFamily: 'inherit', textAlign: 'left', padding: 0 }}>
                      + Add title
                    </button>
                  )}
                </div>
              </div>

              {/* Description */}
              <div style={{ flex: '2 1 480px', minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 10 }}>Description</div>
                <textarea value={desc}
                  onChange={e => { setDesc(e.target.value); setTextEdited(true) }}
                  rows={16}
                  style={{ width: '100%', fontSize: 15, lineHeight: 1.65, padding: '10px 12px', border: '1px solid var(--border-light)', borderRadius: 8, background: 'var(--surface)', fontFamily: 'inherit', color: 'var(--ink1)', resize: 'vertical', boxSizing: 'border-box' }}
                />
              </div>
              </div>

              {/* Findings */}
              {(() => {
                const f = detail.text.findings as { event_figures?: string[]; problems?: string[]; placeholders?: string[] }
                const all = [...(f.event_figures ?? []).map(x => `Event figure not allowed: ${x}`), ...(f.problems ?? []), ...(f.placeholders ?? []).map(x => `Unresolved placeholder: ${x}`)]
                return all.length > 0 ? (
                  <div style={{ display: 'grid', gap: 4 }}>
                    {all.map((m, i) => <div key={i} style={{ fontSize: 12.5, color: 'var(--red)' }}>⚠ {m}</div>)}
                  </div>
                ) : null
              })()}

              {desc.includes('{playlist_link}') && detail.playlist?.id && (
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Button variant="teal" onClick={() => { setDesc(d => d.split('{playlist_link}').join(`https://www.youtube.com/playlist?list=${detail.playlist!.id}`)); setTextEdited(true) }}>Insert the playlist link</Button>
                  <span style={{ fontSize: 12, color: 'var(--ink3)' }}>This text was written before the playlist was set. This puts the link of {detail.playlist.title ?? 'the playlist'} where the placeholder is; then press Save.</span>
                </div>
              )}

              {!detail.footer_approved && (
                <div style={{ fontSize: 12.5, color: 'var(--amber)' }}>Note: the YouTube footer in the description may need a final review.</div>
              )}
              {textMsg && <div style={{ fontSize: 13, color: textMsg === 'Saved.' ? 'var(--success)' : 'var(--red)' }}>{textMsg}</div>}
              {actionErr && <div style={{ fontSize: 13, color: 'var(--red)' }}>{actionErr}</div>}
              {isApproved && !textEdited ? (
                <div style={{ display: 'grid', gap: 4 }}>
                  <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--success)' }}>✓ Approved{detail.text.approved_at ? ` on ${new Date(detail.text.approved_at).toLocaleDateString()}` : ''}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink3)' }}>Editing the title or description removes the approval until you approve again.</div>
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 6 }}>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <Button variant="lime" disabled={textSaving || !selTitle} onClick={() => void doApprove()}>{textSaving ? 'Saving…' : textEdited ? 'Save & approve →' : 'Approve →'}</Button>
                    {textEdited && <Button variant="ghost" disabled={textSaving} onClick={() => void doSaveText()}>Save without approving</Button>}
                  </div>
                  {!selTitle && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>Select a title first.</div>}
                </div>
              )}
            </div>
          )}
        </StepCard>

        {/* ── Step 5: Lower-third cues ──────────────────────────── */}
        <StepCard n={DISP[5]} active={active === 5} done={stepDone[5]} lockedBy={lockedBy(5)} lockedText={lockedText(5)}
          title="Lower-third check" summary={cuesConfirmed ? `${cueSummary.count} confirmed` : hasCues ? `${cueSummary.count} to check` : 'Ready to find moments'}
          onToggle={() => toggle(5)}>
          {!isApproved || !video ? (
            <div style={{ fontSize: 13, color: 'var(--ink3)' }}>Approve the title &amp; description first (Step 4).</div>
          ) : (
            <CueReview eventId={eventId} videoId={video.id} proxyUrl={detail?.proxy_url ?? null}
              durationS={(detail?.video as VideoRec | null)?.duration_s ?? null}
              speakers={detail?.speakers ?? []} canGenerate={!!detail?.transcript?.named_at} onSummary={setCueSummary} />
          )}
        </StepCard>

        </>)}

        {section === 'full' && (<>
        {!prepareDone && <div style={{ fontSize: 13, padding: '10px 14px', border: '1.5px solid var(--amber)', borderRadius: 10, background: 'var(--card)' }}>Finish <strong>Prepare</strong> first — these steps open once it is done.</div>}
        {/* ── Step 6: Render & preview ──────────────────────────── */}
        <StepCard n={DISP[6]} active={active === 6} done={stepDone[6]} lockedBy={lockedBy(6)} lockedText={lockedText(6)}
          title="Render & preview" summary={
            renderDone ? 'Final render done' :
            renderStatus === 'rendering' ? `Rendering final… ${renderPct(detail, 'render')}` :
            previewDone ? 'Preview ready — approve to render final' :
            renderStatus === 'preview_rendering' ? `Generating preview… ${renderPct(detail, 'render_preview')}` :
            'Ready to generate preview'
          }
          onToggle={() => toggle(6)}>
          <div style={{ display: 'grid', gap: 12 }}>
            {!(isApproved && cuesConfirmed) ? (
              <div style={{ fontSize: 13, color: 'var(--ink3)' }}>Approve the title &amp; description (Step 4) and confirm the lower thirds (Step 5) first.</div>
            ) : (
              <>
                {renderMsg && <div style={{ fontSize: 12.5, color: 'var(--red)' }}>{renderMsg}</div>}
                {(detail?.video as VideoRec | null)?.render_error && <div style={{ fontSize: 12, color: 'var(--red)', fontFamily: 'monospace', whiteSpace: 'pre-wrap' }}>{(detail!.video as VideoRec).render_error}</div>}

                {renderStatus === 'preview_rendering' && <RenderProgress detail={detail} kind="render_preview" />}
                {!previewDone && renderStatus !== 'preview_rendering' && (
                  <Button variant="teal" disabled={renderBusy} onClick={() => void doRequestPreview()}>Generate preview</Button>
                )}

                {previewDone && previewUrl && (
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>Preview</div>
                    <video controls src={previewUrl} onError={() => { if (detail?.video.id) void loadDetail(detail.video.id).then(d => { if (d?.preview_url) setPreviewUrl(d.preview_url) }) }} style={{ width: '100%', maxHeight: 320, borderRadius: 8, background: 'black', display: 'block' }} />
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
                      {detail?.preview_download_url && <Button variant="ghost" href={detail.preview_download_url}>Download MP4</Button>}
                      {!detail?.preview_share && <Button variant="ghost" disabled={shareBusy} onClick={() => void doShare(true)}>{shareBusy ? 'Creating link…' : 'Share preview link'}</Button>}
                    </div>
                    {detail?.preview_share && (() => {
                      const link = `${typeof window !== 'undefined' ? window.location.origin : ''}/public/video-preview/${detail.preview_share.token}`
                      return (
                        <div style={{ marginTop: 10, border: '1px solid var(--border-light)', borderRadius: 10, padding: '10px 12px', display: 'grid', gap: 8 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 700 }}>Share link — anyone with this link can watch and download the preview (no login)</div>
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                            <div style={{ flex: '1 1 280px', minWidth: 0 }}><Input readOnly value={link} onFocus={e => e.currentTarget.select()} /></div>
                            <Button variant="teal" onClick={() => { void navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }) }}>{copied ? 'Copied ✓' : 'Copy link'}</Button>
                            <Button variant="ghost" disabled={shareBusy} onClick={() => void doShare(false)}>Stop sharing</Button>
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--ink3)' }}>Works until {new Date(detail.preview_share.expires_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}. It always shows the latest preview, so the same link still works after you regenerate.</div>
                        </div>
                      )
                    })()}
                  </div>
                )}
                {previewDone && !previewUrl && (renderStatus === 'preview_done' || finalFailed) && (
                  <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>Preview ready — loading playback link…</div>
                )}

                {previewDone && (renderStatus === 'preview_done' || finalFailed) && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <Button variant="lime" disabled={renderBusy} onClick={() => void doRequestRender()}>{finalFailed ? 'Retry final render →' : 'Approve & render final →'}</Button>
                    <Button variant="ghost" disabled={renderBusy} onClick={() => void doRequestPreview()}>Generate preview again</Button>
                  </div>
                )}
                {renderStatus === 'rendering' && <RenderProgress detail={detail} kind="render" />}
                {renderDone && (
                  <div style={{ display: 'grid', gap: 8 }}>
                    <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--success)' }}>✓ Final video ready — 1080p</div>
                    {finalUrl
                      ? <video controls preload="metadata" src={finalUrl} onError={() => { if (detail?.video.id) void loadDetail(detail.video.id).then(d => { if (d?.render_url) setFinalUrl(d.render_url) }) }} style={{ width: '100%', maxHeight: 360, borderRadius: 8, background: 'black', display: 'block' }} />
                      : <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>Loading the final video…</div>}
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      {detail?.render_download_url && <Button variant="teal" href={detail.render_download_url}>Download final MP4</Button>}
                      {!detail?.final_share && <Button variant="ghost" disabled={shareBusy} onClick={() => void doShareFinal(true)}>{shareBusy ? 'Creating link…' : 'Share final link'}</Button>}
                    </div>
                    {detail?.final_share && (() => {
                      const link = `${typeof window !== 'undefined' ? window.location.origin : ''}/public/video-preview/${detail.final_share.token}`
                      return (
                        <div style={{ border: '1px solid var(--border-light)', borderRadius: 10, padding: '10px 12px', display: 'grid', gap: 8 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 700 }}>Share link — anyone with this link can watch and download the final video, 1080p (no login)</div>
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                            <div style={{ flex: '1 1 280px', minWidth: 0 }}><Input readOnly value={link} onFocus={e => e.currentTarget.select()} /></div>
                            <Button variant="teal" onClick={() => { void navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }) }}>{copied ? 'Copied ✓' : 'Copy link'}</Button>
                            <Button variant="ghost" disabled={shareBusy} onClick={() => void doShareFinal(false)}>Stop sharing</Button>
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--ink3)' }}>Works until {new Date(detail.final_share.expires_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}. It always shows the latest final render, so the same link still works after you render again.</div>
                        </div>
                      )
                    })()}
                  </div>
                )}
              </>
            )}
          </div>
        </StepCard>

        {/* ── Step 7: YouTube + approval ──────────────────────────── */}
        <StepCard n={DISP[7]} active={active === 7} done={stepDone[7]} lockedBy={lockedBy(7)} lockedText={lockedText(7)}
          title="YouTube & approval" summary={approvalSummary(pub.st)}
          onToggle={() => toggle(7)}>
          {pub.err ? <div style={{ fontSize: 13, color: 'var(--red)' }}>{pub.err}</div>
            : !pub.st ? <div style={{ fontSize: 13, color: 'var(--ink3)' }}>Loading…</div>
            : <ApprovalStep eventId={eventId} st={pub.st} act={pub.act} />}
        </StepCard>

        {/* ── Step 8: Publish ───────────────────────────────────── */}
        <StepCard n={DISP[8]} active={active === 8} done={stepDone[8]} lockedBy={lockedBy(8)} lockedText={lockedText(8)}
          title="Publish" summary={pub.st?.published ? 'Public on YouTube' : pub.st?.scheduled ? `Scheduled for ${pub.st.youtube.publishAt ? new Date(pub.st.youtube.publishAt).toLocaleString() : ''}` : 'Make it public on YouTube'}
          onToggle={() => toggle(8)}>
          {pub.st ? <PublishStep st={pub.st} act={pub.act} /> : <div style={{ fontSize: 13, color: 'var(--ink3)' }}>Loading…</div>}
        </StepCard>

        </>)}
        </div>
      </div>
    </div>
  )
}

/* ── Render progress ─────────────────────────────────────────────────────────────
   An estimate, not a measurement: ffmpeg doesn't report progress back to us, so the bar combines
   (a) the steps the worker has logged so far — each one is a floor the bar can't drop below — and
   (b) elapsed time against an expected duration: the last finished run of the same kind for this video if there
       is one, otherwise a rough rate per minute of session footage. */

const RENDER_STAGES: Array<[RegExp, number, string]> = [
  // Since the single-pass render (2026-11-26) almost all the time is the final 'Joining' pass, so the early steps are small.
  [/^Downloading/, 1, 'Downloading the session and video kit'],
  [/^(Preview|Final render) at/, 3, 'Preparing the intro, title card and outro'],
  [/lower third\(s\) placed/, 4, 'Preparing the lower thirds'],
  [/^Normalising/, 5, 'Evening out the sound'],
  [/Background music|No background music/, 8, 'Adding background music'],
  [/^Joining/, 9, 'Building the video (resize, lower thirds, crossfades, music)'],
  [/encoded, uploading/, 96, 'Uploading'],
]

function renderEstimate(detail: Detail | null, kind: 'render_preview' | 'render') {
  const jobs = detail?.jobs ?? []
  const job = jobs.find(j => j.kind === kind) ?? null
  if (!job || job.status === 'done' || job.status === 'failed') return null
  const past = jobs.find(j => j.kind === kind && j.status === 'done' && j.started_at && j.finished_at && j !== job)
  const minutes = Math.max(1, (detail?.video.duration_s ?? 1200) / 60)
  const expected = past ? (Date.parse(past.finished_at!) - Date.parse(past.started_at!)) / 1000
    : kind === 'render_preview' ? 40 + minutes * 9 : 60 + minutes * 45
  const log = job.log ?? []
  let label = 'Starting'
  for (const l of log) for (const [re, , text] of RENDER_STAGES) if (re.test(l.line)) label = text
  if (!job.started_at || job.status === 'pending' || job.status === 'queued') return { queued: true, pct: 0, label: 'Waiting for the video worker to start', remaining: expected, over: false }
  const elapsed = Math.max(0, (Date.now() - Date.parse(job.started_at)) / 1000)
  // Time only, so the bar moves steadily: straight line to 90% at the expected time, then it keeps easing towards 99%
  // (never stalls, never goes backwards, never shows 100% before the video is actually done). The logged steps only set the label.
  const x = elapsed / expected
  const pct = x < 0.9 ? x * 100 : 90 + 9 * (1 - Math.exp(-(x - 0.9) / 0.35))
  return { queued: false, pct, label, remaining: Math.max(0, expected - elapsed), over: x >= 0.97 }
}

function renderPct(detail: Detail | null, kind: 'render_preview' | 'render') {
  const e = renderEstimate(detail, kind)
  return e && !e.queued ? `${Math.round(e.pct)}%` : ''
}

function fmtLeft(s: number) {
  if (s < 60) return 'less than a minute left'
  const m = Math.round(s / 60)
  return `about ${m} minute${m === 1 ? '' : 's'} left`
}

function RenderProgress({ detail, kind }: { detail: Detail | null; kind: 'render_preview' | 'render' }) {
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(t) }, [])
  const e = renderEstimate(detail, kind)
  const what = kind === 'render_preview' ? 'Generating preview' : 'Rendering the final video'
  return (
    <div style={{ border: '1px solid var(--border-light)', borderRadius: 10, padding: '12px 14px', display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
        <span style={{ fontWeight: 700 }}>{what}{e && !e.queued ? ` — ${Math.round(e.pct)}%` : ''}</span>
        <span style={{ color: 'var(--ink3)' }}>
          {!e ? 'Starting…' : e.queued ? 'Queued' : e.over ? 'Almost done…' : fmtLeft(e.remaining)}
        </span>
      </div>
      <div style={{ height: 8, borderRadius: 999, background: 'var(--border-light)', overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${e?.pct ?? 0}%`, background: 'var(--teal-mid)', borderRadius: 999, transition: 'width 1s linear' }} />
      </div>
      <div style={{ fontSize: 12, color: 'var(--ink3)' }}>
        {`${e?.label ?? 'Starting'}… You can leave this page — it keeps going, and the ${kind === 'render_preview' ? 'preview' : 'video'} shows here when it's done.`}
      </div>
    </div>
  )
}

function SectionTab({ label, sub, done, ready, dim, selected, onClick, href }: { label: string; sub: string; done?: boolean; ready?: boolean; dim?: boolean; selected: boolean; onClick?: () => void; href?: string }) {
  // The SELECTED section is the one thing that is filled in (tinted, thick teal edge on the left, bold). "Ready"/"done" are only said in words and a coloured
  // dot on the second line, never with a border, so the two can't be mistaken for each other.
  const tone = done ? 'var(--success)' : ready ? 'var(--teal-mid)' : 'var(--ink3)'
  const box: React.CSSProperties = { display: 'grid', gap: 2, textAlign: 'left', padding: '11px 13px', borderRadius: 12, fontFamily: 'inherit', textDecoration: 'none', cursor: dim && !href && !onClick ? 'not-allowed' : 'pointer',
    border: '1.5px solid var(--border-light)', borderLeft: `5px solid ${selected ? 'var(--teal-mid)' : 'transparent'}`,
    background: selected ? 'color-mix(in srgb, var(--teal-mid) 20%, var(--card))' : 'var(--card)', boxShadow: selected ? '0 0 0 1.5px var(--teal-mid)' : 'none', opacity: dim && !selected ? 0.65 : 1 }
  const inner = (<>
    <span style={{ fontSize: 14, fontWeight: selected ? 900 : 700, color: selected ? 'var(--teal-mid)' : 'var(--ink1)' }}>{done ? '✓ ' : ''}{label}{href ? ' →' : ''}</span>
    <span style={{ fontSize: 12, color: tone, fontWeight: 600 }}>{ready && !done ? '● ' : ''}{sub}</span>
  </>)
  return href ? <a href={href} style={box}>{inner}</a> : <button type="button" onClick={onClick} disabled={!onClick} aria-current={selected ? 'page' : undefined} style={box}>{inner}</button>
}

function StepCard({ n, title, active, done, lockedBy, lockedText, summary, onToggle, children }: {
  n: number; title: string; active: boolean; done: boolean; lockedBy: number | null; lockedText?: string; summary: string
  onToggle: () => void; children: React.ReactNode
}) {
  // Done = green tick. Not done = red (still to do). Locked = red but dimmed, and it won't open until the step before it is done.
  const locked = !done && lockedBy !== null
  const tone = done ? 'var(--success)' : 'var(--red)'
  return (
    <div style={{ border: `1.5px solid ${active && !locked ? 'var(--teal-mid)' : 'var(--border-light)'}`, borderRadius: 12, overflow: 'hidden', opacity: locked ? 0.6 : 1 }}>
      <button type="button" onClick={onToggle} disabled={locked} title={locked ? (lockedText ?? 'Finish the step before first') : undefined}
        style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '11px 14px', width: '100%', background: 'var(--card)', border: 'none', cursor: locked ? 'not-allowed' : 'pointer', fontFamily: 'inherit', textAlign: 'left' }}>
        <div style={{ width: 26, height: 26, borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 800,
          border: `2px solid ${tone}`, background: done ? 'var(--success)' : 'transparent', color: done ? 'white' : tone }}>
          {done ? '✓' : n}
        </div>
        <span style={{ fontSize: 14, fontWeight: 800, color: active && !locked ? 'var(--teal-mid)' : 'var(--ink1)' }}>{title}</span>
        <span style={{ fontSize: 12, color: tone, marginLeft: 4, fontWeight: 600 }}>{locked ? `🔒 ${lockedText ?? 'Finish the step before first'}` : summary}</span>
        <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--ink3)' }}>{locked ? '' : '▼'}</span>
      </button>
      {active && !locked && (
        <div style={{ padding: '0 14px 14px' }}>
          <div style={{ height: 1, background: 'var(--border-light)', margin: '0 0 14px' }} />
          {children}
        </div>
      )}
    </div>
  )
}
