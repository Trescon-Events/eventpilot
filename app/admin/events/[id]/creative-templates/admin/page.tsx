'use client'

import { useState, useEffect, useRef, use } from 'react'
import Link from 'next/link'
import { DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy, useSortable, arrayMove } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import PageHeader from '@/app/components/PageHeader'
import { Button, Badge, Input, Select, ProcessingOverlay, Toast, type ToastType } from '@/app/components/ui'
import AccessTab from '@/app/components/AccessTab'
import StageSpeakerPicSettings from '@/app/components/screens/StageSpeakerPicSettings'
import TitleCardSettings from '@/app/components/title-cards/TitleCardSettings'
import ThumbnailTemplateSettings from '@/app/components/thumbnails/ThumbnailTemplateSettings'
import LowerThirdSettings from '@/app/components/lower-thirds/LowerThirdSettings'
import ShortsSettings from '@/app/components/session-videos/shorts/ShortsSettings'
import { consoleTabsFor, CONSOLE_TAB_LABEL, CONSOLE_TAB_KEY, type ConsoleTab } from '@/app/lib/access/admin-console'
import type { Layer, ImageLayer, PhotoSlotLayer, TextLayer, SpeakerAreaLayer, SpeakerGridLayer, Variant, CreativeTemplateConfig, TextLayerDiagnostics, PlaceholderProfile, GlobalPlaceholderDefault } from '@/app/lib/announcements/composite'
import { withTextLayerDefaults } from '@/app/lib/announcements/text-layer-defaults'
import { CLEANING_CYCLE_CANVAS_SIZE } from '@/app/lib/media/cleaning-cycle-constants'
import type { ResolvedFont, BrandRulesSnapshot } from '@/app/lib/branding/brand-rules'
import LayerBoxOverlay from './LayerBoxOverlay'

/* Stakeholder Announcement Engine — Admin Console (PRD v1.4 Phase C v3,
   split into landing + admin console per Madhu's 2026-07-27 restructure
   request). Branding-team-only (admin-tier 'sae' module_access, enforced
   server-side by ./layout.tsx — this page assumes that gate already
   passed). Two tabs: Variants (the layer-stack editor, unchanged from the
   original single-page version) and Access Control (who can use/administer
   this module — the shared AccessTab component, module_access table). */

export type StakeholderKind = 'speaker' | 'partner'
// 2026-08-04 — weights added (full weight support, was regular_url/bold_url
// only). Nullable/optional since fonts added before that date have no
// weights map at all.
export type BrandFontOption = { id: string; family_name: string; regular_url: string; bold_url: string | null; weights?: Record<number, string> | null }
export type StakeholderOption = {
  id: string; label: string
  // Ghost-overlay content (2026-07-31) — enough to show the REAL text/
  // photo/logo directly on the canvas while positioning a box, without a
  // server round-trip. Undefined fields fall back to the same placeholder
  // text/blank the server preview itself uses when nothing is selected.
  job_title?: string; company_name?: string
  photo_url?: string | null; company_logo_url?: string | null; logo_url?: string | null
}
type EditorSnapshot = { speakerVariants: Variant[]; partnerVariants: Variant[]; activeType: StakeholderKind; activeVariantId: string | null }
const MAX_UNDO_ENTRIES = 50

const LAYER_TYPE_LABEL: Record<Layer['type'], string> = { image: 'Image', photo_slot: 'Photo/Logo Slot', text: 'Text', speaker_area: 'Speaker Area', speaker_grid: 'Speaker Grid' }

// Speaker text-layer fields that are actually backed by a PlaceholderProfile/
// GlobalPlaceholderDefault value (2026-09-27) — 'tier' and 'custom' are
// deliberately excluded, they never read from either (see resolveTextValue in
// composite.ts: 'custom' always uses the layer's own static value, 'tier'
// falls back to it too). Used to auto-filter the "Edit Placeholder" panel
// down to just the fields THIS variant's own layers actually use, instead of
// always showing all 8 regardless of what the variant is built from.
const SPEAKER_PLACEHOLDER_FIELDS = ['name', 'title', 'company', 'country', 'headline_lead', 'headline_emphasis', 'headline_trail', 'headline_full'] as const

// Mirrors composite.ts's DEFAULT_MAX_LINES — kept here too (not imported)
// since it's just the starting value for a freshly-added layer, not a
// runtime fallback; the two are allowed to diverge without breaking anything.
const DEFAULT_MAX_LINES_BY_FIELD: Record<TextLayer['field'], number> = {
  name: 3, title: 2, company: 2, country: 1, tier: 2, custom: 2,
  headline_lead: 2, headline_emphasis: 3, headline_trail: 2, headline_full: 4, session_type: 1, session_title: 3, session_stage: 1,
}

// Editor-local — maps a text layer's `field` to the content-type slug the
// brand-rules resolver understands (app/lib/branding/brand-rules.ts). This
// is presentation-editor business logic (what a "name" field usually looks
// like on a card), not general brand-rules logic, so it stays here rather
// than in the shared library.
// Speaker badge (PVC card) sizes differ per event (DFFW: 54 x 85 mm trim + 3 mm bleed each side = 60 x 91 mm page), so the
// size is asked up front when the variant is created (2026-10-02) and everything uploaded afterwards must match it.
// The values below are only the form's starting point (DFFW's card). Design grid = ~300 ppi of the full page.
const BADGE_DEFAULT = { trim_w: 54, trim_h: 85, bleed: 3 }
const MEMENTO_DEFAULT = { trim_w: 152.4, trim_h: 228.6, bleed: 0 } // 6 × 9 in, no bleed (engraved on wood)
const BADGE_GRID_PPI = 300
const badgePage = (trimW: number, trimH: number, bleed: number) => ({ width_mm: +(trimW + 2 * bleed).toFixed(2), height_mm: +(trimH + 2 * bleed).toFixed(2), bleed_mm: bleed })
const badgeGrid = (spec: { width_mm: number; height_mm: number }) => ({ w: Math.round((spec.width_mm / 25.4) * BADGE_GRID_PPI), h: Math.round((spec.height_mm / 25.4) * BADGE_GRID_PPI) })

const FIELD_TO_CONTENT_TYPE: Record<TextLayer['field'], string> = {
  name: 'heading', title: 'subheading', company: 'body', country: 'body', tier: 'body', custom: 'body',
  headline_lead: 'heading', headline_emphasis: 'heading', headline_trail: 'heading', headline_full: 'heading', session_type: 'body', session_title: 'heading', session_stage: 'body',
}

function newLayer(type: Layer['type'], activeType: StakeholderKind, canvasWidth: number, canvasHeight: number, fontSuggestion?: ResolvedFont | null, category?: Variant['category']): Layer {
  const id = crypto.randomUUID()
  // Image layers are always full-bleed background/overlay art pre-sized by
  // the design team to the variant's exact canvas — default to that instead
  // of an arbitrary box, since there's no manual resize UI for this layer type.
  if (type === 'speaker_area') return { id, type: 'speaker_area', x: Math.round(canvasWidth * 0.046), y: Math.round(canvasHeight * 0.47), width: Math.round(canvasWidth * 0.908), height: Math.round(canvasHeight * 0.39), gap: 24, align: 'left', max_card_width: Math.round(canvasWidth * 0.215) }
  // Title card layout: speaker grid defaults to lower ~40% of the canvas, 3 columns, 2 rows.
  if (type === 'speaker_grid') return { id, type: 'speaker_grid', x: Math.round(canvasWidth * 0.03), y: Math.round(canvasHeight * 0.57), width: Math.round(canvasWidth * 0.94), height: Math.round(canvasHeight * 0.38), columns: 3, max_rows: 2, gap_x: 24, gap_y: 20, card_min_width: 120, card_max_width: Math.round(canvasWidth * 0.3) }
  if (type === 'image') return { id, type: 'image', asset_url: '', x: 0, y: 0, width: canvasWidth, height: canvasHeight }
  if (type === 'photo_slot') {
    // A website_photo variant's Photo/Logo Slot is ALWAYS the full canvas
    // (2026-08-21, per Madhu) — this category has no other layer sharing
    // the frame with it, unlike a Promo variant's photo slot, which is
    // typically a smaller inset within a larger poster (400x400 stays the
    // sensible default there).
    const full = category === 'website_photo' || category === 'badge' || category === 'memento' || category === 'stage_screen' || category === 'thumbnail_card'
    return { id, type: 'photo_slot', source: activeType === 'speaker' ? 'speaker_photo' : 'partner_logo', x: 0, y: 0, width: full ? canvasWidth : 400, height: full ? canvasHeight : 400 }
  }
  const field: TextLayer['field'] = activeType === 'speaker' ? 'name' : 'custom'
  const maxLines = DEFAULT_MAX_LINES_BY_FIELD[field]
  const fontSize = 32
  const width = Math.round(canvasWidth * 0.6)
  const height = Math.round(maxLines * fontSize * 1.2)
  // Brand-rules suggestion (app/lib/branding/brand-rules.ts) — a default
  // for a NEW layer only, never touches an existing saved layer's choice.
  // Absent/no-match leaves font_family undefined, byte-identical to today's
  // behavior (generic sans-serif fallback at render time).
  const font_family = fontSuggestion
    ? { family_name: fontSuggestion.family_name, regular_url: fontSuggestion.regular_url, bold_url: fontSuggestion.bold_url, weights: fontSuggestion.weights }
    : undefined
  const font_weight: TextLayer['font_weight'] = fontSuggestion?.weight ?? 'normal'
  return { id, type: 'text', field, value: activeType === 'partner' ? 'LEAD SPONSOR' : undefined, x: 40, y: 40, width, height, max_lines: maxLines, font_size: fontSize, font_color: '#FFFFFF', font_family, font_weight, align: 'left' }
}

// The "New Variant" picker: seven kinds grouped into three short lists (a long single column no longer fitted on screen).
type PickerItem = readonly [string, string, string]
/* Thumbnail templates live in their own console tab; the older hand-built title-card / lower-third variants are superseded
   by the Title Cards and Lower Thirds tabs, so neither shows in the general Variants list. */
const THUMB_CATEGORIES = new Set(['thumbnail_card', 'thumbnail_layout'])
const SUPERSEDED_CATEGORIES = new Set(['title_card_layout', 'title_card_card', 'lower_third'])
const variantInTab = (category: string | undefined, tab: ConsoleTab) =>
  tab === 'thumbnails' ? THUMB_CATEGORIES.has(category ?? '') : !THUMB_CATEGORIES.has(category ?? '') && !SUPERSEDED_CATEGORIES.has(category ?? '')
const pickerKeyInTab = (key: string, tab: ConsoleTab) =>
  tab === 'thumbnails' ? key.startsWith('thumbnail_') : !key.startsWith('thumbnail_') && !SUPERSEDED_CATEGORIES.has(key)

const variantPickerGroups = (activeType: StakeholderKind): { title: string; items: PickerItem[] }[] => [
  { title: 'Social creatives', items: [
    ['promo', 'Promo', 'Org’s own channel-publish flow'],
    ['self_promo', 'Self Promo', 'Emailed to the speaker for them to post'],
  ] },
  { title: 'Website and screens', items: [
    ['website_photo', 'Website Photo', `Square speaker card photo, ${CLEANING_CYCLE_CANVAS_SIZE}x${CLEANING_CYCLE_CANVAS_SIZE}`],
    ...(activeType === 'speaker' ? [['stage_screen', 'Stage Screen Card', 'Speaker card for the stage-screen graphic: layers from branding, photo, name / title / company stacked bottom-up'] as PickerItem] : []),
    ...(activeType === 'speaker' ? [
      ['table_screen', 'Table Screen Card', 'The small screen beside a speaker’s seat: the name over the branding, with a MODERATOR tag for the moderator. 1080×1920'] as PickerItem,
      ['thumbnail_card', 'Thumbnail Card', 'One speaker card for the YouTube session thumbnails (1024×1024): photo, name, company, moderator label'] as PickerItem,
      ['thumbnail_layout_keynote', 'Thumbnail Layout — Keynote', 'YouTube thumbnail background (1920×1080): tag, title on the left, one large card on the right'] as PickerItem,
      ['thumbnail_layout_fireside', 'Thumbnail Layout — Fireside chat', 'YouTube thumbnail background (1920×1080): tag and title across the top, cards in one row below'] as PickerItem,
      ['thumbnail_layout_panel', 'Thumbnail Layout — Panel', 'YouTube thumbnail background (1920×1080): tag and title across the top, up to six cards in one row below'] as PickerItem,
      ['table_standby', 'Table Screen — standby', 'What the table screens show between sessions: the event logo on the common background. 1080×1920'] as PickerItem,
    ] : []),
  ] },
  ...(activeType === 'speaker' ? [{ title: 'Session videos', items: [
    ['title_card_layout', 'Title Card — Layout', 'Full-screen background shown at the start of the session video (1920×1080)'] as PickerItem,
    ['title_card_card', 'Title Card — Speaker Card', 'Speaker card composited over the title card layout (name, title, photo)'] as PickerItem,
    ['lower_third', 'Lower Third', 'Name bug shown over the speaker during the session (1920×1080, transparent)'] as PickerItem,
  ] }] : []),
  { title: 'Print and keepsakes', items: [
    ['badge', 'Speaker Badge (print)', 'PVC card — you set the size next; vector layers uploaded as PDFs'],
    ['common_badge', 'Common badge (print)', 'One finished artwork, no names — printed in a quantity (security, protocol, organiser…). You set the size, then upload the one artwork PDF'],
    ['memento', 'Speaker Memento (photo cut-out)', 'Transparent PNG of the speaker for the memento vendor — you set the size, then upload a reference layer'],
    ['memento_print', 'Speaker Memento (print)', 'Printable vector PDF: a background layer uploaded as PDF + the speaker photo — you set the page size next (6 × 9 in, no bleed)'],
  ] },
]

// A new Stage Screen card: the speaker photo slot over the whole canvas, then name, job title and company stacked bottom-up from 90 px above the bottom edge
// (company anchors the stack; title stacks above company, name above title). Branding adds image layers (background, gradient, top design), moves the
// photo, restyles each text layer and may add a Country layer (see the on-page hint). Canvas defaults to 1024 x 1536 and is editable.
function stageScreenStarter(): Variant {
  const W = 1024, H = 1536, SIDE = 70, BOTTOM = 90
  const photo = newLayer('photo_slot', 'speaker', W, H, null, 'stage_screen')
  const text = (field: TextLayer['field'], size: number, weight: number, maxLines: number, upper: boolean): TextLayer => {
    const t = newLayer('text', 'speaker', W, H) as TextLayer
    // eslint-disable-next-line no-restricted-syntax -- default text colour of a new template layer (baked into the exported PNG), like newLayer()
    return { ...t, field, x: SIDE, width: W - SIDE * 2, max_lines: maxLines, font_size: size, height: Math.round(maxLines * size * 1.25), font_weight: weight, align: 'center', uppercase: upper, font_color: '#FFFFFF', allow_shrink: true }
  }
  const company = text('company', 50, 600, 2, false), title = text('title', 50, 400, 2, false), name = text('name', 76, 700, 3, true)
  company.y = H - BOTTOM - company.height
  title.snap_above_layer_id = company.id; title.snap_gap = 14; title.y = company.y - 14 - title.height
  name.snap_above_layer_id = title.id; name.snap_gap = 30; name.y = title.y - 30 - name.height
  return { id: crypto.randomUUID(), name: 'Stage screen card', category: 'stage_screen', canvas_width: W, canvas_height: H, layers: [photo, name, title, company] }
}

// A new Thumbnail Card (YouTube session thumbnails, docs/build_suggestions/session-thumbnails.md): ONE speaker card, 1024 x 1024 by default. The speaker photo slot fills the card; the name and
// company stack bottom-up from the bottom edge. Branding adds the background, the frame / name panel as Image layers, and a Moderator label (+ Moderator Tag, shown for moderators only).
// The card is drawn at its final size on the thumbnail, so everything here scales; the name is kept at a readable size by the renderer.
function thumbnailCardStarter(): Variant {
  const W = 1024, H = 1024, SIDE = 40, BOTTOM = 36
  const photo = newLayer('photo_slot', 'speaker', W, H, null, 'thumbnail_card')
  const text = (field: TextLayer['field'], size: number, weight: number, maxLines: number, upper: boolean): TextLayer => {
    const t = newLayer('text', 'speaker', W, H) as TextLayer
    // eslint-disable-next-line no-restricted-syntax -- default text colour of a new template layer (baked into the exported PNG), like newLayer()
    return { ...t, field, x: SIDE, width: W - SIDE * 2, max_lines: maxLines, font_size: size, height: Math.round(maxLines * size * 1.25), font_weight: weight, align: 'left', uppercase: upper, font_color: '#FFFFFF', allow_shrink: true }
  }
  const company = text('company', 44, 400, 1, true), name = text('name', 76, 700, 2, false)   // mixed case: full names (government titles) fit two lines far more often than in capitals
  company.y = H - BOTTOM - company.height
  name.snap_above_layer_id = company.id; name.snap_gap = 10; name.y = company.y - 10 - name.height
  return { id: crypto.randomUUID(), name: 'Thumbnail card', category: 'thumbnail_card', canvas_width: W, canvas_height: H, layers: [photo, name, company] }
}

// A new Thumbnail Layout (1920 x 1080): the background image, the session-type tag (a pill sized to its text), the session title (one colour, shrinks to fit its box) and the speaker area
// (the box the cards are placed in, one row). One per layout kind. Branding adds the header and footer art as Image layers underneath and positions everything.
function thumbnailLayoutStarter(kind: 'keynote' | 'fireside' | 'panel'): Variant {
  const W = 1920, H = 1080, LEFT = 88
  const bg = newLayer('image', 'speaker', W, H)
  const keynote = kind === 'keynote'
  const text = (field: TextLayer['field'], x: number, y: number, width: number, height: number, size: number, weight: number, maxLines: number): TextLayer => {
    const t = newLayer('text', 'speaker', W, H) as TextLayer
    // eslint-disable-next-line no-restricted-syntax -- default text colour of a new template layer (baked into the exported PNG), like newLayer()
    return { ...t, field, x, y, width, height, max_lines: maxLines, font_size: size, font_weight: weight, align: 'left', font_color: '#FFFFFF', allow_shrink: true }
  }
  const tag = text('session_type', LEFT, keynote ? 308 : 184, 600, 56, 28, 700, 1)
  // eslint-disable-next-line no-restricted-syntax -- default pill colours of a new template layer (baked into the exported PNG)
  tag.uppercase = true; tag.font_color = '#0A1F28'; tag.pill = { fill: '#25E3D5', padding_x: 18, padding_y: 8, radius: 6 }
  const title = text('session_title', LEFT, keynote ? 392 : 262, keynote ? 900 : 1744, keynote ? 380 : 220, keynote ? 128 : 100, 700, keynote ? 3 : 2)
  title.min_font_size = keynote ? 56 : 52
  const area = newLayer('speaker_area', 'speaker', W, H) as SpeakerAreaLayer
  Object.assign(area, keynote ? { x: 1152, y: 204, width: 680, height: 680, max_card_width: 680 } : { x: LEFT, y: 508, width: 1744, height: 420, max_card_width: 412 })
  const label = kind === 'keynote' ? 'Keynote' : kind === 'fireside' ? 'Fireside chat' : 'Panel'
  return { id: crypto.randomUUID(), name: `Thumbnail layout — ${label}`, category: 'thumbnail_layout', thumbnail_layout_kind: kind, canvas_width: W, canvas_height: H, layers: [bg, tag, title, area] }
}

// A new Table Screen card (the small portrait screen beside each speaker's seat): the speaker's NAME over the branding, and a MODERATOR tag above it for the moderator only. Branding adds the
// background and logo as Image layers underneath, and restyles both text layers. The name is anchored by its bottom edge (a long name grows upward, never off the screen); the tag stacks above
// it. `standby` makes the standby screen instead: just an Image layer (event logo on the common background), no person.
function tableScreenStarter(standby: boolean): Variant {
  const W = 1080, H = 1920, SIDE = 80
  const bg = newLayer('image', 'speaker', W, H)
  if (standby) return { id: crypto.randomUUID(), name: 'Table screen — standby', category: 'table_screen', table_standby: true, canvas_width: W, canvas_height: H, layers: [bg] }
  const text = (field: TextLayer['field'], size: number, weight: number, maxLines: number, upper: boolean): TextLayer => {
    const t = newLayer('text', 'speaker', W, H) as TextLayer
    // eslint-disable-next-line no-restricted-syntax -- default text colour of a new template layer (baked into the exported PNG), like newLayer()
    return { ...t, field, x: SIDE, width: W - SIDE * 2, max_lines: maxLines, font_size: size, height: Math.round(maxLines * size * 1.25), font_weight: weight, align: 'center', uppercase: upper, font_color: '#FFFFFF', allow_shrink: true }
  }
  const name = text('name', 84, 700, 3, false)
  name.y = 1180 - name.height
  const tag = { ...text('custom', 44, 600, 1, true), value: 'Moderator', show_for: 'moderator' as const }
  tag.snap_above_layer_id = name.id; tag.snap_gap = 28; tag.y = name.y - 28 - tag.height
  return { id: crypto.randomUUID(), name: 'Table screen card', category: 'table_screen', canvas_width: W, canvas_height: H, layers: [bg, name, tag] }
}

// Fills in width/height/max_lines for any text layer saved before Phase C
// v5 (real production variants predate this — e.g. Sir Alistair Raymond
// Pemberton's "Speaking At" variant), purely so its box is visible/
// draggable immediately on load. Applied once at fetch time, NOT inside
// mutate() — merely opening an old variant must not mark it dirty and
// eligible to save; only a real edit (typing a field, dragging a box)
// should. If the MM never touches the layer, the same defaulting logic
// also runs server-side at render time (composite.ts), so nothing here
// is the only source of truth for what actually gets composited.
function normalizeVariantTextLayers(variant: Variant): Variant {
  return {
    ...variant,
    layers: variant.layers.map(layer =>
      layer.type === 'text' ? withTextLayerDefaults(layer, { width: variant.canvas_width, height: variant.canvas_height }) : layer
    ),
  }
}

export default function CreativeTemplatesAdminPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: eventId } = use(params)
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>(() => { const t = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null; return t && t in CONSOLE_TAB_KEY ? (t as ConsoleTab) : 'variants' })

  // Which areas of the console this person may use (Variants / Stage Speaker Pic / Access Control) — see app/lib/access/admin-console.ts.
  const [allowedTabs, setAllowedTabs] = useState<ConsoleTab[] | null>(null)
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const d = await fetch(`/api/events/access/me?event_id=${eventId}`).then(r => r.json()).catch(() => ({ permissions: [] }))
      if (!cancelled) setAllowedTabs(consoleTabsFor(new Set<string>(d.permissions ?? [])))
    })()
    return () => { cancelled = true }
  }, [eventId])
  const activeTab: ConsoleTab = allowedTabs && !allowedTabs.includes(consoleTab) ? (allowedTabs[0] ?? consoleTab) : consoleTab

  const [loading, setLoading] = useState(true)
  const [speakerVariants, setSpeakerVariants] = useState<Variant[]>([])
  const [partnerVariants, setPartnerVariants] = useState<Variant[]>([])
  const [activeType, setActiveType] = useState<StakeholderKind>('speaker')
  const [activeVariantId, setActiveVariantId] = useState<string | null>(null)
  const [newVariantPickerOpen, setNewVariantPickerOpen] = useState(false)
  const [badgeSetup, setBadgeSetup] = useState<{ kind: 'badge' | 'memento'; common?: boolean; trim_w: string; trim_h: string; bleed: string } | null>(null) // step 2 of New Variant > Speaker Badge / Speaker Memento (print)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  // "Copy this" asks where the copy goes: this event (the old behaviour) or another event's template editor.
  const [copyDialog, setCopyDialog] = useState<{ variantId: string; targets: { id: string; name: string; status: string | null; umbrella: string | null }[] | null; targetId: string; search: string; copying: boolean } | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [msgType, setMsgType] = useState<ToastType>('error')
  // Lifted out of LayerRow (was private per-row state) so LayerBoxOverlay
  // can highlight the same layer that's expanded in the accordion, and
  // clicking a box on the live preview can open its corresponding row.
  const [expandedLayerId, setExpandedLayerId] = useState<string | null>(null)
  const [textDiagnostics, setTextDiagnostics] = useState<Record<string, TextLayerDiagnostics>>({})
  // Only meaningful for category: 'website_photo' — see preview/route.ts's
  // top comment. null = not a website_photo variant / no issue to report.
  const [websitePhotoError, setWebsitePhotoError] = useState<string | null>(null)

  const [brandFonts, setBrandFonts] = useState<Array<BrandFontOption>>([])
  const [brandRules, setBrandRules] = useState<BrandRulesSnapshot>({ fonts: [] })
  // Reusable "Placeholder data" content (2026-07-31) — one profile per
  // stakeholder type, saved on the event alongside the variants themselves
  // (events.creative_template_config.placeholder), so every variant's
  // preview/ghost shares the same stand-in photo/name/title/company
  // instead of each hardcoding its own "Jane Doe" sample text.
  const [placeholderProfiles, setPlaceholderProfiles] = useState<{ speaker: PlaceholderProfile; partner: PlaceholderProfile }>({ speaker: {}, partner: {} })
  // Global (cross-event) placeholder default (2026-08-29) — independent of
  // eventId, fetched once alongside everything else in fetchAll() below.
  const [globalDefaults, setGlobalDefaults] = useState<{ speaker: GlobalPlaceholderDefault | null; partner: GlobalPlaceholderDefault | null }>({ speaker: null, partner: null })
  const [showPlaceholderPanel, setShowPlaceholderPanel] = useState(false)
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [quickPreviewOpen, setQuickPreviewOpen] = useState(false)
  const [artworkBusy, setArtworkBusy] = useState(false)
  const [artworkError, setArtworkError] = useState<string | null>(null)
  // Stale-while-revalidate (2026-07-31 UX pass, replacing the old debounced
  // auto-render): any layer/variant edit keeps showing the last render,
  // dimmed + badged, rather than clearing it outright — an old image there
  // is still useful context while a fresh one renders. Switching variant/
  // type DOES clear it outright (see the effect below) since the layout
  // itself just changed underneath it — an old image there would be
  // actively misleading, not just stale.
  const [previewStale, setPreviewStale] = useState(false)
  // Thumbnail layouts: the sample session the preview draws (type, title, how many placeholder speakers, first one a moderator). Kept in this browser per layout, never saved on the template.
  const [thumbSample, setThumbSample] = useState<{ type: string; title: string; count: number; moderator: boolean }>({ type: '', title: '', count: 1, moderator: false })
  const [thumbNote, setThumbNote] = useState<string | null>(null)
  const [titleCardSample, setTitleCardSample] = useState<{ type: string; stage: string; title: string; count: number; moderator: boolean }>({ type: '', stage: '', title: '', count: 1, moderator: false })
  const [titleCardNote, setTitleCardNote] = useState<string | null>(null)
  const [previewRole, setPreviewRole] = useState<'speaker' | 'moderator'>('speaker')   // Table Screen cards: which kind of speaker the preview draws
  const previewReqIdRef = useRef(0)


  // Undo/redo (2026-07-31) — commit-point snapshots, not per-keystroke/
  // per-pointermove. Lives in refs (not state) since snapshots are pushed
  // imperatively from many call sites and don't themselves need to trigger
  // renders; undoCount/redoCount below are the render-triggering mirror,
  // used only to enable/disable the toolbar buttons.
  const undoStackRef = useRef<EditorSnapshot[]>([])
  const redoStackRef = useRef<EditorSnapshot[]>([])
  const [undoCount, setUndoCount] = useState(0)
  const [redoCount, setRedoCount] = useState(0)

  const variants = activeType === 'speaker' ? speakerVariants : partnerVariants
  const setVariants = activeType === 'speaker' ? setSpeakerVariants : setPartnerVariants
  const editorTab = activeTab === 'thumbnails' ? 'thumbnails' : 'variants'
  const shownVariants = variants.filter(v => variantInTab(v.category, editorTab))
  const activeVariant = shownVariants.find(v => v.id === activeVariantId) ?? null
  // Switching between Variants and Thumbnails: select the first variant that belongs to the tab; thumbnails are speaker-only.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep the selection inside the visible list
    if (editorTab === 'thumbnails' && activeType !== 'speaker') { setActiveType('speaker'); return }
    if (activeVariantId && shownVariants.some(v => v.id === activeVariantId)) return
    setActiveVariantId(shownVariants[0]?.id ?? null)
  }, [editorTab, activeType, activeVariantId, shownVariants])
  const thumbKind = activeVariant?.category === 'thumbnail_layout' ? (activeVariant.thumbnail_layout_kind ?? 'panel') : null
  const thumbVariantId = activeVariant?.category === 'thumbnail_layout' ? activeVariant.id : null
  useEffect(() => {
    if (!thumbVariantId || !thumbKind) return
    const def = { type: '', title: '', count: thumbKind === 'fireside' ? 2 : thumbKind === 'panel' ? 4 : 1, moderator: thumbKind !== 'keynote' }
    let saved: Partial<typeof def> = {}
    try { saved = JSON.parse(localStorage.getItem(`thumb-sample-${thumbVariantId}`) ?? '{}') } catch { /* private window: defaults */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restores this layout's own sample when switching to it
    setThumbSample({ ...def, ...saved }); setThumbNote(null)
  }, [thumbVariantId, thumbKind])
  function changeThumbSample(patch: Partial<{ type: string; title: string; count: number; moderator: boolean }>) {
    const next = { ...thumbSample, ...patch }
    setThumbSample(next); setPreviewStale(true)
    try { if (thumbVariantId) localStorage.setItem(`thumb-sample-${thumbVariantId}`, JSON.stringify(next)) } catch { /* not saved */ }
  }

  const titleCardLayoutId = activeVariant?.category === 'title_card_layout' ? activeVariant.id : null
  useEffect(() => {
    if (!titleCardLayoutId) return
    const def = { type: '', stage: '', title: '', count: 1, moderator: false }
    let saved: Partial<typeof def> = {}
    try { saved = JSON.parse(localStorage.getItem(`title-card-sample-${titleCardLayoutId}`) ?? '{}') } catch { /* private window: defaults */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restores this layout's own sample when switching to it
    setTitleCardSample({ ...def, ...saved }); setTitleCardNote(null)
  }, [titleCardLayoutId])
  function changeTitleCardSample(patch: Partial<{ type: string; stage: string; title: string; count: number; moderator: boolean }>) {
    const next = { ...titleCardSample, ...patch }
    setTitleCardSample(next); setPreviewStale(true)
    try { if (titleCardLayoutId) localStorage.setItem(`title-card-sample-${titleCardLayoutId}`, JSON.stringify(next)) } catch { /* not saved */ }
  }

  // Drag-to-reorder layers (2026-09-27, replacing ▲▼ buttons per Madhu —
  // same @dnd-kit/sortable pattern as FormSchemaEditor.tsx/speaker-order.
  const layerSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))

  async function fetchAll() {
    setLoading(true)
    const [configRes, fontsRes, brandRulesRes, globalDefaultsRes] = await Promise.all([
      fetch(`/api/events/templates?event_id=${eventId}`),
      fetch('/api/branding/fonts'),
      fetch('/api/branding/brand-rules'),
      fetch('/api/branding/placeholder-defaults'),
    ])
    const config: CreativeTemplateConfig | null = await configRes.json().catch(() => null)
    const loadedSpeakerVariants = (config?.speaker?.variants ?? []).map(normalizeVariantTextLayers)
    const loadedPartnerVariants = (config?.partner?.variants ?? []).map(normalizeVariantTextLayers)
    setSpeakerVariants(loadedSpeakerVariants)
    setPartnerVariants(loadedPartnerVariants)
    setPlaceholderProfiles({ speaker: config?.placeholder?.speaker ?? {}, partner: config?.placeholder?.partner ?? {} })
    const loadedGlobalDefaults = await globalDefaultsRes.json().catch(() => ({ speaker: null, partner: null }))
    setGlobalDefaults({ speaker: loadedGlobalDefaults.speaker ?? null, partner: loadedGlobalDefaults.partner ?? null })
    // Auto-select the first variant for the active tab on initial load — the
    // tab-switch effect below only fires when activeType *changes*, so
    // without this, a variant that already existed before this page load
    // never gets selected until the MM manually switches tabs and back.
    const initialList = activeType === 'speaker' ? loadedSpeakerVariants : loadedPartnerVariants
    setActiveVariantId(prev => prev ?? initialList[0]?.id ?? null)
    setBrandFonts(await fontsRes.json().catch(() => []))
    setBrandRules(await brandRulesRes.json().catch(() => ({ fonts: [] })))
    setDirty(false)
    setLoading(false)
  }

  // eslint-disable-next-line react-hooks/set-state-in-effect -- standard fetch-on-mount; matches app/admin/events/[id]/stakeholders/page.tsx's fetchAll effect
  useEffect(() => { fetchAll() }, [eventId])

  useEffect(() => {
    const list = activeType === 'speaker' ? speakerVariants : partnerVariants
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resets the selected variant on tab switch; a derived-state reset, not a fetch side effect, but the same standard pattern
    setActiveVariantId(list[0]?.id ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-select on tab switch, not on every variants edit
  }, [activeType])

  // On-demand preview (2026-07-31, replacing the old 500ms-debounced
  // auto-render-on-every-edit) — Madhu's explicit request: dragging/typing
  // only ever touches local state (already instant, no network involved),
  // the real Sharp render only fires on the "Generate Preview" button
  // below. The box layout just changed underneath whatever was rendered,
  // so an in-memory preview from a DIFFERENT variant would be actively
  // misleading — but THIS variant's own last saved preview
  // (last_preview_url, 2026-08-01) is exactly what belongs here, so restore
  // that instead of clearing to null. Not stale — it was generated against
  // and saved alongside this exact layer state, by definition, since save()
  // now always regenerates before persisting when previewStale (2026-08-21
  // fix — it used to just persist whatever was on screen even if stale,
  // which is what silently broke this guarantee).
  useEffect(() => {
    const list = activeType === 'speaker' ? speakerVariants : partnerVariants
    const v = list.find(x => x.id === activeVariantId)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restores this variant's own saved preview when switching to it; a derived-state reset, not a fetch side effect
    setPreviewDataUrl(v?.last_preview_url ?? null)
    setPreviewStale(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-run on variant/type switch, not on every speakerVariants/partnerVariants edit (would re-restore over in-progress local changes)
  }, [activeVariantId, activeType])

  async function generatePreview() {
    if (!activeVariant) return
    const reqId = ++previewReqIdRef.current
    setPreviewLoading(true)
    // Placeholder data only (2026-08-21, was also selectable against any
    // real speaker/partner for testing) — per Madhu: this editor's own
    // preview isn't the place to spot-check real stakeholder data, and the
    // photo half of "placeholder" already comes from whatever's uploaded as
    // the Photo/Logo Slot's own reference layer, so there was never a case
    // this couldn't already cover.
    const body: Record<string, unknown> = { event_id: eventId, stakeholder_type: activeType, variant: activeVariant, ...(activeVariant.category === 'table_screen' ? { preview_role: previewRole } : {}), ...(activeVariant.category === 'thumbnail_layout' ? { thumb_preview: { session_type: thumbSample.type, session_title: thumbSample.title, count: thumbSample.count, moderator: thumbSample.moderator } } : {}), ...(activeVariant.category === 'title_card_layout' ? { title_card_preview: { session_type: titleCardSample.type, session_stage: titleCardSample.stage, session_title: titleCardSample.title, count: titleCardSample.count, moderator: titleCardSample.moderator } } : {}) }
    const res = await fetch('/api/events/templates/preview', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    if (reqId !== previewReqIdRef.current) return // a newer click superseded this one — discard
    setPreviewDataUrl(res.ok ? data.preview_data_url : null)
    setPreviewStale(false)
    setThumbNote(res.ok && typeof data.thumb_note === 'string' ? data.thumb_note : null)
    setTitleCardNote(res.ok && typeof data.title_card_note === 'string' ? data.title_card_note : null)
    setTextDiagnostics(res.ok ? (data.text_diagnostics ?? {}) : {})
    // A failed render used to leave a silent blank preview; surface the server's reason instead.
    setWebsitePhotoError(!res.ok ? (data.error ?? `Preview failed (${res.status})`) : (activeVariant.category === 'website_photo' || activeVariant.category === 'memento') ? (data.website_photo_error ?? null) : null)
    setPreviewLoading(false)
  }

  function mutate(fn: (vs: Variant[]) => Variant[]) {
    setVariants(fn)
    setDirty(true)
  }

  // Undo/redo (2026-07-31) — push the PRE-edit snapshot at commit points
  // (discrete actions call this directly; drags/NumField edits call it
  // once at the start of a gesture/focus, see LayerBoxOverlay and NumField
  // below). A new edit always clears the redo stack — standard undo
  // semantics, redoing a since-diverged future doesn't make sense.
  function pushUndo() {
    undoStackRef.current.push({ speakerVariants, partnerVariants, activeType, activeVariantId })
    if (undoStackRef.current.length > MAX_UNDO_ENTRIES) undoStackRef.current.shift()
    redoStackRef.current = []
    setUndoCount(undoStackRef.current.length)
    setRedoCount(0)
  }

  // Discards the most recently pushed undo entry — used when a
  // focus→blur field edit turns out to be a no-op (value unchanged), so
  // the undo stack doesn't accumulate entries for edits that never happened.
  function discardLastUndo() {
    undoStackRef.current.pop()
    setUndoCount(undoStackRef.current.length)
  }

  function undo() {
    const entry = undoStackRef.current.pop()
    if (!entry) return
    redoStackRef.current.push({ speakerVariants, partnerVariants, activeType, activeVariantId })
    setSpeakerVariants(entry.speakerVariants)
    setPartnerVariants(entry.partnerVariants)
    setActiveType(entry.activeType)
    setActiveVariantId(entry.activeVariantId)
    setDirty(true)
    setUndoCount(undoStackRef.current.length)
    setRedoCount(redoStackRef.current.length)
  }

  function redo() {
    const entry = redoStackRef.current.pop()
    if (!entry) return
    undoStackRef.current.push({ speakerVariants, partnerVariants, activeType, activeVariantId })
    setSpeakerVariants(entry.speakerVariants)
    setPartnerVariants(entry.partnerVariants)
    setActiveType(entry.activeType)
    setActiveVariantId(entry.activeVariantId)
    setDirty(true)
    setUndoCount(undoStackRef.current.length)
    setRedoCount(redoStackRef.current.length)
  }

  // Global Cmd/Ctrl+Z / Cmd/Ctrl+Shift+Z — guarded against firing while
  // focus is in a text input/select so it never fights native field-level
  // undo (e.g. inside the variant name Input). Latest-ref pattern so the
  // listener is attached once ([] deps) but always calls the current
  // undo/redo closures (which capture fresh state every render).
  const undoRef = useRef(undo)
  const redoRef = useRef(redo)
  useEffect(() => {
    undoRef.current = undo
    redoRef.current = redo
  })

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const active = document.activeElement
      const isEditable = active instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)
      if (isEditable) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redoRef.current(); else undoRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Edit the badge's print size. Layer geometry is rescaled to the new design grid so the layout keeps its proportions;
  // uploaded PDFs (layers + common back) were made for the old size, so they are dropped and must be re-uploaded.
  function resizeBadge(print: NonNullable<Variant['print']>) {
    if (!activeVariant?.print) return
    const grid = badgeGrid(print)
    const sx = grid.w / activeVariant.canvas_width, sy = grid.h / activeVariant.canvas_height
    const pageChanged = Math.abs(print.width_mm - activeVariant.print.width_mm) > 0.01 || Math.abs(print.height_mm - activeVariant.print.height_mm) > 0.01
    const layers = activeVariant.layers.map(l => {
      const scaled = { ...l, x: Math.round(l.x * sx), y: Math.round(l.y * sy), width: Math.round(l.width * sx), height: Math.round(l.height * sy) } as Layer
      if (scaled.type === 'text') (scaled as TextLayer).font_size = Math.round(scaled.font_size * ((sx + sy) / 2))
      if (pageChanged && scaled.type === 'image') (scaled as ImageLayer).print_pdf_url = undefined
      return scaled
    })
    updateActiveVariant({
      canvas_width: grid.w, canvas_height: grid.h, layers,
      print: pageChanged ? { ...print, back_pdf_url: undefined, back_preview_url: undefined } : { ...activeVariant.print, ...print },
    })
  }

  async function downloadArtwork() {
    if (!activeVariant) return
    setArtworkBusy(true); setArtworkError(null)
    try {
      const res = await fetch('/api/events/templates/preview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event_id: eventId, stakeholder_type: activeType, variant: activeVariant, full_res: true, hide_reference_layers: true }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.preview_data_url) throw new Error(data.error ?? `Could not render the artwork (${res.status})`)
      downloadDataUrl(data.preview_data_url, artworkFileName(activeVariant))
    } catch (e) { setArtworkError(e instanceof Error ? e.message : 'Download failed.') }
    setArtworkBusy(false)
  }

  function updateActiveVariant(patch: Partial<Variant>) {
    if (!activeVariantId) return
    mutate(vs => vs.map(v => v.id === activeVariantId ? { ...v, ...patch } : v))
    // Every layer/variant edit (field change, drag, add/delete/reorder — all
    // funnel through here) invalidates whatever's currently rendered. Marks
    // stale rather than clearing outright — "keep showing the last render,
    // dimmed + badged" also brings the ghost overlay back for the active
    // layer so font/color/weight/position edits get instant client-side
    // feedback again without paying for a new server render on every
    // keystroke. save() now always regenerates first when this is true
    // (2026-08-21 fix), so a stale preview never gets silently persisted.
    if (previewDataUrl) setPreviewStale(true)
  }

  // Category picked FIRST, before a variant exists (2026-08-21, per Madhu)
  // — asking "Use: Promo/Self Promo/Website Photo" only after the fact (the
  // old flow) is exactly what let a Website Photo variant get built at the
  // wrong canvas size (1080x1350) by mistake, only caught once a layer
  // inside it was already wrong too. Gating on the choice up front means
  // canvas dimensions are correct from the variant's very first layer.
  function addVariant(category: 'promo' | 'self_promo' | 'website_photo' | 'badge' | 'memento' | 'stage_screen' | 'table_screen' | 'thumbnail_card' | 'thumbnail_layout' | 'title_card_layout' | 'title_card_card' | 'lower_third', badgeSpec?: { width_mm: number; height_mm: number; bleed_mm: number }, common?: boolean, tableStandby?: boolean, thumbKind?: 'keynote' | 'fireside' | 'panel') {
    pushUndo()
    const size = category === 'website_photo' ? CLEANING_CYCLE_CANVAS_SIZE : null
    // Badge (2026-10-02): page = trim + bleed, entered in the setup step; canvas = that page at ~300 ppi.
    const badge = category === 'badge' && !!badgeSpec
    const mementoPrint = category === 'memento' && !!badgeSpec
    const grid = badge || mementoPrint ? badgeGrid(badgeSpec!) : null
    const stage = category === 'stage_screen'
    const commonBadge = badge && !!common
    const variant: Variant = category === 'thumbnail_card' ? thumbnailCardStarter() : category === 'thumbnail_layout' ? thumbnailLayoutStarter(thumbKind ?? 'panel') : category === 'table_screen' ? tableScreenStarter(!!tableStandby) : stage ? stageScreenStarter() : {
      id: crypto.randomUUID(), name: commonBadge ? 'Common badge' : badge ? 'Speaker badge' : mementoPrint ? 'Speaker memento (print)' : category === 'memento' ? 'Speaker memento' : 'Untitled Variant', category,
      canvas_width: grid ? grid.w : category === 'memento' ? 1024 : (category === 'title_card_layout' || category === 'title_card_card' || category === 'lower_third') ? 1920 : size ?? 1080,
      canvas_height: grid ? grid.h : category === 'memento' ? 1024 : (category === 'title_card_layout' || category === 'title_card_card' || category === 'lower_third') ? 1080 : size ?? 1350,
      layers: category === 'memento' ? [newLayer('photo_slot', activeType, grid ? grid.w : 1024, grid ? grid.h : 1024, null, 'memento')] : commonBadge ? [newLayer('image', activeType, grid!.w, grid!.h)] : [],
      ...(badge || mementoPrint ? { print: { ...badgeSpec! } } : {}),
      ...(commonBadge ? { common: true } : {}),
    }
    mutate(vs => [...vs, variant])
    setActiveVariantId(variant.id)
    setNewVariantPickerOpen(false)
    setBadgeSetup(null)
  }

  // Persists immediately (2026-08-19) rather than just staging a local
  // edit — a "Delete" button that silently reverts on refresh unless the
  // user separately remembers to click "Save Changes" reads as a bug, not
  // an unsaved draft. mutate()'s normal dirty-staging is right for every
  // other edit here (name/layers/etc — those are genuinely drafts you're
  // still composing), but a destructive action should behave destructively.
  async function deleteVariant(id: string) {
    const variant = variants.find(v => v.id === id)
    if (!variant) return
    if (!confirm(`Delete variant "${variant.name || 'Untitled Variant'}" and its ${variant.layers.length} layer${variant.layers.length === 1 ? '' : 's'}?`)) return
    pushUndo()
    const newVariants = variants.filter(v => v.id !== id)
    setVariants(newVariants)
    if (activeVariantId === id) setActiveVariantId(null)
    setDirty(true)
    setSaving(true)
    const res = await fetch('/api/events/templates/variants', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_id: eventId, stakeholder_type: activeType, variants: newVariants }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) setDirty(false)
    else { setMsgType('error'); setMsg(data.error || 'Delete failed to save — click "Save Changes" to retry.') }
    setSaving(false)
  }

  // "Copy this" (2026-09-22, per Madhu — building several variants that only
  // differ subtly, e.g. a handful of near-identical Website Photo looks, was
  // otherwise rebuilding every layer from scratch each time). Staged as a
  // normal dirty edit like addVariant(), NOT persisted immediately like
  // deleteVariant() — it's not destructive, and the point is to immediately
  // keep tweaking the copy before saving. Layer ids are freshly minted (not
  // reused from the source) since they're the join key `snap_below_layer_id`
  // uses within a variant — reusing them verbatim would leave the copy's
  // snap references pointing at the ORIGINAL variant's now-foreign layer ids
  // once those diverge, so every layer gets a new id and any snap_below
  // reference is rewritten through the same old-id -> new-id map.
  async function openCopyDialog(variantId: string) {
    setCopyDialog({ variantId, targets: null, targetId: '', search: '', copying: false })
    const res = await fetch(`/api/events/templates/copy-targets?exclude=${eventId}`)
    const data = await res.json().catch(() => null)
    if (!res.ok || !Array.isArray(data)) {
      setCopyDialog(null); setMsgType('error'); setMsg(data?.error || 'Could not load the event list.'); return
    }
    setCopyDialog(d => d && d.variantId === variantId ? { ...d, targets: data } : d)
  }

  function copyHere() {
    if (!copyDialog) return
    duplicateVariant(copyDialog.variantId)
    setCopyDialog(null)
  }

  async function copyToOtherEvent() {
    if (!copyDialog?.targetId) return
    const variant = variants.find(v => v.id === copyDialog.variantId)
    if (!variant) return
    setCopyDialog({ ...copyDialog, copying: true })
    const res = await fetch('/api/events/templates/copy-variant', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source_event_id: eventId, target_event_id: copyDialog.targetId, stakeholder_type: activeType, variant }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) {
      setMsgType('success'); setMsg(`Copied to ${data.target_event_name} as "${data.new_variant_name}" (${data.files_copied} file${data.files_copied === 1 ? '' : 's'} copied). Open that event's template editor to swap in its design layers.`)
      setCopyDialog(null)
    } else {
      setMsgType('error'); setMsg(data.error || 'Copy failed.')
      setCopyDialog(d => d ? { ...d, copying: false } : d)
    }
  }

  function duplicateVariant(id: string) {
    const variant = variants.find(v => v.id === id)
    if (!variant) return
    pushUndo()
    const idMap = new Map(variant.layers.map(l => [l.id, crypto.randomUUID()]))
    const layers = variant.layers.map(l => ({
      ...l,
      id: idMap.get(l.id)!,
      ...(l.type === 'text' && l.snap_below_layer_id ? { snap_below_layer_id: idMap.get(l.snap_below_layer_id) } : {}),
      ...(l.type === 'text' && l.snap_above_layer_id ? { snap_above_layer_id: idMap.get(l.snap_above_layer_id) } : {}),
    }))
    const duplicate: Variant = { ...variant, id: crypto.randomUUID(), name: `${variant.name || 'Untitled Variant'} copy`, layers }
    mutate(vs => {
      const index = vs.findIndex(v => v.id === id)
      const next = [...vs]
      next.splice(index + 1, 0, duplicate)
      return next
    })
    setActiveVariantId(duplicate.id)
  }

  function addPreviewLayer() {
    if (!activeVariant) return
    pushUndo()
    const layer: ImageLayer = { id: crypto.randomUUID(), type: 'image', asset_url: '', x: 0, y: 0, width: activeVariant.canvas_width, height: activeVariant.canvas_height, reference_only: true, reference_opacity: 0.5 }
    updateActiveVariant({ layers: [...activeVariant.layers, layer] })
    setExpandedLayerId(layer.id)
  }

  function addLayer(type: Layer['type']) {
    if (!activeVariant) return
    pushUndo()
    // Mirrors newLayer()'s own field derivation (it isn't passed in) so the
    // brand-rules lookup matches the field the new layer will actually get.
    const field: TextLayer['field'] = activeType === 'speaker' ? 'name' : 'custom'
    const fontSuggestion = type === 'text' ? brandRules.fonts.find(f => f.content_type === FIELD_TO_CONTENT_TYPE[field]) ?? null : null
    const layer = newLayer(type, activeType, activeVariant.canvas_width, activeVariant.canvas_height, fontSuggestion, activeVariant.category)
    updateActiveVariant({ layers: [...activeVariant.layers, layer] })
    // Auto-expand the new layer and collapse whatever was open (2026-08-02,
    // real confusion caught live) — previously the new row landed collapsed
    // at the bottom while the old one stayed open, so clicking "+ ..." looked
    // like it did nothing for a moment.
    setExpandedLayerId(layer.id)
  }

  // Table Screen cards: one click adds the MODERATOR tag — a text layer shown for moderators only, in the name layer's font and colour, stacked above the name. Restyle it like any layer.
  function addModeratorTag() {
    if (!activeVariant) return
    pushUndo()
    const name = activeVariant.layers.find((l): l is TextLayer => l.type === 'text' && l.field === 'name')
    const t = newLayer('text', activeType, activeVariant.canvas_width, activeVariant.canvas_height) as TextLayer
    const size = name ? Math.max(24, Math.round(name.font_size * 0.5)) : 44, height = Math.round(size * 1.25), gap = 28
    const tag: TextLayer = {
      ...t, field: 'custom', value: 'Moderator', uppercase: true, show_for: 'moderator', max_lines: 1, font_size: size, height, font_weight: 600, allow_shrink: true,
      ...(name ? { x: name.x, width: name.width, align: name.align, font_color: name.font_color, font_family: name.font_family, y: Math.max(0, name.y - gap - height), snap_above_layer_id: name.id, snap_gap: gap } : { align: 'center' as const }),
    }
    updateActiveVariant({ layers: [...activeVariant.layers, tag] })
    setExpandedLayerId(tag.id)
  }

  function updateLayer(layerId: string, patch: Partial<Layer>) {
    if (!activeVariant) return
    updateActiveVariant({
      layers: activeVariant.layers.map(l => {
        if (l.id !== layerId) return l
        if (l.type !== 'photo_slot' || !l.alignment || 'alignment' in patch) {
          // No adjustment needed: not a photo_slot, has no alignment yet, or
          // this patch already carries its own `alignment` (a fresh
          // reference upload or a head-marker drag) — don't clobber
          // reference dims/ratios that call site just deliberately set.
          return { ...l, ...patch } as Layer
        }
        const pl = l as PhotoSlotLayer
        const alignment = pl.alignment!
        const hasSize = 'width' in patch || 'height' in patch
        const hasOrigin = 'x' in patch || 'y' in patch
        // A drag that changes BOTH origin (x/y) AND size (width/height) in
        // the same gesture is a resize-from-a-west/north handle — the box's
        // OWN top-left corner moving is what makes the west/north edge
        // "extend." A drag that changes ONLY origin (no size) is a plain
        // move, where the content SHOULD travel with the box — no
        // compensation there, that's correct as-is.
        const isEdgeResize = hasSize && hasOrigin
        const refW = alignment.reference_box_width ?? pl.width
        const refH = alignment.reference_box_height ?? pl.height
        // Real bug found live (2026-08-16, Madhu): dragging the box's west
        // edge to add room on the left also dragged the speaker photo left
        // with it. Cause: target_head_center_x/y are ratios of the FROZEN
        // reference box, applied on top of the box's OWN origin (layer.x/y)
        // at composite time — moving x without compensating shifts the
        // photo's absolute canvas position by exactly as much as the origin
        // moved. Compensating here (only for a genuine edge-resize, not a
        // move) keeps the head/photo pinned at its existing absolute
        // position while the box's edge — and the extra room it reveals —
        // moves independently, matching south/east resize (which never
        // touches x/y, so never needed this).
        const dx = isEdgeResize ? (patch.x as number ?? pl.x) - pl.x : 0
        const dy = isEdgeResize ? (patch.y as number ?? pl.y) - pl.y : 0
        const needsFreeze = !alignment.reference_box_width || !alignment.reference_box_height
        if (!isEdgeResize && !(hasSize && needsFreeze)) return { ...l, ...patch } as Layer
        return {
          ...l, ...patch,
          alignment: {
            ...alignment,
            target_head_center_x: alignment.target_head_center_x - dx / refW,
            target_head_center_y: alignment.target_head_center_y - dy / refH,
            reference_box_width: refW,
            reference_box_height: refH,
          },
        } as Layer
      }),
    })
  }

  function deleteLayer(layerId: string) {
    if (!activeVariant) return
    pushUndo()
    // a deleted text layer must not leave a stale snap / stack link on another layer (it would still change where that layer's text sits)
    updateActiveVariant({ layers: activeVariant.layers.filter(l => l.id !== layerId).map(l => (l.type === 'text' && (l.snap_below_layer_id === layerId || l.snap_above_layer_id === layerId) ? { ...l, ...(l.snap_below_layer_id === layerId ? { snap_below_layer_id: undefined } : {}), ...(l.snap_above_layer_id === layerId ? { snap_above_layer_id: undefined } : {}) } : l)) })
  }

  function reorderLayers(activeId: string, overId: string) {
    if (!activeVariant || activeId === overId) return
    const layers = activeVariant.layers
    const oldIdx = layers.findIndex(l => l.id === activeId)
    const newIdx = layers.findIndex(l => l.id === overId)
    if (oldIdx === -1 || newIdx === -1) return
    pushUndo()
    updateActiveVariant({ layers: arrayMove(layers, oldIdx, newIdx) })
  }

  function onLayerDragEnd(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return
    reorderLayers(String(e.active.id), String(e.over.id))
  }

  async function savePlaceholder(profile: PlaceholderProfile) {
    const res = await fetch('/api/events/templates/placeholder', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_id: eventId, stakeholder_type: activeType, placeholder: profile }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) {
      setPlaceholderProfiles(p => ({ ...p, [activeType]: profile }))
      setMsgType('success'); setMsg('Placeholder saved.')
    } else {
      setMsgType('error'); setMsg(data.error || 'Placeholder save failed.')
    }
  }

  async function save() {
    setSaving(true)

    // Real bug found live (2026-08-21) — a stale preview (dimmed, badged
    // "Stale — click Generate Preview" on screen) could still get persisted
    // as-is here, since this function only ever looked at whatever
    // previewDataUrl currently held, never at previewStale. Reload later —
    // this file's own restore-on-mount effect above trusts last_preview_url
    // as "generated against and saved alongside this exact layer state, by
    // definition" — and that promise was false: the persisted image
    // silently didn't match the config it was saved next to (e.g. Upload
    // Reference Layer, then Save Changes without re-clicking Generate
    // Preview first). Regenerating here when stale, rather than requiring
    // the producer to remember an extra manual step, is what actually keeps
    // that invariant true instead of just documenting it.
    // Local, not just the React state read below — setPreviewDataUrl here
    // wouldn't be visible until next render, and the upload step right
    // after this needs the FRESH value in the same synchronous call.
    let freshPreviewDataUrl = previewDataUrl
    if (activeVariant && previewStale) {
      const body: Record<string, unknown> = { event_id: eventId, stakeholder_type: activeType, variant: activeVariant }
      const res = await fetch('/api/events/templates/preview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        freshPreviewDataUrl = data.preview_data_url
        setPreviewDataUrl(data.preview_data_url)
        setPreviewStale(false)
        setTextDiagnostics(data.text_diagnostics ?? {})
      }
    }

    // Persist whatever preview is currently on screen (2026-08-01) so
    // revisiting this variant later shows it immediately instead of "No
    // preview yet" — previewDataUrl otherwise only ever lived in client
    // React state, gone on refresh. A fresh, not-yet-persisted render is a
    // `data:` URL and needs uploading first; a previously-persisted one
    // (loaded from last_preview_url on mount, or from an earlier save this
    // session) is already a real URL and just carries straight through.
    let previewUrlToSave = activeVariant?.last_preview_url
    if (activeVariantId && freshPreviewDataUrl) {
      if (freshPreviewDataUrl.startsWith('data:')) {
        const blob = await (await fetch(freshPreviewDataUrl)).blob()
        const form = new FormData()
        form.append('file', blob, 'preview.png')
        form.append('event_id', eventId)
        form.append('variant_id', activeVariantId)
        const uploadRes = await fetch('/api/events/templates/save-preview', { method: 'POST', body: form })
        const uploadData = await uploadRes.json().catch(() => ({}))
        if (uploadRes.ok && uploadData.url) {
          previewUrlToSave = uploadData.url
          setPreviewDataUrl(uploadData.url) // swap local state to the persisted URL too, not left pointing at a throwaway data: URL
        }
      } else {
        previewUrlToSave = freshPreviewDataUrl
      }
    }
    const variantsToSave = activeVariantId
      ? variants.map(v => v.id === activeVariantId ? { ...v, last_preview_url: previewUrlToSave } : v)
      : variants

    const res = await fetch('/api/events/templates/variants', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_id: eventId, stakeholder_type: activeType, variants: variantsToSave }),
    })
    const data = await res.json().catch(() => ({}))
    // No success toast (2026-08-02, per Madhu) — the Save button itself
    // already flips to a disabled "Saved" state once `dirty` clears below,
    // which is the whole signal a save succeeded; a separate banner just
    // duplicated that and ate vertical space. Failures still need surfacing
    // here since nothing else shows them.
    if (res.ok) { setVariants(variantsToSave); setDirty(false) } else { setMsgType('error'); setMsg(data.error || 'Save failed.') }
    setSaving(false)
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)' }}>
      <PageHeader
        eyebrow="Event Workspace · Admin Console"
        title="Stakeholder Announcement Engine"
        description="Branding-team console — build and edit creative variants (layer stacks), and manage who has access to this tool."
        actions={allowedTabs ? (
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            {(activeTab === 'variants' || activeTab === 'thumbnails') && (
              <>
                <Button variant="ghost" onClick={undo} disabled={undoCount === 0} title="Undo (Cmd/Ctrl+Z)">↶ Undo</Button>
                <Button variant="ghost" onClick={redo} disabled={redoCount === 0} title="Redo (Cmd/Ctrl+Shift+Z)">↷ Redo</Button>
              </>
            )}
            <Button variant="ghost" onClick={() => setShowPlaceholderPanel(s => !s)}>
              {showPlaceholderPanel ? 'Close Placeholder' : 'Edit Placeholder'}
            </Button>
          </div>
        ) : undefined}
      />

      <div style={{ padding: '24px 32px' }}>
        <div style={{ display: 'flex', borderRadius: '8px', border: '1px solid var(--border)', overflow: 'hidden', width: 'fit-content', marginBottom: '20px' }}>
          {(allowedTabs ?? []).map(key => (
            <button key={key} onClick={() => setConsoleTab(key)}
              style={{
                padding: '7px 18px', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: '12.5px', fontWeight: 700,
                background: activeTab === key ? 'var(--card)' : 'transparent',
                color: activeTab === key ? 'var(--ink)' : 'var(--ink3)',
              }}>
              {CONSOLE_TAB_LABEL[key]}
            </button>
          ))}
        </div>

        {/* Placeholder panel — rendered here (below the tab bar) when on Stage / Title Cards / Access tabs.
            The Variants tab has its own inline placement in the preview column with variant-specific usedFields. */}
        {showPlaceholderPanel && allowedTabs && activeTab !== 'variants' && activeTab !== 'thumbnails' && (
          <div style={{ marginBottom: '20px', padding: '16px 20px', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '12px', display: 'grid', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--ink)' }}>Placeholder Speaker</span>
              <span style={{ fontSize: '12.5px', color: 'var(--ink3)' }}>Used in layout previews as a stand-in for real speakers.</span>
            </div>
            <PlaceholderSourceControl
              activeType="speaker"
              profile={placeholderProfiles.speaker}
              globalValue={globalDefaults.speaker}
              onSave={savePlaceholder}
              usedFields={new Set(SPEAKER_PLACEHOLDER_FIELDS)}
            />
          </div>
        )}

        {!allowedTabs ? (
          <div style={{ color: 'var(--ink3)' }}>Loading…</div>
        ) : activeTab === 'access' ? (
          <AccessTab moduleKey="sae" moduleLabel="Stakeholder Announcement Engine" />
        ) : activeTab === 'stage' ? (
          <StageSpeakerPicSettings eventId={eventId} />
        ) : activeTab === 'title_cards' ? (
          <TitleCardSettings eventId={eventId} />
        ) : activeTab === 'lower_thirds' ? (
          <LowerThirdSettings eventId={eventId} canEdit />
        ) : activeTab === 'shorts' ? (
          <ShortsSettings eventId={eventId} />
        ) : (
          <>
            <Toast message={msg} type={msgType} onClose={() => setMsg(null)} />

            {activeTab === 'thumbnails' && <div style={{ marginBottom: '20px' }}><ThumbnailTemplateSettings eventId={eventId} refreshKey={shownVariants.map(v => `${v.id}:${v.name}`).join('|')} /></div>}

            <div style={{ display: activeTab === 'thumbnails' ? 'none' : 'flex', borderRadius: '8px', border: '1px solid var(--border)', overflow: 'hidden', width: 'fit-content', marginBottom: '20px' }}>
              {(['speaker', 'partner'] as const).map(t => (
                <button key={t} onClick={() => setActiveType(t)}
                  style={{
                    padding: '7px 18px', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: '12.5px', fontWeight: 700,
                    background: activeType === t ? 'var(--card)' : 'transparent',
                    color: activeType === t ? 'var(--ink)' : 'var(--ink3)',
                  }}>
                  {t === 'speaker' ? 'Speaker' : 'Partner'}
                </button>
              ))}
            </div>

            {loading ? (
              <div style={{ color: 'var(--ink3)', fontSize: '13px' }}>Loading…</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: '180px minmax(0, 400px) 1fr', gap: '24px', alignItems: 'flex-start' }}>
                {/* Variant list */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {shownVariants.map(v => (
                    // A <div role="button">, not a real <button> (was one
                    // until the per-variant "Copy this" icon below needed its
                    // own separately-clickable <button> — two nested <button>
                    // elements are invalid HTML/a11y) — onKeyDown mirrors a
                    // real button's Enter/Space activation so keyboard nav
                    // still works.
                    <div key={v.id} role="button" tabIndex={0}
                      onClick={() => setActiveVariantId(v.id)}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActiveVariantId(v.id) } }}
                      style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px',
                        padding: '9px 8px 9px 12px', borderRadius: '8px', textAlign: 'left', cursor: 'pointer',
                        fontFamily: 'inherit', fontSize: '13px', fontWeight: 700,
                        background: activeVariantId === v.id ? 'var(--card)' : 'transparent',
                        color: activeVariantId === v.id ? 'var(--ink)' : 'var(--ink3)',
                      }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v.name || 'Untitled Variant'}</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                        <span style={{ fontSize: '11px', color: 'var(--ink4)' }}>{v.layers.length}</span>
                        <button
                          onClick={e => { e.stopPropagation(); openCopyDialog(v.id) }}
                          title="Copy this variant — into this event or another event, with all its layers intact"
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink4)', fontSize: '13px', padding: '2px 4px', lineHeight: 1 }}>
                          ⧉
                        </button>
                      </span>
                    </div>
                  ))}
                  <Button variant="ghost" onClick={() => setNewVariantPickerOpen(true)}>+ New Variant</Button>
                </div>

                {/* Layer editor — plain container, not a nested Card; LayerRow's own
                    border is the only "box" here, so this reads as one workspace
                    instead of a card-in-a-card. */}
                <div>
                  {!activeVariant ? (
                    <div style={{ color: 'var(--ink3)', fontSize: '13px', textAlign: 'center', padding: '40px 0' }}>
                      {`No ${activeType} variants yet — click "+ New Variant" to start one.`}
                    </div>
                  ) : (
                    <>
                      {/* Wraps instead of a fixed 4-column grid so the name box is never squeezed off-screen on narrow windows. */}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', marginBottom: '14px' }}>
                        <Input value={activeVariant.name} onChange={e => updateActiveVariant({ name: e.target.value })} placeholder="Variant name" style={{ flex: '1 1 260px', minWidth: 0 }} />
                        {(activeVariant.category === 'thumbnail_card' || activeVariant.category === 'thumbnail_layout') && (
                          <Badge>{activeVariant.category === 'thumbnail_card' ? 'Session thumbnail card' : `Session thumbnail layout · ${activeVariant.thumbnail_layout_kind ?? 'panel'}`}</Badge>
                        )}
                        {(activeVariant.category === 'title_card_layout' || activeVariant.category === 'title_card_card' || activeVariant.category === 'lower_third') && (
                          <Badge color="teal">{activeVariant.category === 'title_card_layout' ? 'Title card — layout' : activeVariant.category === 'title_card_card' ? 'Title card — speaker card' : 'Lower third'}</Badge>
                        )}
                        {activeVariant.category !== 'badge' && activeVariant.category !== 'memento' && activeVariant.category !== 'stage_screen' && activeVariant.category !== 'table_screen' && activeVariant.category !== 'thumbnail_card' && activeVariant.category !== 'thumbnail_layout' && activeVariant.category !== 'title_card_layout' && activeVariant.category !== 'title_card_card' && activeVariant.category !== 'lower_third' && (
                        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          Use
                          <Select
                            value={activeVariant.category ?? 'promo'}
                            onChange={e => {
                              const category = e.target.value as 'promo' | 'self_promo' | 'website_photo'
                              // Website Photo variants must stay square at
                              // the Cleaning Cycle's own standardized canvas
                              // size (2026-08-21, per Madhu) — selecting the
                              // category sets it immediately, so any layer
                              // added afterward (addLayer() sizes new layers
                              // from the variant's current canvas) inherits it
                              // for free rather than needing a manual W/H fix.
                              updateActiveVariant(category === 'website_photo' ? { category, canvas_width: CLEANING_CYCLE_CANVAS_SIZE, canvas_height: CLEANING_CYCLE_CANVAS_SIZE } : { category })
                            }}
                            style={{ width: '150px' }}
                          >
                            <option value="promo">Promo</option>
                            <option value="self_promo">Self Promo</option>
                            <option value="website_photo">Website Photo</option>
                          </Select>
                        </label>
                        )}
                        {activeVariant.category !== 'badge' && (<>
                        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {/* 90px, was 70px (2026-08-21) — a 4-digit value
                              (e.g. 1024) plus the browser's built-in number
                              spinner arrows clipped the last digit at 70px. */}
                          W <Input type="number" value={activeVariant.canvas_width} onChange={e => updateActiveVariant({ canvas_width: Number(e.target.value) })} style={{ width: '90px' }} />
                        </label>
                        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          H <Input type="number" value={activeVariant.canvas_height} onChange={e => updateActiveVariant({ canvas_height: Number(e.target.value) })} style={{ width: '90px' }} />
                        </label>
                        </>)}
                      </div>
                      {activeVariant.category === 'badge' && activeVariant.common && (
                        <div style={{ marginBottom: '14px', fontSize: '12.5px', color: 'var(--ink2)', lineHeight: 1.6 }}>
                          <strong>Common badge</strong> — one finished artwork with no name or photo on it. Upload the artwork on the <strong>Image layer</strong> below (a vector PDF at the page size above) and name this template (for example “VIP Security”). In the badge printing module it appears under <strong>Common Badges</strong>: whoever prints picks this template and types a quantity — nobody is selected.
                        </div>
                      )}
                      {activeVariant.category === 'badge' && activeVariant.print && (
                        <BadgeSettings variant={activeVariant} eventId={eventId} activeType={activeType} onChange={print => updateActiveVariant({ print })} onResize={resizeBadge} />
                      )}
                      {activeVariant.category === 'memento' && activeVariant.print && (
                        <>
                          <BadgeSettings variant={activeVariant} eventId={eventId} activeType={activeType} onChange={print => updateActiveVariant({ print })} onResize={resizeBadge} />
                          <div style={{ marginBottom: '14px', fontSize: '13px', color: 'var(--ink2)', lineHeight: 1.6 }}>
                            <strong>Print memento</strong> — add one <strong>Image Layer</strong> for the background and upload it as a <em>vector PDF</em> at the page size above (it prints as true vector). Keep the <strong>Photo/Logo Slot</strong> (source: speaker photo) on top, sized to the full canvas, then click <em>Upload Reference Layer (auto-position)</em> with a reference photo — the head size and position are traced from it. Each memento is the background plus the speaker; there is no text.
                          </div>
                        </>
                      )}
                      {activeVariant.category === 'memento' && !activeVariant.print && (
                        <div style={{ marginBottom: '14px', fontSize: '11px', color: 'var(--ink3)', lineHeight: 1.5 }}>
                          <strong>Memento</strong> — one <strong>Photo/Logo Slot</strong> layer (source: speaker photo), nothing else. Set W/H to this event&apos;s memento artwork size, size the slot, then click
                          <em> Upload Reference Layer (auto-position)</em> with the memento design (or any image) — the head size and position are traced from it. The output is a transparent PNG of exactly W×H with the speaker&apos;s head fixed to that marker; no background, no text, no enlargement of the source photo.
                        </div>
                      )}
                      {activeVariant.category === 'stage_screen' && (
                        <div style={{ marginBottom: '14px', fontSize: '12.5px', color: 'var(--ink2)', lineHeight: 1.6 }}>
                          <strong>Stage screen card</strong> — one speaker card on the stage-screen graphic (the AV team&apos;s file). Add <strong>Image layers</strong> for the background, the gradient and the top design (put the gradient above the Photo/Logo Slot, under the text), move the <strong>Photo/Logo Slot</strong> and use <em>Upload Reference Layer (auto-position)</em> to fix the head size and position, and style each <strong>Text layer</strong> (font, size, weight, colour, capitals). Text is stacked <strong>bottom-up</strong>: the company line stays on its fixed line and title and name rise above it, so a long title never runs off the card. To show country, add a Text layer with field <em>country</em>, put its box at the very bottom, and set <em>Stack above</em> on the company layer to it. Session title and the MODERATOR tag are set under <em>Stage Speaker Pic</em>. Then pick this card there.
                        </div>
                      )}
                      {activeVariant.category === 'thumbnail_card' && (
                        <div style={{ marginBottom: '14px', fontSize: '12.5px', color: 'var(--ink2)', lineHeight: 1.6 }}>
                          <strong>Thumbnail card</strong> — one speaker card on the YouTube session thumbnails. Add <strong>Image layers</strong> for the background, the frame and the name panel (above the Photo/Logo Slot), then style the <strong>name</strong> and <strong>company</strong> text layers (bottom-up stack). <strong>+ Moderator Tag</strong> adds a label shown on the moderator&apos;s card only (open any layer › <em>Shown for</em>). The card is drawn at its final size on the thumbnail, so make it square (1024×1024); the name is kept at a readable size (never below 28&nbsp;px on the 1920×1080 thumbnail). Whether the company shows is set per event on the Session Thumbnails page. Use <em>Preview as</em> to check the moderator card.
                        </div>
                      )}
                      {activeVariant.category === 'thumbnail_layout' && (
                        <div style={{ marginBottom: '14px', fontSize: '12.5px', color: 'var(--ink2)', lineHeight: 1.6 }}>
                          <strong>Thumbnail layout ({activeVariant.thumbnail_layout_kind ?? 'panel'})</strong> — the 1920×1080 background of a YouTube thumbnail. Add the header and footer art as <strong>Image layers</strong>. The <strong>session_type</strong> text layer is the tag (it has a <em>Pill</em> that sizes to the word); the <strong>session_title</strong> layer is the title: one colour, it shrinks to fit its box down to its <em>Minimum size</em>, and a longer title is flagged &ldquo;title too long&rdquo;. The <strong>Speaker Area</strong> is the box the speaker cards are placed in, in one row (up to six): drag it on the preview. Cards are drawn on top of every layer.
                        </div>
                      )}
                      {activeVariant.category === 'title_card_layout' && (
                        <div style={{ marginBottom: '14px', fontSize: '12.5px', color: 'var(--ink2)', lineHeight: 1.6 }}>
                          <strong>Title card — layout</strong> — the full-screen background shown at the start of a session video (1920×1080). Add <strong>Image layers</strong> for the event background, logo, and any decorative elements. The speaker card is composited on top by the renderer — no photo or name layers here. Set this variant in Session Videos › Thumbnails › Template settings.
                        </div>
                      )}
                      {activeVariant.category === 'title_card_card' && (
                        <div style={{ marginBottom: '14px', fontSize: '12.5px', color: 'var(--ink2)', lineHeight: 1.6 }}>
                          <strong>Title card — speaker card</strong> — the speaker card composited over the title card layout. Add a <strong>Photo/Logo Slot</strong> (source: speaker photo) and <strong>name</strong>, <strong>title</strong> (job title), and <strong>company</strong> text layers. Position the card within the 1920×1080 canvas where it should appear on the final title card. Use <em>Upload Reference Layer (auto-position)</em> to fix the head position.
                        </div>
                      )}
                      {activeVariant.category === 'lower_third' && (
                        <div style={{ marginBottom: '14px', fontSize: '12.5px', color: 'var(--ink2)', lineHeight: 1.6 }}>
                          <strong>Lower third</strong> — a 1920×1080 transparent overlay composited over the session video at each speaker cue. Add one <strong>Image layer</strong> and upload a <em>transparent PNG at 1920×1080</em> with the strip design exactly positioned (everything outside the strip must be transparent — export from your design tool at full canvas size, not cropped). Then add <strong>name</strong>, <strong>title</strong> (job title), and <strong>company</strong> text layers positioned inside the strip. Each layer can be animated — open a layer and use the <strong>Animation</strong> section to set fade-in/out timings. The whole overlay is 6 seconds long.
                        </div>
                      )}
                      {activeVariant.category === 'table_screen' && (
                        <div style={{ marginBottom: '14px', fontSize: '12.5px', color: 'var(--ink2)', lineHeight: 1.6 }}>
                          {activeVariant.table_standby ? (<>
                            <strong>Table screen — standby</strong> — what every table screen shows between sessions. Add <strong>Image layers</strong> for the common background and the event logo (1080×1920, or change W/H to the screens&apos; size). There is no person on it. The technician downloads it as <em>Standby.png</em>.
                          </>) : (<>
                            <strong>Table screen card</strong> — the small screen beside each speaker&apos;s seat. Add <strong>Image layers</strong> for the common background and the logo (move them below the text), then style the <strong>name</strong> text layer (font, size, weight, colour, capitals). The name sits on a fixed bottom line and a long name grows upward. The <strong>Moderator</strong> tag is a text layer set to <em>Shown for: Moderator only</em>, stacked above the name; open any layer and use <em>Shown for</em> to limit it to the moderator or to the other speakers, so one template carries both. If you add no Moderator layer, a default MODERATOR tag (half the name&apos;s size, same font and colour) is drawn above the name for moderators; <strong>+ Moderator Tag</strong> adds that layer so you can restyle it. Use <em>Preview as</em> to check each. Make a separate <em>Table Screen — standby</em> template for between sessions. The technician picks these under Stage Screens › Table Screens.
                          </>)}
                        </div>
                      )}
                      {activeVariant.category === 'website_photo' && (
                        <div style={{ marginBottom: '14px' }}>
                          <div style={{ fontSize: '11px', color: 'var(--ink3)', marginBottom: '10px' }}>
                            Add an <strong>Image</strong> layer for the background and a <strong>Photo/Logo Slot</strong> (source: speaker photo) sized to the full canvas — set the slot up exactly like a Promo variant&apos;s: click <strong>Upload Reference Layer (auto-position)</strong> and adjust the head position. That known position, the crop, and the background composite always happen exactly the same way, every time. Any extra layers (Text, another Image, another Photo/Logo Slot) render on top of that, same as a Promo variant.
                          </div>
                        </div>
                      )}

                      <div style={{ fontSize: '11px', color: 'var(--ink3)', marginBottom: '10px' }}>
                        Layers, bottom to top — the last one renders on top of everything above it.
                      </div>

                      <DndContext sensors={layerSensors} onDragEnd={onLayerDragEnd}>
                        <SortableContext items={activeVariant.layers.map(l => l.id)} strategy={verticalListSortingStrategy}>
                          <div style={{ display: 'grid', gap: '8px', marginBottom: '14px' }}>
                            {activeVariant.layers.map((layer, i) => (
                              <LayerRow
                                key={layer.id}
                                layer={layer}
                                index={i}
                                total={activeVariant.layers.length}
                                activeType={activeType}
                                brandFonts={brandFonts}
                                expanded={expandedLayerId === layer.id}
                                onToggleExpand={() => setExpandedLayerId(id => id === layer.id ? null : layer.id)}
                                diagnostics={layer.type === 'text' ? textDiagnostics[layer.id] : undefined}
                                onChange={patch => updateLayer(layer.id, patch)}
                                onDelete={() => deleteLayer(layer.id)}
                                pushUndo={pushUndo}
                                discardLastUndo={discardLastUndo}
                                eventId={eventId}
                                variantCategory={activeVariant.category}
                                variantPrint={activeVariant.print}
                                allLayers={activeVariant.layers}
                                canvasWidth={activeVariant.canvas_width}
                                canvasHeight={activeVariant.canvas_height}
                              />
                            ))}
                            {activeVariant.layers.length === 0 && (
                              <div style={{ color: 'var(--ink3)', fontSize: '12.5px', padding: '10px 0' }}>No layers yet.</div>
                            )}
                          </div>
                        </SortableContext>
                      </DndContext>

                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <Button variant="ghost" title="Static art, identical on every announcement — backgrounds, decorative overlays, branding blocks. Not this speaker/partner's own photo or logo." onClick={() => addLayer('image')} disabled={activeVariant.category === 'memento' && !activeVariant.print}>+ Image Layer</Button>
                        <Button variant="ghost" title="A slot that fills in with each real speaker/partner's own photo or logo at generation time. Not static art." onClick={() => addLayer('photo_slot')} disabled={!!activeVariant.common || activeVariant.category === 'table_screen' || activeVariant.category === 'thumbnail_layout'}>+ Photo/Logo Slot</Button>
                        <Button variant="ghost" title="A field of text (name, title, company, a static caption, etc.) rendered live at generation time." onClick={() => addLayer('text')} disabled={activeVariant.category === 'memento' || !!activeVariant.common}>+ Text Layer</Button>
                        {activeVariant.category === 'thumbnail_layout' && <Button variant="ghost" title="The box the speaker cards are placed in, in one row. One per layout." onClick={() => addLayer('speaker_area')} disabled={activeVariant.layers.some(l => l.type === 'speaker_area')}>+ Speaker Area</Button>}
                        {activeVariant.category === 'title_card_layout' && <Button variant="ghost" title="The grid zone where speaker cards are placed — 1 card (keynote), 2 (fireside), up to 6 (panel). One per layout." onClick={() => addLayer('speaker_grid')} disabled={activeVariant.layers.some(l => l.type === 'speaker_grid')}>+ Speaker Grid</Button>}
                        {activeVariant.category === 'thumbnail_card' && <Button variant="ghost" title="Adds a text layer that only moderators get — the Moderator label on the moderator's card." onClick={addModeratorTag}>+ Moderator Tag</Button>}
                        {activeVariant.category === 'table_screen' && !activeVariant.table_standby && <Button variant="ghost" title="Adds a text layer that only moderators get — the MODERATOR tag above the name." onClick={addModeratorTag}>+ Moderator Tag</Button>}
                        <Button variant="ghost" title="A mockup to place text and photos against. Shown in Generate Preview only — never in real announcements, website photos or print." onClick={addPreviewLayer}>+ Preview Layer</Button>
                        <Button variant="ghost" title="Copies this variant with all its layers intact — into this event, or into another event (e.g. the same badge for a sister event)." onClick={() => openCopyDialog(activeVariant.id)}>Copy this</Button>
                        <Button variant="red" onClick={() => deleteVariant(activeVariant.id)}>Delete Variant</Button>
                      </div>
                      {/* Inline, not just hover tooltips (2026-08-01) — the
                          branding team will be clicking these repeatedly
                          across several variants with none of this session's
                          context; Madhu himself mixed these two up once
                          earlier this session (a real speaker photo uploaded
                          into a plain Image layer), so the distinction is
                          spelled out up front, not just on hover. */}
                      <div style={{ fontSize: '10.5px', color: 'var(--ink4)', marginTop: '6px', lineHeight: 1.4 }}>
                        <strong>Image Layer</strong> = fixed art, same on every announcement (backgrounds, decorative overlays, branding). <strong>Photo/Logo Slot</strong> = swaps in each speaker/partner&apos;s own photo or logo.
                      </div>
                    </>
                  )}
                </div>

                {/* Preview — on-demand as of 2026-07-31 (was auto-rendering on
                    every edit, which meant every drag pixel triggered a real
                    multi-second Sharp render). Dragging/editing only ever
                    touches local state now; the Generate Preview button is
                    the one place that actually pays for a server render. */}
                <div style={{ position: 'sticky', top: '20px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginBottom: '10px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--teal-mid)', letterSpacing: '0.6px', textTransform: 'uppercase' }}>Preview</span>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      {activeVariant?.category === 'table_screen' && !activeVariant.table_standby && (
                        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          Preview as
                          <Select value={previewRole} onChange={e => { setPreviewRole(e.target.value as 'speaker' | 'moderator'); setPreviewStale(true) }}>
                            <option value="speaker">Speaker</option>
                            <option value="moderator">Moderator</option>
                          </Select>
                        </label>
                      )}
                      <Button variant="ghost" onClick={() => setShowPlaceholderPanel(s => !s)}>
                        {showPlaceholderPanel ? 'Close' : 'Edit Placeholder'}
                      </Button>
                      <Button variant="teal" onClick={generatePreview} disabled={!activeVariant || previewLoading}>
                        {previewLoading ? 'Generating…' : 'Generate Preview'}
                      </Button>
                      {/* Moved here from the page header (2026-08-01, per
                          Madhu) — was far from the preview it actually
                          controls; saving is also what persists the current
                          preview render (last_preview_url), so it belongs
                          next to the button that generates it. */}
                      <Button variant="lime" onClick={save} disabled={saving || !dirty}>{saving ? 'Saving…' : dirty ? 'Save Changes' : 'Saved'}</Button>
                    </div>
                  </div>
                  {activeVariant?.category === 'thumbnail_layout' && (
                    <div style={{ marginBottom: '10px', padding: '10px 12px', border: '1px solid var(--border-light)', borderRadius: '10px', display: 'grid', gap: '8px', background: 'var(--surface)' }}>
                      <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--teal-mid)', letterSpacing: '0.6px', textTransform: 'uppercase' }}>Sample session for this preview</div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 1fr) 2fr', gap: '8px' }}>
                        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'grid', gap: '3px' }}>Session type
                          <Input list="thumb-session-types" value={thumbSample.type} placeholder={thumbKind === 'fireside' ? 'FIRESIDE CHAT' : thumbKind === 'panel' ? 'PANEL DISCUSSION' : 'KEYNOTE'} onChange={e => changeThumbSample({ type: e.target.value })} />
                          <datalist id="thumb-session-types">{['KEYNOTE', 'FIRESIDE CHAT', 'PANEL DISCUSSION', 'WORKSHOP', 'PRESENTATION', 'MASTERCLASS', 'DEMO'].map(t => <option key={t} value={t} />)}</datalist>
                        </label>
                        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'grid', gap: '3px' }}>Session title
                          <Input value={thumbSample.title} placeholder="A New Era for Global Wealth: Capital, Technology and the Rise of Asia" onChange={e => changeThumbSample({ title: e.target.value })} />
                        </label>
                      </div>
                      <div style={{ display: 'flex', gap: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
                        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'flex', alignItems: 'center', gap: '6px' }}>Speakers shown
                          <Select value={String(thumbSample.count)} onChange={e => changeThumbSample({ count: Number(e.target.value) })}>
                            {[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n}</option>)}
                          </Select>
                        </label>
                        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'flex', alignItems: 'center', gap: '6px', opacity: thumbSample.count < 2 ? 0.5 : 1 }}>
                          <input type="checkbox" checked={thumbSample.moderator && thumbSample.count > 1} disabled={thumbSample.count < 2} onChange={e => changeThumbSample({ moderator: e.target.checked })} /> First one is the moderator
                        </label>
                      </div>
                      <div style={{ fontSize: '11.5px', color: 'var(--ink3)', lineHeight: 1.5 }}>The placeholder speaker (Edit Placeholder) is repeated for every card, drawn with this event&apos;s thumbnail card. Only the moderator&apos;s card shows the moderator label. Blank fields use a sample. These are kept in this browser, not on the template.</div>
                      {thumbNote && <div style={{ fontSize: '12px', color: 'var(--amber)', fontWeight: 700 }}>{thumbNote}</div>}
                    </div>
                  )}
                  {activeVariant?.category === 'title_card_layout' && (
                    <div style={{ marginBottom: '10px', padding: '10px 12px', border: '1px solid var(--border-light)', borderRadius: '10px', display: 'grid', gap: '8px', background: 'var(--surface)' }}>
                      <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--teal-mid)', letterSpacing: '0.6px', textTransform: 'uppercase' }}>Sample session for this preview</div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 1fr) minmax(120px, 1fr) 2fr', gap: '8px' }}>
                        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'grid', gap: '3px' }}>Session type
                          <Select value={titleCardSample.type || 'KEYNOTE'} onChange={e => changeTitleCardSample({ type: e.target.value })}>
                            {['KEYNOTE', 'FIRESIDE CHAT', 'PANEL DISCUSSION', 'WORKSHOP', 'PRESENTATION', 'MASTERCLASS', 'DEMO'].map(t => <option key={t} value={t}>{t}</option>)}
                          </Select>
                        </label>
                        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'grid', gap: '3px' }}>Stage
                          <Input value={titleCardSample.stage} placeholder="Plenary - 1" onChange={e => changeTitleCardSample({ stage: e.target.value })} />
                        </label>
                        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'grid', gap: '3px' }}>Session title
                          <Input value={titleCardSample.title} placeholder="The Future of Finance: Innovation at Scale" onChange={e => changeTitleCardSample({ title: e.target.value })} />
                        </label>
                      </div>
                      <div style={{ display: 'flex', gap: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
                        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'flex', alignItems: 'center', gap: '6px' }}>Speakers shown
                          <Select value={String(titleCardSample.count)} onChange={e => changeTitleCardSample({ count: Number(e.target.value) })}>
                            {[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n}</option>)}
                          </Select>
                        </label>
                        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'flex', alignItems: 'center', gap: '6px', opacity: titleCardSample.count < 2 ? 0.5 : 1 }}>
                          <input type="checkbox" checked={titleCardSample.moderator && titleCardSample.count > 1} disabled={titleCardSample.count < 2} onChange={e => changeTitleCardSample({ moderator: e.target.checked })} /> First one is the moderator
                        </label>
                      </div>
                      <div style={{ fontSize: '11.5px', color: 'var(--ink3)', lineHeight: 1.5 }}>The placeholder speaker is repeated for every card, drawn with this event&apos;s title card card template. Set the card template in Session Videos settings. Blank fields use a sample. These are kept in this browser, not on the template.</div>
                      {titleCardNote && <div style={{ fontSize: '12px', color: 'var(--amber)', fontWeight: 700 }}>{titleCardNote}</div>}
                    </div>
                  )}
                  {showPlaceholderPanel && (
                    <PlaceholderSourceControl
                      key={activeType}
                      activeType={activeType}
                      profile={placeholderProfiles[activeType]}
                      globalValue={globalDefaults[activeType]}
                      onSave={savePlaceholder}
                      usedFields={new Set(
                        (activeVariant?.layers ?? [])
                          .filter((l): l is TextLayer => l.type === 'text')
                          .map(l => l.field)
                          .filter((f): f is (typeof SPEAKER_PLACEHOLDER_FIELDS)[number] => (SPEAKER_PLACEHOLDER_FIELDS as readonly string[]).includes(f))
                      )}
                    />
                  )}
                  {/* maxWidth: 80% (2026-08-02, per Madhu) — on smaller
                      screens the full-width preview (tall, ~4:5 for a real
                      1080x1350 canvas) didn't fit in one look, forcing a
                      scroll just to see the whole creative. */}
                  <div style={{ position: 'relative', borderRadius: '10px', overflow: 'hidden', background: 'var(--surface)', border: '1px solid var(--border-light)', aspectRatio: activeVariant ? `${activeVariant.canvas_width} / ${activeVariant.canvas_height}` : '4 / 5', display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%' }}>
                    {previewDataUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- data: URL preview, next/image can't handle these
                      <img src={previewDataUrl} alt="Creative preview" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', opacity: previewStale ? 0.45 : 1, transition: 'opacity 0.15s ease' }} />
                    ) : (
                      <span style={{ fontSize: '12px', color: 'var(--ink3)' }}>
                        {!activeVariant ? 'Select a variant' : previewLoading ? 'Generating…' : 'No preview yet — click Generate Preview'}
                      </span>
                    )}
                    {/* Stale-while-revalidate: the old render stays visible (dimmed
                        above) rather than being replaced by a blank "Rendering…"
                        state — this badge is the only new UI while a fresh one loads. */}
                    {previewLoading && previewDataUrl && (
                      <span style={{ position: 'absolute', top: '10px', left: '10px', padding: '4px 10px', borderRadius: '20px', background: 'color-mix(in srgb, var(--card) 90%, transparent)', border: '1px solid var(--border)', fontSize: '11px', fontWeight: 700, color: 'var(--ink2)', zIndex: 20 }}>
                        Generating…
                      </span>
                    )}
                    {!previewLoading && previewStale && previewDataUrl && (
                      <span style={{ position: 'absolute', top: '10px', left: '10px', padding: '4px 10px', borderRadius: '20px', background: 'color-mix(in srgb, var(--amber) 20%, var(--card))', border: '1px solid var(--amber-border)', fontSize: '11px', fontWeight: 700, color: 'var(--amber)', zIndex: 20 }}>
                        Stale — click Generate Preview
                      </span>
                    )}
                    {activeVariant && (
                      <LayerBoxOverlay
                        layers={activeVariant.layers}
                        canvasWidth={activeVariant.canvas_width}
                        canvasHeight={activeVariant.canvas_height}
                        activeLayerId={expandedLayerId}
                        onSelectLayer={setExpandedLayerId}
                        onChangeLayer={updateLayer}
                        onCommitUndo={pushUndo}
                        activeType={activeType}
                        // Always null (2026-08-21, was selectable against any
                        // real speaker/partner) — with no real record, the
                        // ghost overlay's own resolveGhostImageUrl() falls
                        // back to the global default photo, then the Photo/
                        // Logo Slot's own reference_url (see LayerBoxOverlay.tsx).
                        previewForRecord={null}
                        placeholderProfile={placeholderProfiles[activeType]}
                        globalDefault={globalDefaults[activeType]}
                        showGhost={!previewDataUrl || previewStale}
                        hasUnderlyingPreview={!!previewDataUrl}
                      />
                    )}
                  </div>
                  {websitePhotoError && (
                    <div style={{ marginTop: '8px', fontSize: '11.5px', fontWeight: 700, color: 'var(--amber)' }}>
                      {websitePhotoError}
                    </div>
                  )}
                  {activeVariant && (
                    <div style={{ marginTop: '10px' }}>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                        <Button variant="ghost" title="A clean full-size preview with no drag boxes or mockup layers — what a real render looks like." onClick={() => setQuickPreviewOpen(true)}>Quick preview</Button>
                        {activeVariant.category === 'memento' && (
                          <Button variant="teal" disabled={artworkBusy} title="Download the full-size sample artwork (PNG) to show the vendor — the placeholder speaker, exactly as a real one would be produced." onClick={() => void downloadArtwork()}>{artworkBusy ? 'Preparing…' : 'Download artwork (PNG)'}</Button>
                        )}
                      </div>
                      {artworkError && <div style={{ marginTop: '6px', fontSize: '12px', color: 'var(--red)' }}>{artworkError}</div>}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
      {quickPreviewOpen && activeVariant && (
        <QuickPreviewModal variant={activeVariant} eventId={eventId} activeType={activeType} titleCardSample={activeVariant.category === 'title_card_layout' ? titleCardSample : undefined} onClose={() => setQuickPreviewOpen(false)} />
      )}
      {copyDialog && (() => {
        const v = variants.find(x => x.id === copyDialog.variantId)
        const q = copyDialog.search.trim().toLowerCase()
        const list = (copyDialog.targets ?? []).filter(t => !q || `${t.name} ${t.umbrella ?? ''}`.toLowerCase().includes(q))
        return (
          <div style={{ position: 'fixed', inset: 0, background: 'var(--overlay-scrim)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }} onClick={() => !copyDialog.copying && setCopyDialog(null)}>
            <div onClick={e => e.stopPropagation()} style={{ width: '460px', maxWidth: '100%', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '14px', padding: '22px' }}>
              <div style={{ fontSize: '14px', fontWeight: 800, color: 'var(--ink)', marginBottom: '4px' }}>Copy “{v?.name || 'Untitled Variant'}”</div>
              <div style={{ fontSize: '11.5px', color: 'var(--ink3)', marginBottom: '14px' }}>Where should the copy go?</div>
              <button disabled={copyDialog.copying} onClick={copyHere} style={{
                display: 'block', width: '100%', padding: '11px 14px', borderRadius: '10px', border: '1.5px solid var(--border)', background: 'var(--surface)',
                cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', marginBottom: '14px' }}>
                <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--ink)' }}>This event</div>
                <div style={{ fontSize: '11px', color: 'var(--ink3)', marginTop: '2px' }}>A copy next to the original, ready to tweak</div>
              </button>
              <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--ink2)', marginBottom: '6px' }}>Another event</div>
              <Input value={copyDialog.search} onChange={e => setCopyDialog({ ...copyDialog, search: e.target.value })} placeholder="Search events…" style={{ width: '100%', marginBottom: '8px' }} />
              <div style={{ maxHeight: '240px', overflowY: 'auto', border: '1px solid var(--border)', borderRadius: '10px' }}>
                {copyDialog.targets === null ? (
                  <div style={{ padding: '14px', fontSize: '12px', color: 'var(--ink3)' }}>Loading events…</div>
                ) : list.length === 0 ? (
                  <div style={{ padding: '14px', fontSize: '12px', color: 'var(--ink3)' }}>No matching events you can copy into.</div>
                ) : list.map(t => (
                  <button key={t.id} disabled={copyDialog.copying} onClick={() => setCopyDialog({ ...copyDialog, targetId: t.id })} style={{
                    display: 'block', width: '100%', padding: '9px 12px', border: 'none', borderBottom: '1px solid var(--border)', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                    background: copyDialog.targetId === t.id ? 'var(--teal-light)' : 'transparent' }}>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--ink)' }}>{t.name}</div>
                    {t.umbrella && <div style={{ fontSize: '11px', color: 'var(--ink3)' }}>{t.umbrella}</div>}
                  </button>
                ))}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--ink3)', margin: '10px 0 14px' }}>
                Copies the {activeType} variant exactly as it looks now, including every layer file, into that event’s template editor. It is an independent copy — changing one never changes the other.
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <Button variant="lime" onClick={copyToOtherEvent} disabled={!copyDialog.targetId || copyDialog.copying}>{copyDialog.copying ? 'Copying files…' : 'Copy to this event'}</Button>
                <Button variant="ghost" onClick={() => setCopyDialog(null)} disabled={copyDialog.copying}>Cancel</Button>
              </div>
            </div>
          </div>
        )
      })()}
      {newVariantPickerOpen && !badgeSetup && (
          <div style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, black 60%, transparent)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }} onClick={() => setNewVariantPickerOpen(false)}>
            <div onClick={e => e.stopPropagation()} role="dialog" aria-label="New variant" style={{ width: '760px', maxWidth: '100%', maxHeight: 'calc(100vh - 40px)', display: 'flex', flexDirection: 'column', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', padding: '20px 22px 12px', borderBottom: '1px solid var(--border)' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ink)', marginBottom: '4px' }}>New variant — what is it for?</div>
                  <div style={{ fontSize: '12px', color: 'var(--ink3)', lineHeight: 1.5 }}>
                    Picked up front so the canvas size is right from the start — Website Photo starts at {CLEANING_CYCLE_CANVAS_SIZE}x{CLEANING_CYCLE_CANVAS_SIZE}, Promo / Self Promo at 1080x1350, Stage Screen Card at 1024x1536. You can change a size later.
                  </div>
                </div>
                <Button variant="ghost" onClick={() => setNewVariantPickerOpen(false)}>Cancel</Button>
              </div>
              <div style={{ overflowY: 'auto', padding: '16px 22px 22px', display: 'grid', gap: '18px' }}>
                {variantPickerGroups(activeType).map(g => ({ ...g, items: g.items.filter(it => pickerKeyInTab(it[0], editorTab)) })).filter(g => g.items.length > 0).map(g => (
                  <div key={g.title}>
                    <div style={{ fontSize: '11.5px', fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--ink3)', marginBottom: '8px' }}>{g.title}</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
                      {g.items.map(([value, label, hint]) => (
                        <button key={value} onClick={() => value.startsWith('thumbnail_layout_') ? addVariant('thumbnail_layout', undefined, undefined, undefined, value.slice('thumbnail_layout_'.length) as 'keynote' | 'fireside' | 'panel') : value === 'table_standby' ? addVariant('table_screen', undefined, undefined, true) : value === 'common_badge' ? setBadgeSetup({ kind: 'badge', common: true, trim_w: String(BADGE_DEFAULT.trim_w), trim_h: String(BADGE_DEFAULT.trim_h), bleed: String(BADGE_DEFAULT.bleed) }) : value === 'badge' ? setBadgeSetup({ kind: 'badge', trim_w: String(BADGE_DEFAULT.trim_w), trim_h: String(BADGE_DEFAULT.trim_h), bleed: String(BADGE_DEFAULT.bleed) }) : value === 'memento_print' ? setBadgeSetup({ kind: 'memento', trim_w: String(MEMENTO_DEFAULT.trim_w), trim_h: String(MEMENTO_DEFAULT.trim_h), bleed: String(MEMENTO_DEFAULT.bleed) }) : addVariant(value as 'promo' | 'self_promo' | 'website_photo' | 'memento' | 'stage_screen' | 'thumbnail_card' | 'title_card_layout' | 'title_card_card' | 'lower_third')} style={{ display: 'block', width: '100%', padding: '12px 14px', borderRadius: '10px', border: '1.5px solid var(--border)', background: 'var(--surface)', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}>
                          <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--ink)' }}>{label}</div>
                          <div style={{ fontSize: '11.5px', color: 'var(--ink3)', marginTop: '3px', lineHeight: 1.45 }}>{hint}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
      )}
      {newVariantPickerOpen && badgeSetup && (() => {
        const tw = Number(badgeSetup.trim_w), th = Number(badgeSetup.trim_h), bl = Number(badgeSetup.bleed)
        const valid = tw >= 20 && tw <= 400 && th >= 20 && th <= 400 && bl >= 0 && bl <= 15
        const page = valid ? badgePage(tw, th, bl) : null
        const field = (label: string, key: 'trim_w' | 'trim_h' | 'bleed', hint?: string) => (
          <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'block' }}>
            {label}
            <Input type="number" min={0} step="0.1" value={badgeSetup[key]} onChange={e => setBadgeSetup(b => (b ? { ...b, [key]: e.target.value } : b))} style={{ marginTop: '3px' }} />
            {hint && <span style={{ fontSize: '10.5px', color: 'var(--ink4)' }}>{hint}</span>}
          </label>
        )
        return (
          <div style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, black 60%, transparent)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }} onClick={() => setBadgeSetup(null)}>
            <div onClick={e => e.stopPropagation()} style={{ width: '400px', maxWidth: '100%', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '14px', padding: '22px' }}>
              <div style={{ fontSize: '14px', fontWeight: 800, color: 'var(--ink)', marginBottom: '4px' }}>{badgeSetup.kind === 'memento' ? 'Speaker Memento (print) — size' : badgeSetup.common ? 'Common badge — size' : 'Speaker Badge — size'}</div>
              <div style={{ fontSize: '11.5px', color: 'var(--ink3)', marginBottom: '16px', lineHeight: 1.5 }}>
                Set the print size first. Uploads must match it, and it can&apos;t be changed later.
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                {field(badgeSetup.kind === 'memento' ? 'Memento width (trim, mm)' : 'Card width (trim, mm)', 'trim_w')}
                {field(badgeSetup.kind === 'memento' ? 'Memento height (trim, mm)' : 'Card height (trim, mm)', 'trim_h')}
              </div>
              {field('Bleed (mm, each side)', 'bleed', 'The extra artwork past the cut line, built into the artwork itself (0 if none).')}
              <div style={{ marginTop: '14px', padding: '10px 12px', borderRadius: '8px', background: 'var(--card-hi)', fontSize: '12px', color: 'var(--ink2)', lineHeight: 1.6 }}>
                {page ? (
                  <>Artwork size: <strong>{page.width_mm} × {page.height_mm} mm</strong><br />Trim: {tw} × {th} mm · Bleed: {bl} mm each side</>
                ) : (
                  <span style={{ color: 'var(--red)' }}>Enter a card size between 20 and 400 mm and a bleed between 0 and 15 mm.</span>
                )}
              </div>
              <div style={{ marginTop: '16px', display: 'flex', gap: '8px' }}>
                <Button variant="ghost" onClick={() => setBadgeSetup(null)}>Back</Button>
                <Button variant="teal" disabled={!page} onClick={() => page && addVariant(badgeSetup.kind, page, badgeSetup.common)}>Next — open template maker</Button>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}

function LayerRow({ layer, index, total, activeType, brandFonts, expanded, onToggleExpand, diagnostics, onChange, onDelete, pushUndo, discardLastUndo, eventId, allLayers, canvasWidth, canvasHeight, variantCategory, variantPrint }: {
  layer: Layer
  variantCategory?: Variant['category']
  variantPrint?: Variant['print']
  index: number
  total: number
  activeType: StakeholderKind
  brandFonts: Array<BrandFontOption>
  expanded: boolean
  onToggleExpand: () => void
  diagnostics?: TextLayerDiagnostics
  onChange: (patch: Partial<Layer>) => void
  onDelete: () => void
  pushUndo: () => void
  discardLastUndo: () => void
  eventId: string
  allLayers: Layer[]
  canvasWidth: number
  canvasHeight: number
}) {
  // Drag handle only gets the dnd-kit listeners (not the whole row) so the
  // expand toggle and delete button underneath keep working normally —
  // same split used by FormSchemaEditor.tsx's SortableField.
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: layer.id })
  const dragStyle = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }

  return (
    <div ref={setNodeRef} style={dragStyle}>
      <div style={{ border: expanded ? '1px solid var(--lime)' : '1px solid var(--border-light)', borderRadius: '8px', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 10px', background: 'var(--surface)' }}>
          <span {...attributes} {...listeners} title="Drag to reorder" style={{ cursor: 'grab', color: 'var(--ink4)', fontSize: '15px', lineHeight: 1, touchAction: 'none', flexShrink: 0 }}>⠿</span>
          <Badge color={layer.type === 'image' && layer.reference_only ? 'grey' : layer.type === 'image' ? 'purple' : layer.type === 'photo_slot' ? 'amber' : 'teal'}>{layer.type === 'image' && layer.reference_only ? 'Preview' : LAYER_TYPE_LABEL[layer.type]}</Badge>
          <button onClick={onToggleExpand} style={{ flex: 1, textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: '12.5px', color: 'var(--ink)', fontWeight: 700 }}>
            {layerSummary(layer)}{layer.show_for ? (layer.show_for === 'moderator' ? ' · moderator only' : ' · other speakers only') : ''}
          </button>
          {diagnostics?.did_truncate && <span title="Even at the smallest allowed size this text is longer than its box, so it runs past the box (no words are cut). Enlarge the box or shorten the text." style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--red)' }}>⚠ overflows box</span>}
          {diagnostics?.did_shrink && !diagnostics.did_truncate && <span title="Font size was auto-shrunk to fit its box" style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--amber)' }}>shrunk to fit</span>}
          <span style={{ fontSize: '10.5px', color: 'var(--ink4)' }}>{index + 1}/{total}</span>
          <button onClick={onDelete} title="Delete layer" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--red)', fontSize: '13px' }}>✕</button>
        </div>

        {expanded && (
          <div style={{ padding: '12px 10px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            {(variantCategory === 'table_screen' || variantCategory === 'thumbnail_card') && !(layer.type === 'image' && layer.reference_only) && (
              <label style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--ink3)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                Shown for
                <Select value={layer.show_for ?? ''} onChange={e => onChange({ show_for: (e.target.value || undefined) as Layer['show_for'] })} style={{ maxWidth: '260px' }}>
                  <option value="">Everyone</option>
                  <option value="moderator">Moderator only</option>
                  <option value="speaker">Other speakers only</option>
                </Select>
              </label>
            )}
            {layer.type === 'image' && layer.reference_only && <PreviewLayerFields layer={layer} onChange={onChange as (patch: Partial<ImageLayer>) => void} pushUndo={pushUndo} discardLastUndo={discardLastUndo} eventId={eventId} activeType={activeType} />}
            {layer.type === 'image' && !layer.reference_only && <ImageLayerFields layer={layer} onChange={onChange as (patch: Partial<ImageLayer>) => void} pushUndo={pushUndo} discardLastUndo={discardLastUndo} eventId={eventId} canvasWidth={canvasWidth} canvasHeight={canvasHeight} variantCategory={variantCategory} variantPrint={variantPrint} activeType={activeType} />}
            {layer.type === 'photo_slot' && <PhotoSlotLayerFields layer={layer} activeType={activeType} onChange={onChange} pushUndo={pushUndo} discardLastUndo={discardLastUndo} eventId={eventId} canvasWidth={canvasWidth} canvasHeight={canvasHeight} variantCategory={variantCategory} variantPrint={variantPrint} />}
            {layer.type === 'text' && <TextLayerFields layer={layer} activeType={activeType} brandFonts={brandFonts} onChange={onChange} pushUndo={pushUndo} discardLastUndo={discardLastUndo} eventId={eventId} allLayers={allLayers} variantCategory={variantCategory} />}
            {layer.type === 'speaker_area' && <SpeakerAreaFields layer={layer} onChange={onChange as (patch: Partial<SpeakerAreaLayer>) => void} />}
            {layer.type === 'speaker_grid' && <SpeakerGridFields layer={layer} onChange={onChange as (patch: Partial<SpeakerGridLayer>) => void} />}
            {variantCategory === 'lower_third' && (layer.type === 'image' || layer.type === 'photo_slot' || layer.type === 'text') && (() => {
              type A = { style: 'fade' | 'slide_up'; in_start: number; in_dur: number; out_start: number; out_dur: number; slide_px?: number }
              const anim = (layer as { animation?: A }).animation
              const DEFAULT_ANIM: A = { style: 'fade', in_start: 0, in_dur: 0.3, out_start: 5.2, out_dur: 0.4 }
              const setAnim = (patch: Partial<A>) => onChange({ animation: { ...(anim ?? DEFAULT_ANIM), ...patch } } as Partial<Layer>)
              const numField = (k: 'in_start' | 'in_dur' | 'out_start' | 'out_dur' | 'slide_px', label: string) => (
                <label key={k} style={{ fontSize: '11px', color: 'var(--ink3)' }}>
                  {label}
                  <Input type="number" step="0.1" min="0" max="6" value={anim ? (anim[k] ?? '') : ''} onChange={e => setAnim({ [k]: Number(e.target.value) })} style={{ width: '100%', marginTop: '3px' }} />
                </label>
              )
              return (
                <div style={{ gridColumn: '1 / -1', borderTop: '1px solid var(--border-light)', paddingTop: '10px', display: 'grid', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Animation</span>
                    {anim ? (
                      <button onClick={() => onChange({ animation: undefined } as Partial<Layer>)} style={{ fontSize: '10px', color: 'var(--red)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>Remove</button>
                    ) : (
                      <button onClick={() => onChange({ animation: DEFAULT_ANIM } as Partial<Layer>)} style={{ fontSize: '10px', color: 'var(--teal)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>+ Add</button>
                    )}
                  </div>
                  {anim && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                      <label style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--ink3)' }}>
                        Style
                        <Select value={anim.style} onChange={e => setAnim({ style: e.target.value as A['style'] })} style={{ width: '100%', marginTop: '3px' }}>
                          <option value="fade">Fade</option>
                          <option value="slide_up">Slide up from below</option>
                        </Select>
                      </label>
                      {numField('in_start', 'In at (s)')}
                      {numField('in_dur', 'In duration (s)')}
                      {numField('out_start', 'Out at (s)')}
                      {numField('out_dur', 'Out duration (s)')}
                      {anim.style === 'slide_up' && numField('slide_px', 'Slide offset (px)')}
                    </div>
                  )}
                </div>
              )
            })()}
          </div>
        )}
      </div>
    </div>
  )
}

// eslint-disable-next-line no-restricted-syntax -- default pill colour of a new template layer (baked into the exported PNG)
const DEFAULT_PILL = { fill: '#25E3D5', padding_x: 18, padding_y: 8, radius: 6 }

function SpeakerAreaFields({ layer, onChange }: { layer: SpeakerAreaLayer; onChange: (patch: Partial<SpeakerAreaLayer>) => void }) {
  const num = (k: 'x' | 'y' | 'width' | 'height' | 'gap' | 'max_card_width', label: string) => (
    <label style={{ fontSize: '11px', color: 'var(--ink3)' }}>{label}<Input type="number" value={layer[k]} onChange={e => onChange({ [k]: Math.max(0, Number(e.target.value) || 0) } as Partial<SpeakerAreaLayer>)} style={{ width: '100%', marginTop: '3px' }} /></label>
  )
  return (
    <>
      <div style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--ink3)', lineHeight: 1.5 }}>The box the speaker cards are placed in, in one row (up to six). Cards are equal in size, never wider than the maximum, and shrink to fit; they are top-aligned in the box. Drag or resize the box on the preview.</div>
      {num('x', 'Left')}{num('y', 'Top')}{num('width', 'Width')}{num('height', 'Height')}{num('gap', 'Gap between cards')}{num('max_card_width', 'Largest card width')}
      <label style={{ fontSize: '11px', color: 'var(--ink3)' }}>Align
        <Select value={layer.align} onChange={e => onChange({ align: e.target.value as SpeakerAreaLayer['align'] })} style={{ width: '100%', marginTop: '3px' }}><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option></Select>
      </label>
    </>
  )
}

function SpeakerGridFields({ layer, onChange }: { layer: SpeakerGridLayer; onChange: (patch: Partial<SpeakerGridLayer>) => void }) {
  const num = (k: keyof SpeakerGridLayer, label: string, min = 0) => (
    <label key={k} style={{ fontSize: '11px', color: 'var(--ink3)' }}>{label}<Input type="number" min={min} value={layer[k] as number} onChange={e => onChange({ [k]: Math.max(min, Number(e.target.value) || 0) } as Partial<SpeakerGridLayer>)} style={{ width: '100%', marginTop: '3px' }} /></label>
  )
  return (
    <>
      <div style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--ink3)', lineHeight: 1.5 }}>Defines the zone where speaker cards are placed. 1 card (Keynote) fills the left; 2 (Fireside) go side by side; up to 6 (Panel) fill the grid. Cards are scaled to fit the grid proportionally.</div>
      {num('x', 'Left')}{num('y', 'Top')}{num('width', 'Width')}{num('height', 'Height')}
      {num('columns', 'Columns (max per row)', 1)}{num('max_rows', 'Max rows', 1)}
      {num('gap_x', 'Gap X (between cols)')}{num('gap_y', 'Gap Y (between rows)')}
      {num('card_min_width', 'Min card width')}{num('card_max_width', 'Max card width')}
    </>
  )
}

function layerSummary(layer: Layer): string {
  if (layer.type === 'image' && layer.reference_only) return layer.asset_url ? 'Preview layer (reference only)' : 'Preview layer (no file uploaded)'
  if (layer.type === 'image') return layer.asset_url ? `Image (${layer.width}×${layer.height})` : 'Image (no file uploaded)'
  if (layer.type === 'photo_slot') return `${layer.source.replace(/_/g, ' ')} (${layer.width}×${layer.height})`
  if (layer.type === 'speaker_area') return `Speaker area (${layer.width}×${layer.height}, gap ${layer.gap}, ${layer.align})`
  if (layer.type === 'speaker_grid') return `Speaker grid (${layer.width}×${layer.height}, ${layer.columns} × ${layer.max_rows})`
  return `Text: ${layer.field}${layer.field === 'custom' || layer.field === 'tier' ? ` "${layer.value ?? ''}"` : ''}`
}

// Explicit source switch (2026-08-29) — replaces the old implicit
// "blank field falls back to global default" rule after a real bug:
// clearing an override field saved an empty string, and `??` treats ''
// as "set," so it never fell through at all (showed genuinely blank
// text, not the global default) — Madhu caught this live. Two mutually
// exclusive checkboxes make the choice explicit instead of inferring it
// from field blankness: "Use Global Default" (checked by default) shows
// the cross-event default read-only, "Override for this event" reveals
// the 4 editable fields below it. Checking one unchecks the other — see
// PlaceholderProfile.use_override's own comment in composite.ts for the
// full resolution-order rationale (preview/route.ts and
// LayerBoxOverlay.tsx's resolveGhostTextRaw both key off this same flag).
// Toggling saves immediately (same convention as the approval-bypass
// checkboxes elsewhere in this app) — editing the override FIELDS still
// needs its own explicit Save, same as before.
function PlaceholderSourceControl({ activeType, profile, globalValue, onSave, usedFields }: {
  activeType: StakeholderKind; profile: PlaceholderProfile; globalValue: GlobalPlaceholderDefault | null
  onSave: (profile: PlaceholderProfile) => Promise<void>
  // Which placeholder-backed fields this VARIANT's own layers actually use
  // (2026-09-27) — see SPEAKER_PLACEHOLDER_FIELDS' own comment. Filters both
  // this panel's "Use Global Default" summary line and the override fields
  // below down to just what's relevant, instead of always showing all 8.
  usedFields: Set<(typeof SPEAKER_PLACEHOLDER_FIELDS)[number]>
}) {
  const [togglingOverride, setTogglingOverride] = useState(false)
  const useOverride = !!profile.use_override

  async function setUseOverride(next: boolean) {
    setTogglingOverride(true)
    await onSave({ ...profile, use_override: next })
    setTogglingOverride(false)
  }

  const globalFields = (activeType === 'speaker'
    ? ([
        ['name', 'Name', globalValue?.name], ['title', 'Job Title', globalValue?.job_title],
        ['company', 'Company', globalValue?.company_name], ['country', 'Country', globalValue?.country],
      ] as const)
    : ([['company', 'Company Name', globalValue?.company_name], ['country', 'Country', globalValue?.country]] as const)
  ).filter(([key]) => activeType !== 'speaker' || usedFields.has(key as (typeof SPEAKER_PLACEHOLDER_FIELDS)[number]))

  return (
    <div style={{ marginBottom: '10px', display: 'grid', gap: '8px' }}>
      <div style={{ padding: '12px', borderRadius: '10px', border: `1.5px solid ${!useOverride ? 'var(--teal-mid)' : 'var(--border-light)'}`, background: !useOverride ? 'var(--teal-light)' : 'var(--surface)' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: togglingOverride ? 'default' : 'pointer', marginBottom: '8px' }}>
          <input type="checkbox" checked={!useOverride} disabled={togglingOverride} onChange={() => setUseOverride(false)} style={{ margin: 0 }} />
          <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--ink2)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Use Global Default</span>
          <Link href="/brand-content/brand/creative-standards?tab=placeholders" onClick={e => e.stopPropagation()} style={{ marginLeft: 'auto', fontSize: '11.5px', fontWeight: 700, color: 'var(--teal-mid)' }}>Manage →</Link>
        </label>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          {globalValue?.photo_url && (
            // eslint-disable-next-line @next/next/no-img-element -- small remote thumbnail from Supabase storage, not worth next/image config for
            <img src={globalValue.photo_url} alt="Global placeholder" style={{ width: '40px', height: '40px', borderRadius: '8px', objectFit: 'cover', border: '1px solid var(--border)', flexShrink: 0 }} />
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px' }}>
            {globalFields.length === 0 ? (
              <span style={{ fontSize: '11px', color: 'var(--ink4)' }}>This variant&apos;s layers don&apos;t use any placeholder-backed fields.</span>
            ) : globalFields.map(([key, label, val]) => (
              <span key={key} style={{ fontSize: '11px', color: 'var(--ink3)' }}>
                <span style={{ color: 'var(--ink4)' }}>{label}: </span>{val || <span style={{ color: 'var(--ink4)' }}>not set</span>}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div style={{ padding: '12px', borderRadius: '10px', border: `1.5px solid ${useOverride ? 'var(--teal-mid)' : 'var(--border-light)'}`, background: 'var(--surface)' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: togglingOverride ? 'default' : 'pointer' }}>
          <input type="checkbox" checked={useOverride} disabled={togglingOverride} onChange={() => setUseOverride(true)} style={{ margin: 0 }} />
          <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--ink2)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Override for this event</span>
        </label>
        {useOverride && (
          <div style={{ marginTop: '10px' }}>
            <PlaceholderOverrideFields activeType={activeType} profile={profile} onSave={onSave} usedFields={usedFields} />
          </div>
        )}
      </div>
    </div>
  )
}

function PlaceholderOverrideFields({ activeType, profile, onSave, usedFields }: {
  activeType: StakeholderKind; profile: PlaceholderProfile
  onSave: (profile: PlaceholderProfile) => Promise<void>
  usedFields: Set<(typeof SPEAKER_PLACEHOLDER_FIELDS)[number]>
}) {
  const [draft, setDraft] = useState<PlaceholderProfile>(profile)
  const [saving, setSaving] = useState(false)

  async function handleSave() {
    setSaving(true)
    await onSave(draft)
    setSaving(false)
  }

  const fieldStyle: React.CSSProperties = { fontSize: '11px', color: 'var(--ink3)', display: 'block' }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
      {activeType === 'speaker' ? (
        usedFields.size === 0 ? (
          <div style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--ink4)' }}>
            This variant&apos;s layers don&apos;t use any placeholder-backed fields yet — add a Name/Title/Company/Country or Headline text layer first.
          </div>
        ) : (
          <>
            {usedFields.has('name') && <label style={fieldStyle}>Name<Input value={draft.name ?? ''} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} style={{ width: '100%', marginTop: '3px' }} /></label>}
            {usedFields.has('title') && <label style={fieldStyle}>Job Title<Input value={draft.job_title ?? ''} onChange={e => setDraft(d => ({ ...d, job_title: e.target.value }))} style={{ width: '100%', marginTop: '3px' }} /></label>}
            {usedFields.has('company') && <label style={fieldStyle}>Company<Input value={draft.company_name ?? ''} onChange={e => setDraft(d => ({ ...d, company_name: e.target.value }))} style={{ width: '100%', marginTop: '3px' }} /></label>}
            {usedFields.has('country') && <label style={fieldStyle}>Country<Input value={draft.country ?? ''} onChange={e => setDraft(d => ({ ...d, country: e.target.value }))} style={{ width: '100%', marginTop: '3px' }} /></label>}
            {usedFields.has('headline_lead') && <label style={{ ...fieldStyle, gridColumn: '1 / -1' }}>Headline — Lead (optional, white)<Input value={draft.headline_lead ?? ''} onChange={e => setDraft(d => ({ ...d, headline_lead: e.target.value }))} style={{ width: '100%', marginTop: '3px' }} /></label>}
            {usedFields.has('headline_emphasis') && <label style={{ ...fieldStyle, gridColumn: '1 / -1' }}>Headline — Emphasis (accent color)<Input value={draft.headline_emphasis ?? ''} onChange={e => setDraft(d => ({ ...d, headline_emphasis: e.target.value }))} style={{ width: '100%', marginTop: '3px' }} /></label>}
            {usedFields.has('headline_trail') && <label style={{ ...fieldStyle, gridColumn: '1 / -1' }}>Headline — Trail (optional, white)<Input value={draft.headline_trail ?? ''} onChange={e => setDraft(d => ({ ...d, headline_trail: e.target.value }))} style={{ width: '100%', marginTop: '3px' }} /></label>}
            {usedFields.has('headline_full') && <label style={{ ...fieldStyle, gridColumn: '1 / -1' }}>Headline — Full (continuous)<Input value={draft.headline_full ?? ''} onChange={e => setDraft(d => ({ ...d, headline_full: e.target.value }))} style={{ width: '100%', marginTop: '3px' }} /></label>}
          </>
        )
      ) : (
        <>
          <label style={{ ...fieldStyle, gridColumn: '1 / -1' }}>Company Name<Input value={draft.company_name ?? ''} onChange={e => setDraft(d => ({ ...d, company_name: e.target.value }))} style={{ width: '100%', marginTop: '3px' }} /></label>
          <label style={{ ...fieldStyle, gridColumn: '1 / -1' }}>Country<Input value={draft.country ?? ''} onChange={e => setDraft(d => ({ ...d, country: e.target.value }))} style={{ width: '100%', marginTop: '3px' }} /></label>
        </>
      )}
      <div style={{ gridColumn: '1 / -1', fontSize: '10.5px', color: 'var(--ink4)' }}>
        These fields are authoritative while &quot;Override for this event&quot; is checked — a field left blank shows sample text, NOT the global default. Placeholder photo/logo always uses the global default photo, managed on its own page.
      </div>
      <div style={{ gridColumn: '1 / -1' }}>
        <Button variant="teal" onClick={handleSave} disabled={saving}>{saving ? 'Saving…' : 'Save Override'}</Button>
      </div>
    </div>
  )
}

function NumField({ label, value, onChange, pushUndo, discardLastUndo }: {
  label: string; value: number; onChange: (v: number) => void
  pushUndo?: () => void; discardLastUndo?: () => void
}) {
  // Undo commit point (2026-07-31): snapshot on focus (before any edit),
  // discard that snapshot on blur if the value never actually changed —
  // live typing keeps using the unthrottled onChange below, this is a
  // separate side-channel so undo doesn't get an entry per keystroke.
  const focusValueRef = useRef(value)
  return (
    <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'block' }}>
      {label}
      <Input type="number" value={value}
        onFocus={() => { focusValueRef.current = value; pushUndo?.() }}
        onChange={e => onChange(Number(e.target.value))}
        onBlur={() => { if (focusValueRef.current === value) discardLastUndo?.() }}
        style={{ width: '100%', marginTop: '3px' }} />
    </label>
  )
}

// Image layers default to full-bleed (newLayer() above), but aren't locked
// to it — the box overlay on the live preview (LayerBoxOverlay) can
// drag/resize them like any other layer (2026-07-29 unification); the
// NumFields below are the precise-entry counterpart to that.
//
// "Upload Reference Layer (auto-position)" (2026-08-01, replaces the old
// plain "Upload PNG" button) — mirrors PhotoSlotLayerFields' pattern, but
// simpler: an Image layer's art is static, the same on every announcement
// (background art, decorative overlays, branding blocks), so there's no
// "reference vs. real content" distinction the way there is for a
// photo_slot's per-speaker photo. One upload does double duty — the
// alpha-trimmed PNG becomes the box (x/y/width/height) AND the real
// asset_url — instead of today's two-step "upload art" then "manually type
// X/Y/W/H." Always sends detect_face=false — a background/graphic layer
// never has a face to detect, and running Gemini against it would just
// waste a call and return meaningless data (see derive-alignment/route.ts).
// Reference layers must be exported at exactly the variant's canvas size (2026-09-29). FSF's
// branding team uploaded 1080px art onto a 1024px Website Photo canvas without knowing — the
// preview then failed with no explanation. Checked at upload time, in the browser, so the
// mistake is caught while they're still building the template. Non-blocking: the upload still
// goes through (the renderer scales oversized art to fit), the warning just says how to fix it.
async function readImageSize(file: File): Promise<{ w: number; h: number } | null> {
  try { const bmp = await createImageBitmap(file); const size = { w: bmp.width, h: bmp.height }; bmp.close(); return size } catch { return null }
}
// Badge references only need the right PROPORTIONS (checked by badgeShapeError); branding exports them at any scale
// (e.g. 355×538 for a 709×1075 canvas). Resample to the exact canvas size so the head-box maths and the compositor
// work in canvas pixels, exactly as if it had been exported at full size. Alpha is kept (PNG).
async function resampleToCanvas(file: File, w: number, h: number): Promise<File> {
  const bmp = await createImageBitmap(file)
  if (bmp.width === w && bmp.height === h) { bmp.close(); return file }
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const ctx = c.getContext('2d')!; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bmp, 0, 0, w, h); bmp.close()
  const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/png'))
  return blob ? new File([blob], file.name.replace(/\.[^.]+$/, '') + '.png', { type: 'image/png' }) : file
}
function sizeMismatchMessage(w: number, h: number, cw: number, ch: number): string | null {
  if (w === cw && h === ch) return null
  return `Wrong size: this image is ${w}×${h}px but this variant's canvas is ${cw}×${ch}px. Reference layers must be exported at exactly ${cw}×${ch}px — please ask the branding team to re-export it. Until then it is scaled to fit, so positions and the crop may be slightly off.`
}
// Badge variants are strict (2026-10-02): a PNG (photo reference, or a hand-made preview) must have the SAME PROPORTIONS as the
// badge artwork — any resolution is fine (a bigger export is welcome), any other shape is refused rather than silently stretched.
function badgeShapeError(dims: { w: number; h: number } | null, print: { width_mm: number; height_mm: number }): string | null {
  if (!dims) return null
  const want = print.width_mm / print.height_mm, got = dims.w / dims.h
  if (Math.abs(got - want) / want <= 0.01) return null
  return `Not accepted: this PNG is ${dims.w} × ${dims.h} px (shape ${got.toFixed(3)}) but this badge's artwork is ${print.width_mm} × ${print.height_mm} mm (shape ${want.toFixed(3)}). Export it with the same proportions — any resolution works, e.g. ${Math.round(print.width_mm / 25.4 * 600)} × ${Math.round(print.height_mm / 25.4 * 600)} px.`
}
function boundsMessage(layer: { x: number; y: number; width: number; height: number }, cw: number, ch: number): string | null {
  if (layer.x + layer.width <= cw && layer.y + layer.height <= ch) return null
  return `This layer is ${layer.width}×${layer.height}px but the canvas is only ${cw}×${ch}px — the image was probably exported at the wrong size. Ask the branding team to re-export it at ${cw}×${ch}px.`
}
function SizeWarning({ message }: { message: string | null }) {
  if (!message) return null
  return <div style={{ gridColumn: '1 / -1', fontSize: '11px', lineHeight: 1.4, color: 'var(--amber)', border: '1px solid var(--amber)', borderRadius: '6px', padding: '6px 9px' }}>⚠ {message}</div>
}

// ── Speaker Badge: vector layer PDF upload + common back (2026-10-02) ─────────────────────────────────────────
// Branding exports each layer (logo block, panel, common back) as a single-page vector PDF at the full bleed page
// size. The server checks the page size, stores the PDF (embedded as TRUE VECTOR in the print file) and renders a PNG
// preview from it, which is what this editor and the review grid composite. If the automatic preview can't be made, a
// PNG of the same layer can be uploaded by hand as the preview (the PDF still prints as vector).
async function uploadBadgePdf(file: File, eventId: string, templateType: string, print: { width_mm: number; height_mm: number }): Promise<{ pdf_url: string; preview_url: string | null; preview_error: string | null; width_mm: number; height_mm: number }> {
  const form = new FormData()
  form.append('file', file); form.append('event_id', eventId); form.append('template_type', templateType)
  form.append('expect_width_mm', String(print.width_mm)); form.append('expect_height_mm', String(print.height_mm))
  const res = await fetch('/api/events/templates/upload-pdf', { method: 'POST', body: form })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Could not upload that PDF.')
  return data
}
async function uploadPreviewPng(file: File, eventId: string, templateType: string): Promise<string> {
  const form = new FormData(); form.append('file', file); form.append('event_id', eventId); form.append('template_type', templateType)
  const res = await fetch('/api/events/templates/upload', { method: 'POST', body: form })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.url) throw new Error(data.error || 'Could not upload that PNG.')
  return data.url
}

function BadgePdfLayerFields({ layer, onChange, eventId, templateType, canvasWidth, canvasHeight, print }: {
  layer: ImageLayer; onChange: (patch: Partial<ImageLayer>) => void; eventId: string; templateType: string; canvasWidth: number; canvasHeight: number; print: NonNullable<Variant['print']>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [needsPng, setNeedsPng] = useState<string | null>(null)

  async function onPdf(file: File) {
    setBusy(true); setError(null); setNeedsPng(null)
    try {
      const r = await uploadBadgePdf(file, eventId, templateType, print)
      // Layer art is authored in place at the full page size — it always fills the badge canvas.
      onChange({ print_pdf_url: r.pdf_url, ...(r.preview_url ? { asset_url: r.preview_url } : {}), x: 0, y: 0, width: canvasWidth, height: canvasHeight })
      if (!r.preview_url) setNeedsPng(r.preview_error)
    } catch (e) { setError(e instanceof Error ? e.message : 'Upload failed.') }
    setBusy(false)
  }
  async function onPng(file: File) {
    setBusy(true); setError(null)
    const refused = badgeShapeError(await readImageSize(file), print)
    if (refused) { setError(refused); setBusy(false); return }
    try { onChange({ asset_url: await uploadPreviewPng(file, eventId, templateType) }); setNeedsPng(null) } catch (e) { setError(e instanceof Error ? e.message : 'Upload failed.') }
    setBusy(false)
  }
  const btn = { padding: '7px 14px', borderRadius: '8px', border: '1.5px solid var(--border)', background: 'transparent', color: 'var(--ink2)', fontSize: '12px', fontWeight: 700, cursor: 'pointer' } as const
  return (
    <>
      <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        {layer.asset_url && (
          // eslint-disable-next-line @next/next/no-img-element -- small admin-only thumbnail
          <img src={layer.asset_url} alt="Layer preview" style={{ width: '40px', height: '60px', objectFit: 'cover', borderRadius: '4px', border: '1px solid var(--border-light)', background: 'var(--card-hi)' }} />
        )}
        <label style={btn}>
          {busy ? 'Uploading…' : layer.print_pdf_url ? 'Replace layer PDF' : 'Upload layer PDF (vector)'}
          <input type="file" accept="application/pdf" style={{ display: 'none' }} disabled={busy} onChange={e => { const f = e.target.files?.[0]; if (f) onPdf(f); e.target.value = '' }} />
        </label>
        {layer.print_pdf_url && <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--teal-mid)' }}>✓ Vector PDF saved</span>}
      </div>
      <div style={{ gridColumn: '1 / -1', fontSize: '10.5px', color: 'var(--ink3)', lineHeight: 1.4 }}>
        Single-page PDF exported from Illustrator at this badge&apos;s full bleed size ({print.width_mm} × {print.height_mm} mm), art positioned in place, text outlined. It prints as true vector; the preview image shown here is made from it automatically.
      </div>
      {needsPng && (
        <div style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--amber)' }}>
          ⚠ {needsPng}{' '}
          <label style={{ ...btn, display: 'inline-block', marginTop: '6px' }}>Upload preview PNG
            <input type="file" accept="image/png" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) onPng(f); e.target.value = '' }} />
          </label>
        </div>
      )}
      {error && <div style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--red)' }}>{error}</div>}
    </>
  )
}

// Variant-level badge settings: what the badge is, and the common back (appended once as the last page of every print file).
function BadgeSettings({ variant, eventId, activeType, onChange, onResize }: { variant: Variant; eventId: string; activeType: StakeholderKind; onChange: (print: NonNullable<Variant['print']>) => void; onResize: (print: NonNullable<Variant['print']>) => void }) {
  const print = variant.print!
  const trimW = +(print.width_mm - 2 * print.bleed_mm).toFixed(2), trimH = +(print.height_mm - 2 * print.bleed_mm).toFixed(2)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [edit, setEdit] = useState<{ w: string; h: string; bleed: string } | null>(null)
  const ew = Number(edit?.w), eh = Number(edit?.h), eb = Number(edit?.bleed)
  const editValid = !!edit && ew >= 20 && ew <= 400 && eh >= 20 && eh <= 400 && eb >= 0 && eb <= 15
  const editPage = editValid ? { width_mm: +(ew + 2 * eb).toFixed(2), height_mm: +(eh + 2 * eb).toFixed(2), bleed_mm: eb } : null
  const sizeChanges = !!editPage && (Math.abs(editPage.width_mm - print.width_mm) > 0.01 || Math.abs(editPage.height_mm - print.height_mm) > 0.01)
  const hasUploads = !!print.back_pdf_url || variant.layers.some(l => l.type === 'image' && l.print_pdf_url)
  async function onBack(file: File) {
    setBusy(true); setError(null)
    try {
      const r = await uploadBadgePdf(file, eventId, activeType, print)
      onChange({ ...print, back_pdf_url: r.pdf_url, back_preview_url: r.preview_url ?? print.back_preview_url })
      if (!r.preview_url && r.preview_error) setError(r.preview_error)
    } catch (e) { setError(e instanceof Error ? e.message : 'Upload failed.') }
    setBusy(false)
  }
  return (
    <div style={{ marginBottom: '14px', padding: '12px 14px', border: '1px solid var(--border-light)', borderRadius: '10px', background: 'var(--card-hi)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginBottom: '10px' }}>
        <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--ink)' }}>{variant.category === 'memento' ? 'Speaker Memento — print specs' : 'Speaker Badge — print specs'}</div>
        {!edit && <Button variant="ghost" onClick={() => setEdit({ w: String(trimW), h: String(trimH), bleed: String(print.bleed_mm) })}>Edit specs</Button>}
      </div>
      {edit && (
        <div style={{ marginBottom: '12px', padding: '12px', borderRadius: '8px', background: 'var(--card)', border: '1px solid var(--border)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '10px' }}>
            {([['Trim width (mm)', 'w'], ['Trim height (mm)', 'h'], ['Bleed (mm, each side)', 'bleed']] as const).map(([label, key]) => (
              <label key={key} style={{ fontSize: '12px', color: 'var(--ink3)' }}>
                {label}
                <Input type="number" min={0} step="0.1" value={edit[key]} onChange={e => setEdit(v => (v ? { ...v, [key]: e.target.value } : v))} style={{ marginTop: '3px' }} />
              </label>
            ))}
          </div>
          <div style={{ marginTop: '10px', fontSize: '13px', color: editPage ? 'var(--ink2)' : 'var(--red)', lineHeight: 1.5 }}>
            {editPage ? <>Artwork size will be <strong>{editPage.width_mm} × {editPage.height_mm} mm</strong>.</> : 'Trim 20–400 mm, bleed 0–15 mm.'}
          </div>
          {sizeChanges && hasUploads && (
            <div style={{ marginTop: '6px', fontSize: '13px', color: 'var(--amber)', lineHeight: 1.5 }}>
              The artwork size changes, so the uploaded layer PDFs and the common back are removed. Upload them again at the new size. Layer positions are scaled to fit.
            </div>
          )}
          <div style={{ marginTop: '10px', display: 'flex', gap: '8px' }}>
            <Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
            <Button variant="teal" disabled={!editPage} onClick={() => { if (editPage) { onResize(editPage); setEdit(null) } }}>Save specs</Button>
          </div>
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', marginBottom: '12px' }}>
        {[
          ['Artwork size (PDF page)', `${print.width_mm} × ${print.height_mm} mm`],
          ['Trim size (cut line)', `${trimW} × ${trimH} mm`],
          ['Bleed', `${print.bleed_mm} mm each side`],
        ].map(([label, value]) => (
          <div key={label} style={{ padding: '10px 12px', borderRadius: '8px', background: 'var(--card)', border: '1px solid var(--border-light)' }}>
            <div style={{ fontSize: '12px', color: 'var(--ink3)', marginBottom: '3px' }}>{label}</div>
            <div style={{ fontSize: '16px', fontWeight: 800, color: 'var(--ink)' }}>{value}</div>
          </div>
        ))}
      </div>
      <div style={{ fontSize: '13px', color: 'var(--ink2)', lineHeight: 1.5, marginBottom: '12px' }}>
        Every upload must match the artwork size. Layer PDFs are vector; text prints as outlines.
      </div>
      {variant.category !== 'memento' && <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        {print.back_preview_url && (
          // eslint-disable-next-line @next/next/no-img-element -- small admin-only thumbnail
          <img src={print.back_preview_url} alt="Common back" style={{ width: '40px', height: '60px', objectFit: 'cover', borderRadius: '4px', border: '1px solid var(--border-light)' }} />
        )}
        <label style={{ padding: '7px 14px', borderRadius: '8px', border: '1.5px solid var(--border)', background: 'transparent', color: 'var(--ink2)', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}>
          {busy ? 'Uploading…' : print.back_pdf_url ? 'Replace common back (PDF)' : 'Upload common back (PDF)'}
          <input type="file" accept="application/pdf" style={{ display: 'none' }} disabled={busy} onChange={e => { const f = e.target.files?.[0]; if (f) onBack(f); e.target.value = '' }} />
        </label>
        {print.back_pdf_url ? <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--teal-mid)' }}>✓ Common back saved — added once, as the last page of each print file</span> : <span style={{ fontSize: '11px', color: 'var(--amber)' }}>No common back yet</span>}
      </div>}
      {error && <div style={{ fontSize: '11px', color: 'var(--red)', marginTop: '8px' }}>{error}</div>}
    </div>
  )
}

// Download the memento artwork sample: the full-size render of the draft (transparent PNG for a plain memento) with the placeholder speaker,
// so a vendor can check the format before any real batch.
function downloadDataUrl(dataUrl: string, filename: string) {
  const a = document.createElement('a'); a.href = dataUrl; a.download = filename; document.body.appendChild(a); a.click(); a.remove()
}
const artworkFileName = (v: Variant) => `${(v.name || 'memento').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')}-sample-artwork.png`

// Quick preview: a clean, full-size render of the draft in a popup (no drag boxes, mockup/preview layers left out) so
// branding can verify the template. Badge templates also get "Download print PDF": a real sample print file built from
// the same placeholder content (instruction page, badge, common back) to inspect in Illustrator.
function QuickPreviewModal({ variant, eventId, activeType, titleCardSample, onClose }: { variant: Variant; eventId: string; activeType: StakeholderKind; titleCardSample?: { type: string; stage: string; title: string; count: number; moderator: boolean }; onClose: () => void }) {
  const [image, setImage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const isBadge = (variant.category === 'badge' || variant.category === 'memento') && !!variant.print

  // The fetch itself sets no state, so it can run straight from the open-effect; results are applied in the callback.
  async function fetchPreview(): Promise<{ image: string | null; error: string | null; notice: string | null }> {
    try {
      const res = await fetch('/api/events/templates/preview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event_id: eventId, stakeholder_type: activeType, variant, full_res: true, hide_reference_layers: true, ...(titleCardSample ? { title_card_preview: { session_type: titleCardSample.type, session_stage: titleCardSample.stage, session_title: titleCardSample.title, count: titleCardSample.count, moderator: titleCardSample.moderator } } : {}) }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? `Preview failed (${res.status})`)
      return { image: data.preview_data_url, error: null, notice: data.website_photo_error ?? null }
    } catch (e) { return { image: null, error: e instanceof Error ? e.message : 'Preview failed.', notice: null } }
  }
  function applyPreview(r: { image: string | null; error: string | null; notice: string | null }) {
    setImage(r.image); setError(r.error); setNotice(r.notice); setLoading(false)
  }
  function refresh() { setLoading(true); void fetchPreview().then(applyPreview) }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- renders the draft once on open; Refresh re-renders it
  useEffect(() => { void fetchPreview().then(applyPreview) }, [])

  async function downloadPdf() {
    setDownloading(true); setDownloadError(null)
    try {
      const res = await fetch('/api/events/templates/print-preview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event_id: eventId, stakeholder_type: activeType, variant }),
      })
      if (!res.ok) { const data = await res.json().catch(() => ({})); throw new Error(data.error ?? `Could not build the print file (${res.status})`) }
      const blob = await res.blob()
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'badge-sample-print.pdf'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (e) { setDownloadError(e instanceof Error ? e.message : 'Download failed.') }
    setDownloading(false)
  }

  const print = variant.print
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, black 70%, transparent)', zIndex: 70, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{ width: isBadge ? '760px' : '640px', maxWidth: '100%', maxHeight: '100%', overflow: 'auto', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '14px', padding: '18px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginBottom: '12px', flexWrap: 'wrap' }}>
          <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ink)' }}>Quick preview — {variant.name || 'Untitled variant'}</div>
          <div style={{ display: 'flex', gap: '8px' }}>
            {variant.category === 'memento' && image && <Button variant="teal" onClick={() => downloadDataUrl(image, artworkFileName(variant))}>Download artwork (PNG)</Button>}
            <Button variant="ghost" onClick={refresh} disabled={loading}>{loading ? 'Rendering…' : 'Refresh'}</Button>
            <Button variant="ghost" onClick={onClose}>Close</Button>
          </div>
        </div>
        {isBadge && print && (
          <div style={{ fontSize: '13px', color: 'var(--ink2)', marginBottom: '12px' }}>
            Artwork {print.width_mm} × {print.height_mm} mm · Trim {+(print.width_mm - 2 * print.bleed_mm).toFixed(2)} × {+(print.height_mm - 2 * print.bleed_mm).toFixed(2)} mm · Bleed {print.bleed_mm} mm. Placeholder content.
          </div>
        )}
        <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'center', background: 'var(--surface)', borderRadius: '10px', padding: '14px' }}>
          <div style={{ textAlign: 'center' }}>
            {isBadge && <div style={{ fontSize: '12px', color: 'var(--ink3)', marginBottom: '4px' }}>Front</div>}
            {image ? (
              // eslint-disable-next-line @next/next/no-img-element -- data: URL preview
              <img src={image} alt="Quick preview" style={{ display: 'block', maxWidth: '100%', maxHeight: '70vh', width: 'auto', height: 'auto', background: 'repeating-conic-gradient(var(--card-hi) 0% 25%, var(--card) 0% 50%) 0 0 / 16px 16px', opacity: loading ? 0.5 : 1 }} />
            ) : (
              <div style={{ width: '260px', padding: '60px 10px', fontSize: '13px', color: error ? 'var(--red)' : 'var(--ink3)' }}>{error ?? 'Rendering…'}</div>
            )}
          </div>
          {isBadge && print?.back_preview_url && (
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '12px', color: 'var(--ink3)', marginBottom: '4px' }}>Common back</div>
              {/* eslint-disable-next-line @next/next/no-img-element -- small admin-only thumbnail */}
              <img src={print.back_preview_url} alt="Common back" style={{ display: 'block', maxHeight: '70vh', maxWidth: '100%', width: 'auto', height: 'auto' }} />
            </div>
          )}
        </div>
        {notice && <div style={{ marginTop: '10px', fontSize: '13px', fontWeight: 700, color: 'var(--amber)' }}>{notice}</div>}
        {isBadge && (
          <div style={{ marginTop: '14px', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <Button variant="teal" onClick={() => void downloadPdf()} disabled={downloading}>{downloading ? 'Building PDF…' : 'Download print PDF'}</Button>
            <span style={{ fontSize: '13px', color: 'var(--ink3)', lineHeight: 1.5 }}>{variant.category === 'memento' ? 'A real sample file: a contents page, then the memento (background vector + placeholder speaker). Open it in Illustrator to check.' : 'A real sample file: instruction page, the badge, then the common back. Open it in Illustrator to check.'}</span>
          </div>
        )}
        {downloadError && <div style={{ marginTop: '8px', fontSize: '13px', color: 'var(--red)' }}>{downloadError}</div>}
      </div>
    </div>
  )
}

// Preview layer: a mockup (PNG/JPG/PDF) drawn semi-transparent over the canvas in Generate Preview so text and photo
// layers can be placed against it. The compositor skips it for every real render (see ImageLayer.reference_only).
async function toPngFile(file: File): Promise<File> {
  if (file.type === 'image/png') return file
  const bmp = await createImageBitmap(file)
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height
  c.getContext('2d')!.drawImage(bmp, 0, 0); bmp.close()
  const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/png'))
  if (!blob) throw new Error('Could not read that image.')
  return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.png', { type: 'image/png' })
}
function PreviewLayerFields({ layer, onChange, pushUndo, discardLastUndo, eventId, activeType }: {
  layer: ImageLayer; onChange: (patch: Partial<ImageLayer>) => void; pushUndo: () => void; discardLastUndo: () => void; eventId: string; activeType: StakeholderKind
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function onFile(file: File) {
    setBusy(true); setError(null)
    try {
      let url: string
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        const form = new FormData()
        form.append('file', file); form.append('event_id', eventId); form.append('template_type', activeType)
        const res = await fetch('/api/events/templates/upload-pdf', { method: 'POST', body: form })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'Could not upload that PDF.')
        if (!data.preview_url) throw new Error(data.preview_error || 'Could not make an image from that PDF — upload a PNG instead.')
        url = data.preview_url
      } else {
        url = await uploadPreviewPng(await toPngFile(file), eventId, activeType)
      }
      onChange({ asset_url: url })
    } catch (e) { setError(e instanceof Error ? e.message : 'Upload failed.') }
    setBusy(false)
  }
  return (
    <>
      <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <label style={{ padding: '7px 14px', borderRadius: '8px', border: '1.5px solid var(--border)', color: 'var(--ink2)', fontSize: '12px', fontWeight: 700, cursor: busy ? 'default' : 'pointer', width: 'fit-content' }}>
          {busy ? 'Uploading…' : layer.asset_url ? 'Replace preview (PNG, JPG or PDF)' : 'Upload preview (PNG, JPG or PDF)'}
          <input type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf" disabled={busy} style={{ display: 'none' }}
            onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onFile(f) }} />
        </label>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', lineHeight: 1.5 }}>
          Shown in Generate Preview only, so you can line text up against a mockup. Never used in real announcements, website photos or print. Keep it last in the list so it sits on top.
        </div>
        {error && <div style={{ fontSize: '13px', color: 'var(--red)' }}>{error}</div>}
      </div>
      <NumField label="Opacity (%)" value={Math.round((layer.reference_opacity ?? 0.5) * 100)} onChange={v => onChange({ reference_opacity: Math.min(100, Math.max(5, v)) / 100 })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
    </>
  )
}

function ImageLayerFields({ layer, onChange, pushUndo, discardLastUndo, eventId, canvasWidth, canvasHeight, variantCategory, variantPrint, activeType }: {
  layer: ImageLayer; onChange: (patch: Partial<ImageLayer>) => void
  pushUndo: () => void; discardLastUndo: () => void; eventId: string; canvasWidth: number; canvasHeight: number
  variantCategory?: Variant['category']; variantPrint?: Variant['print']; activeType?: StakeholderKind
}) {
  const [analyzing, setAnalyzing] = useState(false)
  const [analyzeError, setAnalyzeError] = useState<string | null>(null)
  const [uploadSizeWarning, setUploadSizeWarning] = useState<string | null>(null)

  async function analyzeReferenceLayer(file: File) {
    setAnalyzing(true)
    setAnalyzeError(null)
    const dims = await readImageSize(file)
    setUploadSizeWarning(dims ? sizeMismatchMessage(dims.w, dims.h, canvasWidth, canvasHeight) : null)
    const form = new FormData()
    form.append('file', file)
    form.append('event_id', eventId)
    form.append('detect_face', 'false')
    // Never trim — 2026-08-16, per Madhu: every reference layer (background,
    // foreground overlay, design element) is exported at the template's own
    // full canvas size, with the actual art already positioned wherever it
    // should visually sit and everything else transparent. The reference
    // file stays the literal rendered asset forever (see the 'image' branch
    // of composite.ts), so its own internal composition already IS the
    // layout — trimming would only throw that away, same root cause as the
    // speaker-photo box-too-tight bugs (see deriveAlignmentTarget's doc
    // comment).
    form.append('trim_to_content', 'false')
    const res = await fetch('/api/events/templates/derive-alignment', { method: 'POST', body: form })
    const data = await res.json().catch(() => ({}))
    if (res.ok) {
      onChange({ x: data.box.x, y: data.box.y, width: data.box.width, height: data.box.height, asset_url: data.reference_url })
    } else {
      setAnalyzeError(data.error || 'Could not analyze that reference image.')
    }
    setAnalyzing(false)
  }

  // Badge layers are vector PDFs (2026-10-02), not PNG references.
  if ((variantCategory === 'badge' || variantCategory === 'memento') && variantPrint) {
    return <BadgePdfLayerFields layer={layer} onChange={onChange} eventId={eventId} templateType={activeType ?? 'speaker'} canvasWidth={canvasWidth} canvasHeight={canvasHeight} print={variantPrint} />
  }

  return (
    <>
      <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: '10px' }}>
        {layer.asset_url && (
          // eslint-disable-next-line @next/next/no-img-element -- small admin-only thumbnail, not worth next/image's remote-loader setup
          <img src={layer.asset_url} alt="Layer asset" style={{ width: '40px', height: '50px', objectFit: 'cover', borderRadius: '4px', border: '1px solid var(--border-light)' }} />
        )}
        <label style={{ padding: '7px 14px', borderRadius: '8px', border: '1.5px solid var(--border)', background: 'transparent', color: 'var(--ink2)', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}>
          {analyzing ? 'Analyzing…' : layer.asset_url ? 'Replace (auto-position)' : 'Upload Reference Layer (auto-position)'}
          <input type="file" accept="image/png" style={{ display: 'none' }} disabled={analyzing}
            onChange={e => { const f = e.target.files?.[0]; if (f) analyzeReferenceLayer(f); e.target.value = '' }} />
        </label>
      </div>
      <ProcessingOverlay active={analyzing} label="Analyzing reference layer…" sublabel="Detecting where the art sits on the canvas." estimatedMs={1500} />
      <div style={{ gridColumn: '1 / -1', fontSize: '10.5px', color: 'var(--ink3)', lineHeight: 1.4 }}>
        Upload a transparent PNG with the art already positioned where it should sit on the canvas — the box below and the rendered asset are both derived automatically from it. Manual fields below still work if you&apos;d rather set them by hand.
      </div>
      {analyzeError && <div style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--red)' }}>{analyzeError}</div>}
      <SizeWarning message={uploadSizeWarning ?? boundsMessage(layer, canvasWidth, canvasHeight)} />
      <NumField label="X" value={layer.x} onChange={x => onChange({ x })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
      <NumField label="Y" value={layer.y} onChange={y => onChange({ y })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
      <NumField label="Width" value={layer.width} onChange={width => onChange({ width })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
      <NumField label="Height" value={layer.height} onChange={height => onChange({ height })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
    </>
  )
}

// Matches the same lock LayerBoxOverlay.tsx's drag-resize enforces for
// logo boxes (a plain local duplicate, deliberately — see that file's
// LOGO_BOX_ASPECT_RATIO comment for why this doesn't come from a shared
// import: composite.ts pulls in `sharp`, and any runtime value import from
// it breaks the client bundle). Applied here too (2026-08-01, real bug
// caught live) because "Upload Reference Layer" sets the box from the
// uploaded PNG's own raw alpha-trim bounding box — completely bypassing
// the drag-resize lock, since it never goes through a drag at all. Shrinks
// the derived box to 2:1 around its own center, same as the manual snap
// already applied to the real "speaker logo" layer.
const LOGO_BOX_ASPECT_RATIO = 2 // width:height
function snapLogoBox(box: { x: number; y: number; width: number; height: number }) {
  const ratio = box.width / box.height
  let { width, height } = box
  if (ratio > LOGO_BOX_ASPECT_RATIO) width = height * LOGO_BOX_ASPECT_RATIO
  else height = width / LOGO_BOX_ASPECT_RATIO
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  return { x: Math.round(cx - width / 2), y: Math.round(cy - height / 2), width: Math.round(width), height: Math.round(height) }
}

// Warn when a photo_slot's head target leaves very little room below it —
// 2026-08-16, per Madhu: box height is capped by the canvas itself (auto-
// extending it further isn't always possible — see this variant's own
// canvas_height), so if the head is set to occupy a large share of
// whatever height IS available, there's a hard ceiling on how much torso/
// arm can ever show for a real speaker's photo, no matter how the box is
// sized. That's a genuine design trade-off (bigger head vs. more visible
// body), not a bug — this surfaces it directly in the editor instead of a
// branding user only discovering it via a clipped real photo later.
// Threshold (15% of the box's own height) is a starting heuristic, not a
// hard rule — tune if it fires too eagerly/rarely in practice.
const LOW_FOOTROOM_THRESHOLD = 0.15
function computeFootroomWarning(layer: PhotoSlotLayer): { footroomPct: number } | null {
  if (!layer.alignment) return null
  const refH = layer.alignment.reference_box_height ?? layer.height
  const headBottomPx = refH * (layer.alignment.target_head_center_y + layer.alignment.target_head_height / 2)
  const footroomPx = layer.height - headBottomPx
  const footroomPct = footroomPx / layer.height
  return footroomPct < LOW_FOOTROOM_THRESHOLD ? { footroomPct } : null
}

function PhotoSlotLayerFields({ layer, activeType, onChange, pushUndo, discardLastUndo, eventId, canvasWidth, canvasHeight, variantCategory, variantPrint }: {
  layer: PhotoSlotLayer; activeType: StakeholderKind; onChange: (patch: Partial<PhotoSlotLayer>) => void
  pushUndo: () => void; discardLastUndo: () => void; eventId: string; canvasWidth: number; canvasHeight: number
  variantCategory?: Variant['category']; variantPrint?: Variant['print']
}) {
  const sourceOptions: PhotoSlotLayer['source'][] = activeType === 'speaker' ? ['speaker_photo', 'speaker_logo'] : ['partner_logo']
  const [analyzing, setAnalyzing] = useState(false)
  const [analyzeError, setAnalyzeError] = useState<string | null>(null)

  const isPhoto = layer.source === 'speaker_photo'
  const [uploadSizeWarning, setUploadSizeWarning] = useState<string | null>(null)

  async function analyzeReferenceLayer(file: File) {
    setAnalyzing(true)
    setAnalyzeError(null)
    const dims = await readImageSize(file)
    if ((variantCategory === 'badge' || variantCategory === 'memento') && variantPrint) {
      const refused = badgeShapeError(dims, variantPrint)
      if (refused) { setAnalyzeError(refused); setAnalyzing(false); return }
      file = await resampleToCanvas(file, canvasWidth, canvasHeight)
      setUploadSizeWarning(null)
    } else {
      setUploadSizeWarning(dims ? sizeMismatchMessage(dims.w, dims.h, canvasWidth, canvasHeight) : null)
    }
    const form = new FormData()
    form.append('file', file)
    form.append('event_id', eventId)
    // Only a real speaker photo needs face detection — see
    // derive-alignment/route.ts's doc comment (2026-08-01, generalized to
    // every layer type). Without this, the route defaults to skipping
    // detection entirely, which would silently break real photo alignment.
    form.append('detect_face', isPhoto ? 'true' : 'false')
    // Speaker photos: never trim — the reference gets replaced by a real
    // photo scaled/positioned to match the SAME head ratio within the same
    // full frame (see deriveAlignmentTarget's doc comment). Logos: still
    // trim — a real logo has no "show more if available" concept, the box
    // just needs to be the small region where the reference logo actually
    // sits, not the whole canvas.
    form.append('trim_to_content', isPhoto ? 'false' : 'true')
    const res = await fetch('/api/events/templates/derive-alignment', { method: 'POST', body: form })
    const data = await res.json().catch(() => ({}))
    if (res.ok) {
      const trimmedBox = isPhoto ? data.box : snapLogoBox(data.box)
      // Auto-extend a speaker-photo box out to the canvas's bottom and
      // right edges — 2026-08-16, per Madhu: don't rely on a branding user
      // remembering to manually drag the box for footroom after uploading
      // a reference. Grows height DOWNWARD and width RIGHTWARD only (x/y —
      // the box's top-left origin — are never touched): the target head
      // position is a fraction of reference_box_width/height times the
      // box's OWN origin offset (layer.x/y, applied later at composite
      // time), so growing from the top-left corner is the one direction
      // that can never shift where the head ends up — growing the other
      // way (or resizing x/y) would need to also shift the origin to
      // compensate, which isn't worth the complexity for an automatic
      // default (a manual drag can still do that if a template genuinely
      // needs it). Logo boxes are untouched (aspect-locked, not
      // head-aligned). Extends ONLY — a trimmed box already reaching (or
      // past) an edge is left alone, never shrunk.
      const box = isPhoto
        ? { ...trimmedBox, width: Math.max(trimmedBox.width, canvasWidth - trimmedBox.x), height: Math.max(trimmedBox.height, canvasHeight - trimmedBox.y) }
        : trimmedBox
      onChange({
        x: box.x, y: box.y, width: box.width, height: box.height,
        // Saved (2026-07-31) so it can stand in for the real photo/logo when
        // previewing with no real stakeholder selected — see
        // PhotoSlotLayer.reference_url's doc comment in composite.ts. Only
        // for a photo does the cached head-box detection mean anything
        // (logos never go through alignAndCropPhoto).
        reference_url: data.reference_url,
        ...(isPhoto ? { reference_head_box: data.reference_head_box } : {}),
        // Face-alignment metadata only means anything for a speaker photo —
        // composite.ts only reads .alignment when source === 'speaker_photo',
        // but skip persisting it for logos so a logo layer's data doesn't
        // carry a meaningless "detected shot type".
        ...(isPhoto ? { alignment: {
          target_head_center_x: data.target_head_center_x, target_head_center_y: data.target_head_center_y, target_head_height: data.target_head_height, shot_type: data.shot_type,
          // Freezes the alignment ratios to THIS reference upload's own box
          // size — see PhotoAlignmentMeta's doc comment (face-alignment.ts)
          // for why this is what lets the box be resized afterward (e.g. to
          // add footroom below the head) without silently rescaling/moving
          // the head target.
          reference_box_width: data.reference_box_width, reference_box_height: data.reference_box_height,
        } } : {}),
      })
    } else {
      setAnalyzeError(data.error || 'Could not analyze that reference image.')
    }
    setAnalyzing(false)
  }

  return (
    <>
      <label style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--ink3)', display: 'block' }}>
        Source
        <Select value={layer.source} onChange={e => onChange({ source: e.target.value as PhotoSlotLayer['source'] })} style={{ width: '100%', marginTop: '3px' }}>
          {sourceOptions.map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
        </Select>
      </label>

      {/* Monochrome speaker photo (2026-10-01, DFS) — per template, because each template has its own photo
          layer. Announcement creatives only: Website Photo variants render through a separate path and stay in colour. */}
      {isPhoto && variantCategory !== 'website_photo' && (
        <label style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--ink3)', display: 'flex', alignItems: 'flex-start', gap: '6px', cursor: 'pointer', lineHeight: 1.4 }}>
          <input type="checkbox" checked={!!layer.monochrome} onChange={e => onChange({ monochrome: e.target.checked })} style={{ marginTop: '1px', width: '16px', height: '16px', flexShrink: 0 }} />
          <span>Monochrome (black &amp; white) speaker photo — applies to {variantCategory === 'memento' ? 'the memento artwork and its print file' : 'creatives generated from this template'}. Click Generate Preview to see it; already-generated announcements keep their colour until regenerated.</span>
        </label>
      )}

      <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <label style={{ padding: '7px 14px', borderRadius: '8px', border: '1.5px solid var(--border)', color: 'var(--ink2)', fontSize: '12px', fontWeight: 700, cursor: 'pointer', width: 'fit-content' }}>
          {analyzing ? 'Analyzing…' : 'Upload Reference Layer (auto-position)'}
          <input type="file" accept="image/png" style={{ display: 'none' }} disabled={analyzing}
            onChange={e => { const f = e.target.files?.[0]; if (f) analyzeReferenceLayer(f); e.target.value = '' }} />
        </label>
        <ProcessingOverlay
          active={analyzing}
          label={isPhoto ? 'Analyzing reference photo…' : 'Analyzing reference logo…'}
          sublabel={isPhoto ? 'Detecting position and running face alignment.' : 'Detecting where the logo sits on the canvas.'}
          estimatedMs={isPhoto ? 5500 : 1500}
        />
        <div style={{ fontSize: '10.5px', color: 'var(--ink3)', lineHeight: 1.4 }}>
          {isPhoto
            ? <>Upload a transparent PNG showing a dummy photo already correctly positioned — the box and face-alignment target below are derived automatically. This image can be anybody&apos;s photo, purely for positioning; it only stands in for the real photo in a placeholder preview when no Global Default photo is set above. Manual fields below still work if you&apos;d rather set them by hand.</>
            : layer.source === 'partner_logo'
              ? <>Upload a transparent PNG showing the logo already correctly positioned (e.g. a placeholder logo in its final spot) — the box below is derived automatically from where it sits. This image can be anybody&apos;s logo, purely for positioning; it only stands in for the real logo in a placeholder preview when no Global Default photo is set above. Manual fields below still work if you&apos;d rather set them by hand.</>
              : <>Upload a transparent PNG showing the logo already correctly positioned (e.g. a placeholder logo in its final spot) — the box below is derived automatically from where it sits, and this image also stands in for the real logo when previewing with Placeholder data selected. Manual fields below still work if you&apos;d rather set them by hand.</>}
        </div>
        {analyzeError && <div style={{ fontSize: '11px', color: 'var(--red)' }}>{analyzeError}</div>}
        <SizeWarning message={uploadSizeWarning ?? boundsMessage(layer, canvasWidth, canvasHeight)} />
        {isPhoto && layer.alignment && (
          <div style={{ fontSize: '11px', color: 'var(--teal-mid)', fontWeight: 700 }}>
            Face-aligned ✓ (detected shot type: {layer.alignment.shot_type.replace(/_/g, ' ')})
          </div>
        )}
        {isPhoto && layer.alignment && (() => {
          const footroom = computeFootroomWarning(layer)
          if (!footroom) return null
          return (
            <div style={{ fontSize: '10.5px', color: 'var(--amber)', fontWeight: 700, lineHeight: 1.5 }}>
              ⚠ Limited footroom — only ~{Math.round(footroom.footroomPct * 100)}% of the box is left below the head. Real
              speaker photos with more visible torso/arms will likely get cropped tighter here — consider a smaller
              head-size target, or accept the trade-off.
            </div>
          )
        })()}
        {layer.reference_url && (
          <div style={{ fontSize: '11px', color: 'var(--teal-mid)', fontWeight: 700 }}>
            Reference image saved ✓ (also a placeholder-preview fallback when no Global Default photo is set)
          </div>
        )}
      </div>

      <NumField label="X" value={layer.x} onChange={x => onChange({ x })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
      <NumField label="Y" value={layer.y} onChange={y => onChange({ y })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
      <NumField label="Width" value={layer.width} onChange={width => onChange({ width })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
      <NumField label="Height" value={layer.height} onChange={height => onChange({ height })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
    </>
  )
}

// Full weight support (2026-08-04, was Normal/Bold only) — per Madhu: "for
// most of our google fonts or custom fonts we also use font weight option
// too instead of just using regular/bold." Every standard CSS weight is
// always LISTED, but only ones the selected font genuinely has a distinct
// file for are selectable — see availableWeightsFor() below.
const WEIGHT_OPTIONS: { value: number; label: string }[] = [
  { value: 100, label: '100 · Thin' },
  { value: 200, label: '200 · Extra Light' },
  { value: 300, label: '300 · Light' },
  { value: 400, label: '400 · Regular' },
  { value: 500, label: '500 · Medium' },
  { value: 600, label: '600 · SemiBold' },
  { value: 700, label: '700 · Bold' },
  { value: 800, label: '800 · Extra Bold' },
  { value: 900, label: '900 · Black' },
]

// Client-safe duplicate of composite.ts's resolveFontWeight() — that
// module imports sharp/@napi-rs/canvas at the top level, native server-
// only deps this 'use client' page must never pull into the browser bundle.
function resolveWeightForUI(w: TextLayer['font_weight']): number {
  if (typeof w === 'number') return w
  if (w === 'bold') return 700
  return 400
}

// No custom font selected -> generic sans-serif fallback, which only ever
// had Normal/Bold to pick from before this feature existed — kept exactly
// that conservative for the no-font case rather than guessing how a
// generic system family handles the other 7 weights.
function availableWeightsFor(font: BrandFontOption | undefined): number[] {
  if (!font) return [400, 700]
  if (font.weights && Object.keys(font.weights).length > 0) return Object.keys(font.weights).map(Number)
  return [400, ...(font.bold_url ? [700] : [])]
}

function TextLayerFields({ layer, activeType, brandFonts, onChange, pushUndo, discardLastUndo, eventId, allLayers, variantCategory }: {
  variantCategory?: Variant['category']
  layer: TextLayer
  activeType: StakeholderKind
  brandFonts: Array<BrandFontOption>
  onChange: (patch: Partial<TextLayer>) => void
  pushUndo: () => void
  discardLastUndo: () => void
  eventId: string
  allLayers: Layer[]
}) {
  const snapCandidates = allLayers.filter((l): l is TextLayer => l.type === 'text' && l.id !== layer.id)
  const fieldOptions: TextLayer['field'][] = (variantCategory === 'thumbnail_layout' || variantCategory === 'title_card_layout') ? ['session_type', 'session_stage', 'session_title', 'custom'] : activeType === 'speaker'
    ? ['name', 'title', 'company', 'country', 'tier', 'headline_lead', 'headline_emphasis', 'headline_trail', 'headline_full', 'custom']
    : ['tier', 'custom']
  const [analyzing, setAnalyzing] = useState(false)
  const [analyzeError, setAnalyzeError] = useState<string | null>(null)
  const [styleDetected, setStyleDetected] = useState(false)

  // Counterpart to ImageLayerFields/PhotoSlotLayerFields' same button
  // (2026-08-01, styling guess added 2026-08-02) — a text layer always
  // renders its text live at generation time (wrapAndFit/canvas), so unlike
  // those two there's no asset_url/reference_url to persist here; the
  // uploaded reference PNG is analyzed and discarded. Always sends
  // detect_text_style:true (never detect_face — a name/title block has no
  // face to detect) — Madhu asked whether the branding team should also
  // have to manually re-type color/weight/align they can already see in
  // their own Canva mockup; text-style-detection.ts guesses those via
  // Gemini. Font FAMILY is never guessed (no reliable way to match a flat
  // image to one of this event's actual brand fonts) and stays manual
  // below regardless. font_size is derived locally from the box height and
  // the detected line_count, not asked of Gemini directly — it's only ever
  // a ceiling (wrapAndFit auto-shrinks to fit), so an exact pixel guess
  // isn't needed, just a reasonable starting point; 1.2 matches
  // text-layout.ts's own LINE_HEIGHT_RATIO.
  async function analyzeReferenceLayer(file: File) {
    setAnalyzing(true)
    setAnalyzeError(null)
    const form = new FormData()
    form.append('file', file)
    form.append('event_id', eventId)
    form.append('detect_face', 'false')
    // Text layers keep trimming — no asset ever renders here (live text via
    // wrapAndFit instead, the reference is analyzed and discarded), so the
    // box's job is "roughly where does the text sit and how big an area
    // does it need to wrap within" — a full-canvas box would break
    // wrapping/positioning/font-size-from-box-height entirely, unlike a
    // photo/image box which just gets more room. See deriveAlignmentTarget's
    // doc comment.
    form.append('trim_to_content', 'true')
    form.append('detect_text_style', 'true')
    const res = await fetch('/api/events/templates/derive-alignment', { method: 'POST', body: form })
    const data = await res.json().catch(() => ({}))
    if (res.ok) {
      const style = data.text_style as { color: string; weight: 'normal' | 'bold'; align: 'left' | 'center' | 'right'; line_count: number } | null
      onChange({
        x: data.box.x, y: data.box.y, width: data.box.width, height: data.box.height,
        ...(style ? {
          font_color: style.color,
          font_weight: style.weight,
          align: style.align,
          font_size: Math.max(10, Math.round(data.box.height / (style.line_count * 1.2))),
        } : {}),
      })
      setStyleDetected(!!style)
    } else {
      setAnalyzeError(data.error || 'Could not analyze that reference image.')
    }
    setAnalyzing(false)
  }

  return (
    <>
      <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <label style={{ padding: '7px 14px', borderRadius: '8px', border: '1.5px solid var(--border)', color: 'var(--ink2)', fontSize: '12px', fontWeight: 700, cursor: 'pointer', width: 'fit-content' }}>
          {analyzing ? 'Analyzing…' : 'Upload Reference Layer (auto-position)'}
          <input type="file" accept="image/png" style={{ display: 'none' }} disabled={analyzing}
            onChange={e => { const f = e.target.files?.[0]; if (f) analyzeReferenceLayer(f); e.target.value = '' }} />
        </label>
        <ProcessingOverlay active={analyzing} label="Analyzing reference layer…" sublabel="Detecting position and guessing text style." estimatedMs={4000} />
        <div style={{ fontSize: '10.5px', color: 'var(--ink3)', lineHeight: 1.4 }}>
          Upload a transparent PNG showing where THIS ONE field&apos;s text should sit — e.g. a mockup with just the name in place, not the whole name/title/company block at once (upload one reference per text layer, same as you would for a photo or logo slot). The box, color, weight, and alignment below are all derived automatically from it — font family and exact size still need a manual check afterward.
        </div>
        {analyzeError && <div style={{ fontSize: '11px', color: 'var(--red)' }}>{analyzeError}</div>}
        {styleDetected && (
          <div style={{ fontSize: '11px', color: 'var(--teal-mid)', fontWeight: 700 }}>
            Style guessed ✓ (color/weight/align below — double-check them, this is Gemini&apos;s best guess from the image)
          </div>
        )}
      </div>
      <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'block' }}>
        Field
        <Select value={layer.field} onChange={e => onChange({ field: e.target.value as TextLayer['field'] })} style={{ width: '100%', marginTop: '3px' }}>
          {fieldOptions.map(f => <option key={f} value={f}>{f}</option>)}
        </Select>
      </label>
      {(variantCategory === 'thumbnail_layout' || variantCategory === 'title_card_layout') && (
        <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '8px', alignItems: 'end' }}>
          <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'flex', gap: '6px', alignItems: 'center' }}>
            <input type="checkbox" checked={!!layer.pill} onChange={e => onChange({ pill: e.target.checked ? DEFAULT_PILL : undefined })} />Pill (filled box sized to the text)
          </label>
          {layer.pill && (<>
            <label style={{ fontSize: '11px', color: 'var(--ink3)' }}>Pill colour<Input value={layer.pill.fill} onChange={e => onChange({ pill: { ...layer.pill!, fill: e.target.value } })} style={{ width: '100%', marginTop: '3px' }} /></label>
            <label style={{ fontSize: '11px', color: 'var(--ink3)' }}>Padding across<Input type="number" value={layer.pill.padding_x} onChange={e => onChange({ pill: { ...layer.pill!, padding_x: Number(e.target.value) || 0 } })} style={{ width: '100%', marginTop: '3px' }} /></label>
            <label style={{ fontSize: '11px', color: 'var(--ink3)' }}>Padding up/down<Input type="number" value={layer.pill.padding_y} onChange={e => onChange({ pill: { ...layer.pill!, padding_y: Number(e.target.value) || 0 } })} style={{ width: '100%', marginTop: '3px' }} /></label>
            <label style={{ fontSize: '11px', color: 'var(--ink3)' }}>Corner radius<Input type="number" value={layer.pill.radius} onChange={e => onChange({ pill: { ...layer.pill!, radius: Number(e.target.value) || 0 } })} style={{ width: '100%', marginTop: '3px' }} /></label>
          </>)}
          {layer.field === 'session_title' && <label style={{ fontSize: '11px', color: 'var(--ink3)' }}>Minimum size (px): below this the thumbnail says &ldquo;title too long&rdquo;<Input type="number" value={layer.min_font_size ?? ''} onChange={e => onChange({ min_font_size: e.target.value ? Number(e.target.value) : undefined })} style={{ width: '100%', marginTop: '3px' }} /></label>}
        </div>
      )}
      {(layer.field === 'custom' || layer.field === 'tier') && (
        <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'block' }}>
          {layer.field === 'tier' ? 'Fallback text' : 'Static text'}
          <Input value={layer.value ?? ''} onChange={e => onChange({ value: e.target.value })} style={{ width: '100%', marginTop: '3px' }} />
        </label>
      )}
      {/* "Snap below" (2026-08-02) — fixes a real gap Madhu hit: a job-title
          box reserved 2 lines for a long title, but a short 1-line title
          left visible empty space before "company" below it, since company
          sat at a fixed Y unaware of how many lines title actually used.
          Picking a layer here makes THIS layer's rendered Y follow that
          layer's actual bottom edge at generation time instead of its own
          fixed Y — see composite.ts's TextLayer.snap_below_layer_id. Chains
          — if title itself snaps below name, and company snaps below
          title, a short name pulls title up which pulls company up too. */}
      <label style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--ink3)', display: 'block' }}>
        Snap below (closes the gap if that layer wraps to fewer lines)
        <Select
          value={layer.snap_below_layer_id ?? ''}
          onChange={e => {
            const id = e.target.value || undefined
            // Default the gap to 20px the moment a target is first picked
            // (2026-08-02, per Madhu) so there's always a sane starting
            // value rather than an empty/zero gap — still fully editable
            // in the field below. headline_* layers default much tighter
            // (2026-09-22): they're meant to read as ONE continuous
            // paragraph with a color change, not visually distinct fields
            // like Name/Title/Company — confirmed against the 3 real
            // reference samples, which have essentially zero extra space
            // between the lead/emphasis/trail lines.
            const defaultGap = layer.field.startsWith('headline_') ? 2 : 20
            onChange({ snap_below_layer_id: id, ...(id ? { snap_above_layer_id: undefined } : {}), ...(id && layer.snap_gap === undefined ? { snap_gap: defaultGap } : {}) })
          }}
          style={{ width: '100%', marginTop: '3px' }}
        >
          <option value="">None — stays at its own fixed Y</option>
          {snapCandidates.map(l => <option key={l.id} value={l.id}>{layerSummary(l)}</option>)}
        </Select>
      </label>
      {/* "Stack above" — bottom-up stacking for stage-screen cards (see composite.ts TextLayer.snap_above_layer_id): this layer's bottom edge sits the gap above
          the TOP of the layer picked, so the lowest line stays put and longer text grows upward. */}
      <label style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--ink3)', display: 'block' }}>
        Stack above (bottom-up — sits above that layer; the lowest layer stays put and longer text grows upward)
        <Select
          value={layer.snap_above_layer_id ?? ''}
          onChange={e => {
            const id = e.target.value || undefined
            onChange({ snap_above_layer_id: id, ...(id ? { snap_below_layer_id: undefined } : {}), ...(id && layer.snap_gap === undefined ? { snap_gap: 20 } : {}) })
          }}
          style={{ width: '100%', marginTop: '3px' }}
        >
          <option value="">None</option>
          {snapCandidates.map(l => <option key={l.id} value={l.id}>{layerSummary(l)}</option>)}
        </Select>
      </label>
      {(layer.snap_below_layer_id || layer.snap_above_layer_id) && (
        <NumField label="Gap (px)" value={layer.snap_gap ?? 20} onChange={snap_gap => onChange({ snap_gap: Math.max(0, snap_gap) })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
      )}
      <label style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--ink3)', display: 'block' }}>
        Font Family
        <Select
          value={layer.font_family?.family_name ?? ''}
          onChange={e => {
            const font = brandFonts.find(f => f.family_name === e.target.value)
            const font_family = font ? { family_name: font.family_name, regular_url: font.regular_url, bold_url: font.bold_url, weights: font.weights ?? null } : undefined
            // Snap the current weight to the nearest one the NEW font
            // actually has — switching fonts can silently leave a weight
            // selected that font has no file for at all otherwise.
            const available = availableWeightsFor(font)
            const currentWeight = resolveWeightForUI(layer.font_weight)
            const nearestAvailable = available.reduce((best, w) => Math.abs(w - currentWeight) < Math.abs(best - currentWeight) ? w : best, available[0])
            onChange({ font_family, font_weight: nearestAvailable })
          }}
          style={{ width: '100%', marginTop: '3px' }}
        >
          <option value="">Default (generic sans-serif)</option>
          {brandFonts.map(f => <option key={f.id} value={f.family_name}>{f.family_name}</option>)}
        </Select>
      </label>
      <NumField label="X" value={layer.x} onChange={x => onChange({ x })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
      <NumField label="Y" value={layer.y} onChange={y => onChange({ y })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
      <NumField label="Width" value={layer.width} onChange={width => onChange({ width })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
      <NumField label="Height" value={layer.height} onChange={height => onChange({ height })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
      <NumField label="Max lines" value={layer.max_lines} onChange={max_lines => onChange({ max_lines: Math.max(1, max_lines) })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
      <NumField label="Font size (ceiling)" value={layer.font_size} onChange={font_size => onChange({ font_size })} pushUndo={pushUndo} discardLastUndo={discardLastUndo} />
      <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'block' }}>
        Font color
        <Input type="color" value={layer.font_color} onChange={e => onChange({ font_color: e.target.value })} style={{ width: '100%', marginTop: '3px', height: '34px', padding: '2px' }} />
      </label>
      <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'block' }}>
        Weight
        <Select
          value={String(resolveWeightForUI(layer.font_weight))}
          onChange={e => onChange({ font_weight: Number(e.target.value) })}
          style={{ width: '100%', marginTop: '3px' }}
        >
          {WEIGHT_OPTIONS.map(opt => {
            const available = availableWeightsFor(brandFonts.find(f => f.family_name === layer.font_family?.family_name)).includes(opt.value)
            return (
              <option key={opt.value} value={opt.value} disabled={!available}>
                {opt.label}{available ? '' : ' — not available for this font'}
              </option>
            )
          })}
        </Select>
      </label>
      <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'block' }}>
        Align
        <Select value={layer.align ?? 'left'} onChange={e => onChange({ align: e.target.value as TextLayer['align'] })} style={{ width: '100%', marginTop: '3px' }}>
          <option value="left">Left</option>
          <option value="center">Center</option>
          <option value="right">Right</option>
        </Select>
      </label>
      <label style={{ fontSize: '11px', color: 'var(--ink3)', display: 'block' }} title="Where the text sits inside this layer's box. Applies when the layer is not stacked above or below another text layer.">
        Vertical align
        <Select value={layer.valign ?? 'top'} onChange={e => onChange({ valign: e.target.value === 'top' ? undefined : (e.target.value as TextLayer['valign']) })} style={{ width: '100%', marginTop: '3px' }}>
          <option value="top">Top</option>
          <option value="middle">Middle</option>
          <option value="bottom">Bottom</option>
        </Select>
      </label>
      {/* Uppercase toggle (2026-08-04, per Madhu: "we sometimes go with full
          upper case version for speaker names... if unselected, it goes
          back to whatever format it is typed in coming from the speaker
          database") — purely a display transform (resolveTextValue() in
          composite.ts), never rewrites the underlying speaker/partner data. */}
      <label style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--ink3)', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
        <input type="checkbox" checked={layer.uppercase ?? false} onChange={e => onChange({ uppercase: e.target.checked })} />
        Uppercase (renders as ALL CAPS regardless of how it's typed in the source data)
      </label>
      {/* Never-shrink toggle (2026-09-22) — a longer value wraps to MORE
          LINES at the pinned font_size instead of getting visually smaller.
          Generic (any text layer can use it), not headline-specific —
          headline layers are the first to turn it on, paired with a
          generous Max lines. */}
      <label style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--ink3)', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
        <input type="checkbox" checked={layer.allow_shrink === false} onChange={e => onChange({ allow_shrink: !e.target.checked })} />
        Never shrink (fixed font size — wraps to more lines instead; only shrinks as a last resort, never cuts words off)
      </label>
    </>
  )
}
