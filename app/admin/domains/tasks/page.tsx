'use client'
import PageHeader from '@/app/components/PageHeader'
import TasksView from '../TasksView'

export default function TasksPage() {
  return (
    <div style={{ padding: 24 }}>
      <PageHeader eyebrow="Marketing · Domains" title="Tasks" description="What still needs a person for a domain, step by step. EventPilot creates each task, tracks the steps, and closes it itself when it can verify the result." />
      <TasksView scope="domains" module="domains" />
    </div>)
}
