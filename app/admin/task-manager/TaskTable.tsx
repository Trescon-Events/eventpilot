'use client'
import { useMemo, useState } from 'react'
import { Avatar, CUSTOM_SCROLLBAR_STYLE, PillSelect } from './ui'
import { PRIORITIES, PRIORITY_COLOR, STATUSES, STATUS_COLOR, Task, TaskPriority, TaskStatus } from './types'

type SortKey = 'event' | 'task' | 'created' | 'assigned_by' | 'assigned_to' | 'deadline' | 'priority' | 'status'
type SortDir = 'asc' | 'desc'
type SortState = { key: SortKey; dir: SortDir } | null

const PRIORITY_RANK: Record<TaskPriority, number> = { High: 0, Medium: 1, Low: 2 }
const STATUS_RANK: Record<TaskStatus, number> = { 'In-Progress': 0, 'Not-Started': 1, Completed: 2 }

function defaultSortDir(key: SortKey): SortDir {
  return key === 'created' ? 'desc' : 'asc'
}

function compareStringsEmptyLast(a: string, b: string, dir: SortDir): number {
  const aEmpty = !a
  const bEmpty = !b
  if (aEmpty && bEmpty) return 0
  if (aEmpty) return 1
  if (bEmpty) return -1
  const cmp = a.localeCompare(b, undefined, { sensitivity: 'base' })
  return dir === 'asc' ? cmp : -cmp
}

function sortTasks(list: Task[], sort: SortState): Task[] {
  if (!sort) return list
  const { key, dir } = sort
  const mult = dir === 'asc' ? 1 : -1

  return [...list].sort((a, b) => {
    switch (key) {
      case 'event':
        return compareStringsEmptyLast(a.event?.name ?? '', b.event?.name ?? '', dir)
      case 'task':
        return compareStringsEmptyLast(a.description, b.description, dir)
      case 'created':
        return (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * mult
      case 'assigned_by':
        return compareStringsEmptyLast(a.assigned_by_staff?.name ?? '', b.assigned_by_staff?.name ?? '', dir)
      case 'assigned_to':
        return compareStringsEmptyLast(a.assigned_to_staff?.name ?? '', b.assigned_to_staff?.name ?? '', dir)
      case 'deadline': {
        if (!a.deadline && !b.deadline) return 0
        if (!a.deadline) return 1
        if (!b.deadline) return -1
        return (new Date(a.deadline).getTime() - new Date(b.deadline).getTime()) * mult
      }
      case 'priority':
        return ((PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1)) * mult
      case 'status':
        return ((STATUS_RANK[a.status] ?? 1) - (STATUS_RANK[b.status] ?? 1)) * mult
    }
  })
}

function SortableTh({
  label,
  sortKey,
  sort,
  onToggle,
}: {
  label: string
  sortKey: SortKey
  sort: SortState
  onToggle: (key: SortKey) => void
}) {
  const active = sort?.key === sortKey
  const arrow = active ? (sort.dir === 'asc' ? '↑' : '↓') : '↕'

  return (
    <th
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      style={{
        padding: '10px 12px',
        fontSize: '11px',
        fontWeight: 700,
        color: active ? 'var(--teal-mid)' : 'var(--ink4)',
        textTransform: 'uppercase',
        letterSpacing: '0.4px',
        whiteSpace: 'nowrap',
      }}
    >
      <button
        type="button"
        onClick={() => onToggle(sortKey)}
        title={`Sort by ${label}`}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          background: 'none',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
          color: 'inherit',
          fontSize: 'inherit',
          fontWeight: 'inherit',
          textTransform: 'inherit',
          letterSpacing: 'inherit',
        }}
      >
        <span>{label}</span>
        <span aria-hidden="true" style={{ fontSize: '10px', opacity: active ? 1 : 0.4 }}>
          {arrow}
        </span>
      </button>
    </th>
  )
}

function DeadlineBadge({ deadline, status }: { deadline: string | null; status: TaskStatus }) {
  if (!deadline) return <span style={{ color: 'var(--ink4)' }}>—</span>

  const target = new Date(deadline)
  const today = new Date(new Date().toDateString())
  const diffDays = Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))

  if (status === 'Completed') {
    return (
      <span style={{ color: 'var(--ink4)', fontSize: '12px' }}>
        {target.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
      </span>
    )
  }

  if (diffDays < 0) {
    const daysLate = Math.abs(diffDays)
    return (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          padding: '2px 8px',
          borderRadius: '6px',
          fontSize: '11px',
          fontWeight: 700,
          background: 'var(--red-light)',
          color: 'var(--red)',
          border: '1px solid var(--red-border)',
        }}
        title={`Overdue by ${daysLate} day${daysLate === 1 ? '' : 's'} (${deadline})`}
      >
        <span>⚠️</span> {daysLate === 0 ? 'Overdue' : `${daysLate}d overdue`}
      </span>
    )
  }

  if (diffDays === 0) {
    return (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          padding: '2px 8px',
          borderRadius: '6px',
          fontSize: '11px',
          fontWeight: 700,
          background: 'var(--amber-light)',
          color: 'var(--amber)',
          border: '1px solid var(--amber-border)',
        }}
        title={`Due Today (${deadline})`}
      >
        <span>🟡</span> Today
      </span>
    )
  }

  if (diffDays === 1) {
    return (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          padding: '2px 8px',
          borderRadius: '6px',
          fontSize: '11px',
          fontWeight: 600,
          background: 'var(--border-light)',
          color: 'var(--ink2)',
        }}
        title={`Due Tomorrow (${deadline})`}
      >
        Tomorrow
      </span>
    )
  }

  if (diffDays <= 3) {
    return (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          padding: '2px 8px',
          borderRadius: '6px',
          fontSize: '11px',
          fontWeight: 600,
          background: 'var(--border-light)',
          color: 'var(--ink3)',
        }}
        title={`Due in ${diffDays} days (${deadline})`}
      >
        In {diffDays}d
      </span>
    )
  }

  return (
    <span style={{ color: 'var(--ink3)', fontSize: '12px' }}>
      {target.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
    </span>
  )
}

export function FollowupButton({ task, target = 'assigner' }: { task: Task; target?: 'assigner' | 'assignee' }) {
  const [open, setOpen] = useState(false)
  const person = target === 'assignee' ? task.assigned_to_staff : task.assigned_by_staff
  if (!person) return null

  const contactName = target === 'assignee' ? task.assigned_contact?.name ?? null : null
  const displayName = contactName ? `${person.name} (${contactName})` : person.name
  const greetingName = contactName ? `${contactName} (${person.name})` : person.name

  const email = person.email
    || `${person.name.toLowerCase().replace(/\s+/g, '')}@tresconglobal.com`

  const eventName = task.event?.name ?? 'General'
  const teamsMsg = target === 'assignee'
    ? `Hi ${greetingName}, following up on the task "${task.description}" for ${eventName}. Current status: ${task.status}.`
    : `Hi, I am following up regarding the task "${task.description}" for ${eventName}. Current status: ${task.status}.`
  const teamsUrl = `https://teams.microsoft.com/l/chat/0/0?users=${encodeURIComponent(email)}&message=${encodeURIComponent(teamsMsg)}`

  const emailSubject = `Follow-up: [${eventName}] ${task.description}`
  const emailBody = `Hi ${greetingName},\n\nI'm following up on the task: "${task.description}" for "${eventName}".\n\nCurrent Status: ${task.status}\nRemarks: ${task.remarks || 'None'}\n\nBest regards`
  const emailUrl = `mailto:${email}?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`

  return (
    <div style={{ position: 'relative', display: 'inline-block' }} onClick={e => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        title={`Follow-up with ${displayName}`}
        style={{
          background: 'none',
          border: 'none',
          cursor: 'pointer',
          padding: '2px',
          borderRadius: '4px',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '18px',
            height: '18px',
            borderRadius: '4px',
            background: 'var(--border-light)',
            color: 'var(--teal-mid)',
          }}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
          </svg>
        </span>
      </button>

      {open && (
        <>
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 50 }}
            onClick={() => setOpen(false)}
          />
          <div
            style={{
              position: 'absolute',
              top: '100%',
              left: 0,
              zIndex: 51,
              marginTop: '4px',
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: '8px',
              boxShadow: '0 8px 24px var(--border)',
              padding: '8px',
              minWidth: '180px',
              fontSize: '12px',
            }}
          >
            <div style={{ padding: '4px 8px', color: 'var(--ink4)', fontSize: '11px', borderBottom: '1px solid var(--border-light)', marginBottom: '4px' }}>
              Follow up with <strong>{displayName}</strong>
            </div>
            <a
              href={teamsUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '6px 8px',
                color: 'var(--ink)',
                textDecoration: 'none',
                borderRadius: '4px',
                transition: 'background 0.1s',
              }}
              onMouseEnter={e => (e.currentTarget.style.background = 'var(--border-light)')}
              onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
            >
              <span>💬</span> Ping on MS Teams
            </a>
            <a
              href={emailUrl}
              onClick={() => setOpen(false)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '6px 8px',
                color: 'var(--ink)',
                textDecoration: 'none',
                borderRadius: '4px',
                transition: 'background 0.1s',
              }}
              onMouseEnter={e => (e.currentTarget.style.background = 'var(--border-light)')}
              onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
            >
              <span>✉️</span> Send Outlook Email
            </a>
          </div>
        </>
      )}
    </div>
  )
}

interface Props {
  tasks: Task[]
  currentStaffId?: string | null
  runningTaskId?: string | null
  groupByEvent?: boolean
  selectedTaskIds?: Set<string>
  onToggleSelect?: (taskId: string) => void
  onToggleSelectAll?: () => void
  onOpenTask: (task: Task) => void
  onStatusChange: (taskId: string, newStatus: TaskStatus) => void
  onPriorityChange: (taskId: string, newPriority: TaskPriority) => void
  onTimerAction?: (taskId: string, action: 'start' | 'pause' | 'stop') => void
  onDelete: (taskId: string) => void
  onArchive?: (taskId: string, action: 'archive' | 'unarchive') => void
}

function TaskRow({
  task: t,
  showEventColumn,
  isSelected,
  onToggleSelect,
  onOpenTask,
  onStatusChange,
  onPriorityChange,
  onDelete,
  onArchive,
}: {
  task: Task
  showEventColumn: boolean
  isSelected?: boolean
  onToggleSelect?: (taskId: string) => void
  onOpenTask: (task: Task) => void
  onStatusChange: (taskId: string, newStatus: TaskStatus) => void
  onPriorityChange: (taskId: string, newPriority: TaskPriority) => void
  onDelete: (taskId: string) => void
  onArchive?: (taskId: string, action: 'archive' | 'unarchive') => void
}) {
  const isCompleted = t.status === 'Completed'

  return (
    <tr
      onClick={() => onOpenTask(t)}
      style={{
        borderBottom: '1px solid var(--border-light)',
        cursor: 'pointer',
        transition: 'background 0.1s',
        opacity: isCompleted && !isSelected ? 0.8 : 1,
        background: isSelected ? 'var(--teal-light)' : (isCompleted ? 'var(--surface)' : 'transparent'),
      }}
      onMouseEnter={e => { if (!isSelected) e.currentTarget.style.background = 'var(--border-light)' }}
      onMouseLeave={e => { if (!isSelected) e.currentTarget.style.background = isCompleted ? 'var(--surface)' : 'transparent' }}
    >
      {onToggleSelect && (
        <td style={{ width: '38px', padding: '11px 12px', textAlign: 'center' }} onClick={e => e.stopPropagation()}>
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => onToggleSelect(t.id)}
            aria-label={`Select task ${t.description}`}
            style={{ cursor: 'pointer', accentColor: 'var(--teal)', width: '15px', height: '15px' }}
          />
        </td>
      )}
      {showEventColumn && (
        <td style={{ padding: '11px 12px', whiteSpace: 'nowrap', maxWidth: '170px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {t.event?.name ? (
            <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--ink3)', background: 'var(--surface)', border: '1px solid var(--border)', padding: '3px 8px', borderRadius: '6px' }}>
              {t.event.name}
            </span>
          ) : (
            <span style={{ color: 'var(--ink4)', fontSize: '12px' }}>—</span>
          )}
        </td>
      )}
      <td style={{ padding: '11px 12px', maxWidth: '340px' }}>
        <div style={{ color: isCompleted ? 'var(--ink2)' : 'var(--ink)', fontWeight: 600, fontSize: '13px', lineHeight: 1.35, display: 'flex', alignItems: 'center', gap: '6px' }}>
          {isCompleted && <span style={{ color: 'var(--teal)', fontSize: '12px' }}>✓</span>}
          <span>{t.description}</span>
        </div>
        {t.task_type && (
          <span style={{ display: 'inline-block', marginTop: '4px', fontSize: '10px', fontWeight: 700, color: 'var(--indigo)', background: 'var(--indigo-light)', padding: '2px 7px', borderRadius: '10px' }}>
            {t.task_type.label}
          </span>
        )}
        {t.remarks && (
          <div
            style={{
              fontSize: '11px',
              color: 'var(--ink3)',
              marginTop: '4px',
              padding: '2px 6px',
              borderRadius: '4px',
              background: 'var(--border-light)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              maxWidth: '100%',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={t.remarks}
          >
            <span style={{ fontSize: '10px', color: 'var(--teal-mid)' }}>📝</span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.remarks}</span>
          </div>
        )}
      </td>
      <td style={{ padding: '11px 12px', color: 'var(--ink4)', whiteSpace: 'nowrap', fontSize: '12px' }} title={new Date(t.created_at).toLocaleString('en-GB')}>
        {new Date(t.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
      </td>
      <td style={{ padding: '11px 12px', whiteSpace: 'nowrap' }}>
        {t.assigned_by_staff && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Avatar name={t.assigned_by_staff.name} size={20} />
            <span style={{ color: 'var(--ink3)', fontSize: '12px' }}>{t.assigned_by_staff.name}</span>
            <FollowupButton task={t} />
          </div>
        )}
      </td>
      <td style={{ padding: '11px 12px', whiteSpace: 'nowrap' }}>
        {t.assigned_to_staff && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Avatar name={t.assigned_to_staff.name} size={20} />
            <span style={{ color: 'var(--ink)', fontWeight: 600, fontSize: '12px' }}>{t.assigned_to_staff.name}</span>
            {t.assigned_contact && (
              <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--purple)', background: 'var(--purple-light)', padding: '2px 7px', borderRadius: '10px' }}>
                {t.assigned_contact.name}
              </span>
            )}
            <FollowupButton task={t} target="assignee" />
          </div>
        )}
      </td>
      <td style={{ padding: '11px 12px', whiteSpace: 'nowrap' }}>
        <DeadlineBadge deadline={t.deadline} status={t.status} />
      </td>
      <td style={{ padding: '11px 12px' }} onClick={e => e.stopPropagation()}>
        <PillSelect pillColor={PRIORITY_COLOR[t.priority]} value={t.priority} onChange={e => onPriorityChange(t.id, e.target.value as TaskPriority)}>
          {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
        </PillSelect>
      </td>
      <td style={{ padding: '11px 12px' }} onClick={e => e.stopPropagation()}>
        <PillSelect pillColor={STATUS_COLOR[t.status]} value={t.status} disabled={!!t.data_request_id} title={t.data_request_id ? 'The status comes from the data request' : undefined} onChange={e => onStatusChange(t.id, e.target.value as TaskStatus)}>
          {STATUSES.map(s => <option key={s} value={s}>{s.replace('-', ' ')}</option>)}
        </PillSelect>
      </td>
      <td style={{ padding: '10px 12px', textAlign: 'center', whiteSpace: 'nowrap' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
          {onArchive && (
            t.archived_at ? (
              <button
                type="button"
                onClick={() => onArchive(t.id, 'unarchive')}
                title="Restore task to active list"
                style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '13px', padding: '2px' }}
              >
                ↩️
              </button>
            ) : (
              t.status === 'Completed' && (
                <button
                  type="button"
                  onClick={() => onArchive(t.id, 'archive')}
                  title="Archive task now"
                  style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '12px', padding: '2px' }}
                >
                  📦
                </button>
              )
            )
          )}
          <button type="button" onClick={() => onDelete(t.id)} title="Delete task" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink4)', fontSize: '13px', padding: '2px' }}>
            ✕
          </button>
        </div>
      </td>
    </tr>
  )
}

export default function TaskTable({
  tasks,
  groupByEvent,
  selectedTaskIds,
  onToggleSelect,
  onToggleSelectAll,
  onOpenTask,
  onStatusChange,
  onPriorityChange,
  onDelete,
  onArchive,
}: Props) {
  const [collapsedEvents, setCollapsedEvents] = useState<Record<string, boolean>>({})
  const [sort, setSort] = useState<SortState>(null)

  function handleToggleSort(key: SortKey) {
    setSort(prev => {
      const def = defaultSortDir(key)
      if (!prev || prev.key !== key) return { key, dir: def }
      if (prev.dir === def) return { key, dir: def === 'asc' ? 'desc' : 'asc' }
      return null
    })
  }

  const sortedTasks = useMemo(() => sortTasks(tasks, sort), [tasks, sort])

  if (tasks.length === 0) {
    return (
      <div style={{ padding: '48px', textAlign: 'center', color: 'var(--ink4)', fontSize: '13px' }}>
        No tasks match the current filters.
      </div>
    )
  }

  const hasSelection = Boolean(selectedTaskIds && onToggleSelect && onToggleSelectAll)
  const allVisibleSelected = hasSelection && tasks.length > 0 && tasks.every(t => selectedTaskIds!.has(t.id))
  const someVisibleSelected = hasSelection && tasks.some(t => selectedTaskIds!.has(t.id)) && !allVisibleSelected

  // ── Event-Centric Grouping ──────────────────────────────────
  if (groupByEvent) {
    const groups: Record<string, Task[]> = {}
    for (const t of sortedTasks) {
      const key = t.event?.name ?? 'General / Non-Event Tasks'
      if (!groups[key]) groups[key] = []
      groups[key].push(t)
    }

    const toggleGroup = (eventKey: string) => {
      setCollapsedEvents(prev => ({ ...prev, [eventKey]: !prev[eventKey] }))
    }

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {Object.entries(groups).map(([eventName, eventTasks]) => {
          const isCollapsed = !!collapsedEvents[eventName]
          const completedCount = eventTasks.filter(t => t.status === 'Completed').length
          const percent = Math.round((completedCount / eventTasks.length) * 100)

          const allGroupSelected = hasSelection && eventTasks.length > 0 && eventTasks.every(t => selectedTaskIds!.has(t.id))
          const someGroupSelected = hasSelection && eventTasks.some(t => selectedTaskIds!.has(t.id)) && !allGroupSelected

          const handleToggleGroup = () => {
            if (!hasSelection) return
            eventTasks.forEach(t => {
              if (allGroupSelected) {
                if (selectedTaskIds!.has(t.id)) onToggleSelect!(t.id)
              } else {
                if (!selectedTaskIds!.has(t.id)) onToggleSelect!(t.id)
              }
            })
          }

          return (
            <div
              key={eventName}
              style={{
                background: 'var(--surface)',
                border: '1px solid var(--border)',
                borderRadius: '10px',
                overflow: 'hidden',
              }}
            >
              {/* Event Section Accordion Header */}
              <div
                onClick={() => toggleGroup(eventName)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  background: 'var(--card)',
                  borderBottom: isCollapsed ? 'none' : '1px solid var(--border-light)',
                  cursor: 'pointer',
                  userSelect: 'none',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '12px', color: 'var(--teal-mid)', transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)', transition: 'transform 0.15s' }}>
                    ▼
                  </span>
                  <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--ink)' }}>
                    {eventName}
                  </span>
                  <span style={{ fontSize: '11px', color: 'var(--ink4)', background: 'var(--border-light)', padding: '2px 8px', borderRadius: '12px' }}>
                    {eventTasks.length} {eventTasks.length === 1 ? 'task' : 'tasks'}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <div style={{ width: '60px', height: '5px', background: 'var(--border-light)', borderRadius: '3px', overflow: 'hidden' }}>
                      <div style={{ width: `${percent}%`, height: '100%', background: 'var(--teal)' }} />
                    </div>
                    <span style={{ fontSize: '11px', color: 'var(--ink3)' }}>{percent}%</span>
                  </div>
                </div>
              </div>

              {!isCollapsed && (
                <div className="tm-scroll" style={{ overflowX: 'auto', width: '100%', WebkitOverflowScrolling: 'touch', ...CUSTOM_SCROLLBAR_STYLE }}>
                  <table style={{ width: '100%', minWidth: '800px', borderCollapse: 'collapse', fontSize: '13px' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border)', textAlign: 'left', background: 'var(--card)' }}>
                        {hasSelection && (
                          <th style={{ width: '38px', padding: '10px 12px', textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              checked={allGroupSelected}
                              ref={el => { if (el) el.indeterminate = someGroupSelected }}
                              onChange={handleToggleGroup}
                              style={{ cursor: 'pointer', accentColor: 'var(--teal)', width: '15px', height: '15px' }}
                            />
                          </th>
                        )}
                        <SortableTh label="Task" sortKey="task" sort={sort} onToggle={handleToggleSort} />
                        <SortableTh label="Created" sortKey="created" sort={sort} onToggle={handleToggleSort} />
                        <SortableTh label="Assigned By" sortKey="assigned_by" sort={sort} onToggle={handleToggleSort} />
                        <SortableTh label="Assigned To" sortKey="assigned_to" sort={sort} onToggle={handleToggleSort} />
                        <SortableTh label="Deadline" sortKey="deadline" sort={sort} onToggle={handleToggleSort} />
                        <SortableTh label="Priority" sortKey="priority" sort={sort} onToggle={handleToggleSort} />
                        <SortableTh label="Status" sortKey="status" sort={sort} onToggle={handleToggleSort} />
                        <th style={{ padding: '10px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--ink4)', textTransform: 'uppercase', letterSpacing: '0.4px', whiteSpace: 'nowrap' }} />
                      </tr>
                    </thead>
                    <tbody>
                      {eventTasks.map(t => (
                        <TaskRow
                          key={t.id}
                          task={t}
                          showEventColumn={false}
                          isSelected={selectedTaskIds?.has(t.id)}
                          onToggleSelect={onToggleSelect}
                          onOpenTask={onOpenTask}
                          onStatusChange={onStatusChange}
                          onPriorityChange={onPriorityChange}
                          onDelete={onDelete}
                          onArchive={onArchive}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )
        })}
      </div>
    )
  }

  // ── Standard Flat Table Mode (with sticky header) ───────────
  return (
    <div className="tm-scroll" style={{ overflowX: 'auto', width: '100%', WebkitOverflowScrolling: 'touch', ...CUSTOM_SCROLLBAR_STYLE }}>
      <table style={{ width: '100%', minWidth: '880px', borderCollapse: 'collapse', fontSize: '13px' }}>
        <thead>
          <tr style={{ borderBottom: '1px solid var(--border)', textAlign: 'left', position: 'sticky', top: 0, background: 'var(--card)', zIndex: 5 }}>
            {hasSelection && (
              <th style={{ width: '38px', padding: '10px 12px', textAlign: 'center' }}>
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  ref={el => { if (el) el.indeterminate = someVisibleSelected }}
                  onChange={onToggleSelectAll}
                  aria-label="Select all visible tasks"
                  style={{ cursor: 'pointer', accentColor: 'var(--teal)', width: '15px', height: '15px' }}
                />
              </th>
            )}
            <SortableTh label="Event" sortKey="event" sort={sort} onToggle={handleToggleSort} />
            <SortableTh label="Task" sortKey="task" sort={sort} onToggle={handleToggleSort} />
            <SortableTh label="Created" sortKey="created" sort={sort} onToggle={handleToggleSort} />
            <SortableTh label="Assigned By" sortKey="assigned_by" sort={sort} onToggle={handleToggleSort} />
            <SortableTh label="Assigned To" sortKey="assigned_to" sort={sort} onToggle={handleToggleSort} />
            <SortableTh label="Deadline" sortKey="deadline" sort={sort} onToggle={handleToggleSort} />
            <SortableTh label="Priority" sortKey="priority" sort={sort} onToggle={handleToggleSort} />
            <SortableTh label="Status" sortKey="status" sort={sort} onToggle={handleToggleSort} />
            <th style={{ padding: '10px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--ink4)', textTransform: 'uppercase', letterSpacing: '0.4px', whiteSpace: 'nowrap' }} />
          </tr>
        </thead>
        <tbody>
          {sortedTasks.map(t => (
            <TaskRow
              key={t.id}
              task={t}
              showEventColumn={true}
              isSelected={selectedTaskIds?.has(t.id)}
              onToggleSelect={onToggleSelect}
              onOpenTask={onOpenTask}
              onStatusChange={onStatusChange}
              onPriorityChange={onPriorityChange}
              onDelete={onDelete}
              onArchive={onArchive}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
}
