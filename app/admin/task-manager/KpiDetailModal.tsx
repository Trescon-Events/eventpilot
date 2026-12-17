'use client'
import { useEffect, useMemo, useState } from 'react'
import { FollowupButton } from './TaskTable'
import { Avatar, CUSTOM_SCROLLBAR_STYLE, PillSelect } from './ui'
import { PRIORITIES, PRIORITY_COLOR, STATUSES, STATUS_COLOR, Task, TaskPriority, TaskStatus } from './types'

export type KpiCardKey =
  | 'active'
  | 'in_progress'
  | 'not_started'
  | 'due_today'
  | 'high_priority_open'
  | 'overdue'

interface KpiMeta {
  key: KpiCardKey
  label: string
  shortLabel: string
  accent: string
  accentBg: string
  description: string
}

const KPI_META: Record<KpiCardKey, KpiMeta> = {
  active: {
    key: 'active',
    label: 'Active Tasks',
    shortLabel: 'Active',
    accent: 'var(--indigo)',
    accentBg: 'var(--indigo-light)',
    description: 'All open tasks currently in play across the team.',
  },
  in_progress: {
    key: 'in_progress',
    label: 'In Progress',
    shortLabel: 'In Progress',
    accent: 'var(--purple)',
    accentBg: 'var(--purple-light)',
    description: 'Tasks actively being worked on right now.',
  },
  not_started: {
    key: 'not_started',
    label: 'Not Started',
    shortLabel: 'Not Started',
    accent: 'var(--teal-mid)',
    accentBg: 'var(--teal-light)',
    description: 'Queued tasks waiting to be picked up.',
  },
  due_today: {
    key: 'due_today',
    label: 'Due Today',
    shortLabel: 'Due Today',
    accent: 'var(--amber)',
    accentBg: 'var(--amber-light)',
    description: 'Open tasks scheduled to be delivered today (plus tomorrow’s queue).',
  },
  high_priority_open: {
    key: 'high_priority_open',
    label: 'High Priority Open',
    shortLabel: 'High Priority',
    accent: 'var(--red)',
    accentBg: 'var(--red-light)',
    description: 'Urgent high-priority tasks that have not been completed yet.',
  },
  overdue: {
    key: 'overdue',
    label: 'Overdue Tasks',
    shortLabel: 'Overdue',
    accent: 'var(--red)',
    accentBg: 'var(--red-light)',
    description: 'Open tasks past their deadline that require immediate attention.',
  },
}

const KPI_ORDER: KpiCardKey[] = [
  'active',
  'in_progress',
  'not_started',
  'due_today',
  'high_priority_open',
  'overdue',
]

function startOfDay(input: Date | string): Date {
  return new Date(new Date(input).toDateString())
}

function daysBetween(a: Date, b: Date): number {
  return Math.round((a.getTime() - b.getTime()) / (1000 * 60 * 60 * 24))
}

function getDeadlineInfo(deadline: string | null, status: TaskStatus, today: Date) {
  if (!deadline) return { label: 'No deadline', color: 'var(--ink4)', bg: 'transparent', border: 'transparent', diffDays: Number.POSITIVE_INFINITY }
  const target = startOfDay(deadline)
  const diffDays = daysBetween(target, today)
  const formatted = target.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

  if (status === 'Completed') {
    return { label: formatted, color: 'var(--ink4)', bg: 'transparent', border: 'transparent', diffDays }
  }
  if (diffDays < 0) {
    const late = Math.abs(diffDays)
    return {
      label: `⚠️ ${late}d overdue`,
      color: 'var(--red)',
      bg: 'var(--red-light)',
      border: 'var(--red-border)',
      diffDays,
    }
  }
  if (diffDays === 0) {
    return {
      label: '🟡 Due Today',
      color: 'var(--amber)',
      bg: 'var(--amber-light)',
      border: 'var(--amber-border)',
      diffDays,
    }
  }
  if (diffDays === 1) {
    return {
      label: 'Tomorrow',
      color: 'var(--ink2)',
      bg: 'var(--border-light)',
      border: 'transparent',
      diffDays,
    }
  }
  return {
    label: formatted,
    color: 'var(--ink3)',
    bg: 'transparent',
    border: 'transparent',
    diffDays,
  }
}

interface Props {
  kpi: KpiCardKey
  activeTasks: Task[]
  onSelectKpi: (kpi: KpiCardKey) => void
  onClose: () => void
  onOpenTask: (task: Task) => void
  onStatusChange: (taskId: string, newStatus: TaskStatus) => void
  onPriorityChange: (taskId: string, newPriority: TaskPriority) => void
}

export default function KpiDetailModal({
  kpi,
  activeTasks,
  onSelectKpi,
  onClose,
  onOpenTask,
  onStatusChange,
  onPriorityChange,
}: Props) {
  const [search, setSearch] = useState('')
  const [selectedAssigneeId, setSelectedAssigneeId] = useState<string | null>(null)
  const [subScope, setSubScope] = useState<'primary' | 'secondary'>('primary')

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  function handleSwitchKpi(next: KpiCardKey) {
    setSubScope('primary')
    setSelectedAssigneeId(null)
    setSearch('')
    onSelectKpi(next)
  }

  const today = useMemo(() => startOfDay(new Date()), [])
  const tomorrow = useMemo(() => {
    const d = new Date(today)
    d.setDate(d.getDate() + 1)
    return d
  }, [today])

  // Compute exact buckets for all 6 cards so the switcher badges match SummaryBar 1:1
  const buckets = useMemo(() => {
    const open: Task[] = []
    const completed: Task[] = []
    const inProgress: Task[] = []
    const notStarted: Task[] = []
    const dueToday: Task[] = []
    const dueTomorrow: Task[] = []
    const highPriorityOpen: Task[] = []
    const overdue: Task[] = []

    for (const t of activeTasks) {
      if (t.status === 'Completed') {
        completed.push(t)
        continue
      }
      open.push(t)
      if (t.status === 'In-Progress') inProgress.push(t)
      if (t.status === 'Not-Started') notStarted.push(t)
      if (t.priority === 'High') highPriorityOpen.push(t)

      if (t.deadline) {
        const d = startOfDay(t.deadline)
        if (d < today) overdue.push(t)
        else if (d.getTime() === today.getTime()) dueToday.push(t)
        else if (d.getTime() === tomorrow.getTime()) dueTomorrow.push(t)
      }
    }

    return {
      active: open,
      completed,
      in_progress: inProgress,
      not_started: notStarted,
      due_today: dueToday,
      due_tomorrow: dueTomorrow,
      high_priority_open: highPriorityOpen,
      overdue,
    }
  }, [activeTasks, today, tomorrow])

  const baseTasks = useMemo(() => {
    if (kpi === 'active' && subScope === 'secondary') return buckets.completed
    if (kpi === 'due_today' && subScope === 'secondary') return buckets.due_tomorrow
    return buckets[kpi]
  }, [buckets, kpi, subScope])

  // Breakdown summary stats for the active bucket
  const breakdown = useMemo(() => {
    let high = 0
    let medium = 0
    let low = 0
    let overdueCount = 0
    let dueTodayCount = 0
    let inProgCount = 0
    let notStartedCount = 0
    const assignees = new Map<string, { id: string; name: string; count: number }>()

    for (const t of baseTasks) {
      if (t.priority === 'High') high++
      else if (t.priority === 'Medium') medium++
      else low++

      if (t.status === 'In-Progress') inProgCount++
      if (t.status === 'Not-Started') notStartedCount++

      if (t.status !== 'Completed' && t.deadline) {
        const d = startOfDay(t.deadline)
        if (d < today) overdueCount++
        else if (d.getTime() === today.getTime()) dueTodayCount++
      }

      const staffId = t.assigned_to
      const staffName = t.assigned_to_staff?.name ?? 'Unassigned'
      const prev = assignees.get(staffId)
      if (prev) prev.count++
      else assignees.set(staffId, { id: staffId, name: staffName, count: 1 })
    }

    const assigneeList = Array.from(assignees.values()).sort((a, b) => b.count - a.count)
    return { high, medium, low, overdueCount, dueTodayCount, inProgCount, notStartedCount, assigneeList }
  }, [baseTasks, today])

  const visibleTasks = useMemo(() => {
    const q = search.trim().toLowerCase()
    const priorityRank: Record<TaskPriority, number> = { High: 0, Medium: 1, Low: 2 }

    return baseTasks
      .filter(t => {
        if (selectedAssigneeId && t.assigned_to !== selectedAssigneeId) return false
        if (q) {
          const hit =
            t.description.toLowerCase().includes(q) ||
            (t.event?.name.toLowerCase().includes(q) ?? false) ||
            (t.assigned_to_staff?.name.toLowerCase().includes(q) ?? false) ||
            (t.assigned_contact?.name.toLowerCase().includes(q) ?? false) ||
            (t.assigned_by_staff?.name.toLowerCase().includes(q) ?? false) ||
            (t.remarks?.toLowerCase().includes(q) ?? false)
          if (!hit) return false
        }
        return true
      })
      .sort((a, b) => {
        // For overdue, most overdue (earliest deadline) comes first
        if (kpi === 'overdue') {
          const da = a.deadline ? startOfDay(a.deadline).getTime() : Number.POSITIVE_INFINITY
          const db = b.deadline ? startOfDay(b.deadline).getTime() : Number.POSITIVE_INFINITY
          if (da !== db) return da - db
        }
        // Then High -> Medium -> Low priority
        const pa = priorityRank[a.priority] ?? 1
        const pb = priorityRank[b.priority] ?? 1
        if (pa !== pb) return pa - pb

        // Then earliest deadline first
        const da = a.deadline ? startOfDay(a.deadline).getTime() : Number.POSITIVE_INFINITY
        const db = b.deadline ? startOfDay(b.deadline).getTime() : Number.POSITIVE_INFINITY
        if (da !== db) return da - db

        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      })
  }, [baseTasks, selectedAssigneeId, search, kpi])

  const meta = KPI_META[kpi]

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'var(--overlay-scrim)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 90,
        padding: '20px',
      }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={meta.label}
        style={{
          background: 'var(--card)',
          borderRadius: '16px',
          width: '1040px',
          maxWidth: '96vw',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: 'var(--shadow-lg, var(--shadow-md))',
          border: '1px solid var(--border)',
          overflow: 'hidden',
        }}
        onClick={e => e.stopPropagation()}
      >
        {/* ── Modal Header ─────────────────────────────────────── */}
        <div
          style={{
            padding: '18px 24px 14px',
            borderBottom: '1px solid var(--border-light)',
            borderLeft: `4px solid ${meta.accent}`,
            background: 'var(--surface)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <h2 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ink)', margin: 0 }}>
                  {kpi === 'overdue' && buckets.overdue.length > 0 ? '⚠️ ' : ''}
                  {meta.label}
                </h2>
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: 800,
                    color: meta.accent,
                    background: meta.accentBg,
                    padding: '2px 10px',
                    borderRadius: '999px',
                  }}
                >
                  {baseTasks.length} {baseTasks.length === 1 ? 'task' : 'tasks'}
                </span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: 'var(--ink3)' }}>
                {meta.description}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--ink4)',
                fontSize: '18px',
                cursor: 'pointer',
                padding: '4px 6px',
                borderRadius: '6px',
                lineHeight: 1,
              }}
            >
              ✕
            </button>
          </div>

          {/* Quick switcher across all 6 KPI views */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '12px' }}>
            {KPI_ORDER.map(key => {
              const item = KPI_META[key]
              const count = buckets[key].length
              const isCurrent = key === kpi
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleSwitchKpi(key)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '4px 10px',
                    borderRadius: '8px',
                    fontSize: '11.5px',
                    fontWeight: isCurrent ? 700 : 600,
                    cursor: 'pointer',
                    border: `1px solid ${isCurrent ? item.accent : 'var(--border)'}`,
                    background: isCurrent ? item.accentBg : 'var(--card)',
                    color: isCurrent ? item.accent : 'var(--ink3)',
                    transition: 'all 0.12s ease',
                  }}
                >
                  <span>{item.shortLabel}</span>
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 800,
                      opacity: isCurrent ? 1 : 0.8,
                    }}
                  >
                    {count}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* ── Dedicated Sub-Tabs + Breakdown Strip + Search ───── */}
        <div
          style={{
            padding: '12px 24px',
            borderBottom: '1px solid var(--border-light)',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            background: 'var(--card)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
            {/* Contextual sub-scope toggle for Active Tasks (Open vs Done) and Due Today (Today vs Tomorrow) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {kpi === 'active' && (
                <div style={{ display: 'inline-flex', background: 'var(--surface)', padding: '2px', borderRadius: '8px', border: '1px solid var(--border)' }}>
                  <button
                    type="button"
                    onClick={() => { setSubScope('primary'); setSelectedAssigneeId(null) }}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '6px',
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      background: subScope === 'primary' ? 'var(--indigo)' : 'transparent',
                      color: subScope === 'primary' ? 'var(--surface)' : 'var(--ink3)',
                    }}
                  >
                    Open ({buckets.active.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => { setSubScope('secondary'); setSelectedAssigneeId(null) }}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '6px',
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      background: subScope === 'secondary' ? 'var(--teal-mid)' : 'transparent',
                      color: subScope === 'secondary' ? 'var(--surface)' : 'var(--ink3)',
                    }}
                  >
                    Completed ({buckets.completed.length})
                  </button>
                </div>
              )}

              {kpi === 'due_today' && (
                <div style={{ display: 'inline-flex', background: 'var(--surface)', padding: '2px', borderRadius: '8px', border: '1px solid var(--border)' }}>
                  <button
                    type="button"
                    onClick={() => { setSubScope('primary'); setSelectedAssigneeId(null) }}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '6px',
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      background: subScope === 'primary' ? 'var(--amber)' : 'transparent',
                      color: subScope === 'primary' ? 'var(--surface)' : 'var(--ink3)',
                    }}
                  >
                    Due Today ({buckets.due_today.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => { setSubScope('secondary'); setSelectedAssigneeId(null) }}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '6px',
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      background: subScope === 'secondary' ? 'var(--teal-mid)' : 'transparent',
                      color: subScope === 'secondary' ? 'var(--surface)' : 'var(--ink3)',
                    }}
                  >
                    Due Tomorrow ({buckets.due_tomorrow.length})
                  </button>
                </div>
              )}

              {/* Breakdown metrics */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', fontSize: '11.5px' }}>
                {kpi !== 'in_progress' && kpi !== 'not_started' && subScope === 'primary' && (
                  <>
                    <span style={{ padding: '3px 8px', borderRadius: '6px', background: 'var(--purple-light)', color: 'var(--purple)', fontWeight: 700 }}>
                      {breakdown.inProgCount} In Progress
                    </span>
                    <span style={{ padding: '3px 8px', borderRadius: '6px', background: 'var(--teal-light)', color: 'var(--teal-mid)', fontWeight: 700 }}>
                      {breakdown.notStartedCount} Not Started
                    </span>
                  </>
                )}
                {kpi !== 'high_priority_open' && breakdown.high > 0 && (
                  <span style={{ padding: '3px 8px', borderRadius: '6px', background: 'var(--red-light)', color: 'var(--red)', fontWeight: 700 }}>
                    {breakdown.high} High Priority
                  </span>
                )}
                {kpi !== 'overdue' && breakdown.overdueCount > 0 && (
                  <span style={{ padding: '3px 8px', borderRadius: '6px', background: 'var(--red-light)', color: 'var(--red)', fontWeight: 700 }}>
                    ⚠️ {breakdown.overdueCount} Overdue
                  </span>
                )}
                {kpi !== 'due_today' && breakdown.dueTodayCount > 0 && (
                  <span style={{ padding: '3px 8px', borderRadius: '6px', background: 'var(--amber-light)', color: 'var(--amber)', fontWeight: 700 }}>
                    🟡 {breakdown.dueTodayCount} Due Today
                  </span>
                )}
                <span style={{ padding: '3px 8px', borderRadius: '6px', background: 'var(--surface)', border: '1px solid var(--border-light)', color: 'var(--ink3)', fontWeight: 600 }}>
                  {breakdown.assigneeList.length} {breakdown.assigneeList.length === 1 ? 'assignee' : 'assignees'}
                </span>
              </div>
            </div>

            {/* Search inside modal */}
            <div style={{ position: 'relative', minWidth: '200px', flex: '0 1 240px' }}>
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Filter this list…"
                style={{
                  width: '100%',
                  height: '32px',
                  padding: '0 26px 0 10px',
                  fontSize: '12px',
                  borderRadius: '8px',
                  border: '1px solid var(--border)',
                  background: 'var(--surface)',
                  color: 'var(--ink)',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  style={{ position: 'absolute', right: '7px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: 'var(--ink4)', cursor: 'pointer', fontSize: '11px' }}
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* Assignee breakdown filter chips */}
          {breakdown.assigneeList.length > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setSelectedAssigneeId(null)}
                style={{
                  padding: '3px 9px',
                  borderRadius: '999px',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: `1px solid ${selectedAssigneeId === null ? 'var(--teal-mid)' : 'var(--border)'}`,
                  background: selectedAssigneeId === null ? 'var(--teal-light)' : 'var(--surface)',
                  color: selectedAssigneeId === null ? 'var(--teal-mid)' : 'var(--ink3)',
                }}
              >
                All ({baseTasks.length})
              </button>
              {breakdown.assigneeList.map(a => {
                const active = selectedAssigneeId === a.id
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setSelectedAssigneeId(active ? null : a.id)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '2px 8px 2px 4px',
                      borderRadius: '999px',
                      fontSize: '11px',
                      fontWeight: active ? 700 : 600,
                      cursor: 'pointer',
                      border: `1px solid ${active ? 'var(--teal-mid)' : 'var(--border)'}`,
                      background: active ? 'var(--teal-light)' : 'var(--surface)',
                      color: active ? 'var(--teal-mid)' : 'var(--ink2)',
                    }}
                  >
                    <Avatar name={a.name} size={16} />
                    <span>{a.name}</span>
                    <span style={{ opacity: 0.75 }}>({a.count})</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* ── Dedicated Task List ──────────────────────────────── */}
        <div
          className="tm-scroll"
          style={{
            flex: 1,
            overflowY: 'auto',
            overflowX: 'auto',
            ...CUSTOM_SCROLLBAR_STYLE,
          }}
        >
          {visibleTasks.length === 0 ? (
            <div style={{ padding: '48px 24px', textAlign: 'center', color: 'var(--ink4)', fontSize: '13px' }}>
              {baseTasks.length === 0
                ? 'No tasks in this category right now.'
                : 'No tasks match your filter inside this view.'}
            </div>
          ) : (
            <table style={{ width: '100%', minWidth: '760px', borderCollapse: 'collapse', fontSize: '12.5px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)', textAlign: 'left', position: 'sticky', top: 0, background: 'var(--surface)', zIndex: 2 }}>
                  {['Event', 'Task', 'Assigned To', 'Assigned By', 'Deadline', 'Priority', 'Status'].map(h => (
                    <th
                      key={h}
                      style={{
                        padding: '10px 12px',
                        fontSize: '10.5px',
                        fontWeight: 700,
                        color: 'var(--ink4)',
                        textTransform: 'uppercase',
                        letterSpacing: '0.4px',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleTasks.map(t => {
                  const dl = getDeadlineInfo(t.deadline, t.status, today)
                  return (
                    <tr
                      key={t.id}
                      onClick={() => onOpenTask(t)}
                      style={{
                        borderBottom: '1px solid var(--border-light)',
                        cursor: 'pointer',
                        transition: 'background 0.1s',
                      }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--border-light)')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap', maxWidth: '150px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {t.event?.name ? (
                          <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--ink3)', background: 'var(--surface)', border: '1px solid var(--border)', padding: '2px 7px', borderRadius: '6px' }}>
                            {t.event.name}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--ink4)' }}>—</span>
                        )}
                      </td>
                      <td style={{ padding: '10px 12px', maxWidth: '300px' }}>
                        <div style={{ fontWeight: 600, color: 'var(--ink)', lineHeight: 1.35 }}>
                          {t.description}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '3px' }}>
                          {t.task_type && (
                            <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--indigo)', background: 'var(--indigo-light)', padding: '1px 6px', borderRadius: '999px' }}>
                              {t.task_type.label}
                            </span>
                          )}
                          {t.remarks && (
                            <span
                              title={t.remarks}
                              style={{
                                fontSize: '11px',
                                color: 'var(--ink3)',
                                maxWidth: '220px',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              📝 {t.remarks}
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                        {t.assigned_to_staff ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <Avatar name={t.assigned_to_staff.name} size={20} />
                            <span style={{ color: 'var(--ink)', fontWeight: 600, fontSize: '12px' }}>
                              {t.assigned_to_staff.name}
                            </span>
                            {t.assigned_contact && (
                              <span style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--purple)', background: 'var(--purple-light)', padding: '1px 6px', borderRadius: '999px' }}>
                                {t.assigned_contact.name}
                              </span>
                            )}
                            <FollowupButton task={t} target="assignee" />
                          </div>
                        ) : (
                          <span style={{ color: 'var(--ink4)' }}>—</span>
                        )}
                      </td>
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                        {t.assigned_by_staff ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <Avatar name={t.assigned_by_staff.name} size={18} />
                            <span style={{ color: 'var(--ink3)', fontSize: '12px' }}>
                              {t.assigned_by_staff.name}
                            </span>
                            <FollowupButton task={t} target="assigner" />
                          </div>
                        ) : (
                          <span style={{ color: 'var(--ink4)' }}>—</span>
                        )}
                      </td>
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            padding: dl.bg === 'transparent' ? '0' : '2px 7px',
                            borderRadius: '6px',
                            fontSize: '11px',
                            fontWeight: dl.bg === 'transparent' ? 500 : 700,
                            color: dl.color,
                            background: dl.bg,
                            border: dl.border === 'transparent' ? 'none' : `1px solid ${dl.border}`,
                          }}
                        >
                          {dl.label}
                        </span>
                      </td>
                      <td style={{ padding: '10px 12px' }} onClick={e => e.stopPropagation()}>
                        <PillSelect
                          pillColor={PRIORITY_COLOR[t.priority]}
                          value={t.priority}
                          onChange={e => onPriorityChange(t.id, e.target.value as TaskPriority)}
                        >
                          {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
                        </PillSelect>
                      </td>
                      <td style={{ padding: '10px 12px' }} onClick={e => e.stopPropagation()}>
                        <PillSelect
                          pillColor={STATUS_COLOR[t.status]}
                          value={t.status}
                          onChange={e => onStatusChange(t.id, e.target.value as TaskStatus)}
                        >
                          {STATUSES.map(s => <option key={s} value={s}>{s.replace('-', ' ')}</option>)}
                        </PillSelect>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* ── Footer hint ──────────────────────────────────────── */}
        <div
          style={{
            padding: '10px 24px',
            borderTop: '1px solid var(--border-light)',
            background: 'var(--surface)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '11.5px',
            color: 'var(--ink4)',
          }}
        >
          <span>Click any task row to edit full details, or update Priority / Status inline.</span>
          <span>
            Showing <strong style={{ color: 'var(--ink2)' }}>{visibleTasks.length}</strong> of {baseTasks.length}
          </span>
        </div>
      </div>
    </div>
  )
}
