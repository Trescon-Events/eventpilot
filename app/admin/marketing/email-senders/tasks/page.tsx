'use client'
import PageHeader from '@/app/components/PageHeader'
import TasksView from '@/app/admin/domains/TasksView'

export default function TasksPage() {
  return (
    <div style={{ padding: 24 }}>
      <PageHeader eyebrow="Marketing · Email Senders" title="Tasks" description="What still needs a person for email sending, step by step. Domain tasks (DKIM, renewals, new domains) are in Domains." />
      <TasksView scope="email" module="email-senders" />
    </div>)
}
