'use client'
import { useEffect, useState } from 'react'
import Button from '@/app/components/ui/Button'
import Card from '@/app/components/ui/Card'
import Toast from '@/app/components/ui/Toast'
import { Input } from '@/app/components/ui/Field'
import PageHeader from '@/app/components/PageHeader'
import { VendorContact } from '../../types'

type VendorOption = {
  id: string
  name: string
  email: string
  vendor_label: string | null
  task_manager_active: boolean
}

/*
  Named people at a shared-login vendor account (e.g. Ravi/Priya at Pixelate)
  so a task can be tagged with who should pick it up, without each of them
  needing their own Microsoft 365 seat — see TASK_MANAGER_HANDOFF.md and
  supabase/vendor_accounts.sql. Also allows Task Manager admins to activate or
  deactivate a vendor's Task Manager access (module_access grant) directly here.
*/
export default function VendorContactsPage() {
  const [vendors, setVendors] = useState<VendorOption[]>([])
  const [selectedVendorId, setSelectedVendorId] = useState('')
  const [contacts, setContacts] = useState<VendorContact[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [togglingVendor, setTogglingVendor] = useState(false)

  useEffect(() => {
    fetch('/api/task-manager/vendor-contacts/vendors')
      .then(r => r.json())
      .then((data: VendorOption[]) => {
        setVendors(data ?? [])
        if (data?.length) setSelectedVendorId(data[0].id)
      })
      .catch(() => setError('Failed to load vendor accounts.'))
      .finally(() => setLoading(false))
  }, [])

  async function loadContacts(vendorId: string) {
    if (!vendorId) { setContacts([]); return }
    const res = await fetch(`/api/task-manager/vendor-contacts?vendor_staff_id=${vendorId}`)
    if (!res.ok) { setError('Failed to load contacts.'); return }
    setContacts(await res.json())
  }

  useEffect(() => {
    if (!selectedVendorId) return
    fetch(`/api/task-manager/vendor-contacts?vendor_staff_id=${selectedVendorId}`)
      .then(r => r.json())
      .then((data: VendorContact[]) => setContacts(Array.isArray(data) ? data : []))
      .catch(() => setError('Failed to load contacts.'))
  }, [selectedVendorId])

  const selectedVendor = vendors.find(v => v.id === selectedVendorId) ?? null

  async function toggleVendorActive() {
    if (!selectedVendor || togglingVendor) return
    const nextActive = !selectedVendor.task_manager_active
    const label = selectedVendor.vendor_label ?? selectedVendor.name

    if (!nextActive) {
      const ok = confirm(
        `Deactivate ${label} in Task Manager?\n\nThis revokes their Task Manager access and hides them from Available Now, Quick Assign, and New Task dropdowns. Existing & archived tasks stay intact, and you can reactivate them anytime.`
      )
      if (!ok) return
    }

    setTogglingVendor(true)
    setError(null)
    try {
      const res = await fetch('/api/task-manager/vendor-contacts/vendors', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vendor_staff_id: selectedVendor.id, active: nextActive }),
      })
      if (!res.ok) {
        const b = await res.json().catch(() => ({}))
        throw new Error(b.error ?? 'Failed to update vendor status')
      }
      setVendors(prev =>
        prev.map(v => v.id === selectedVendor.id ? { ...v, task_manager_active: nextActive } : v)
      )
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update vendor status')
    } finally {
      setTogglingVendor(false)
    }
  }

  async function handleAdd() {
    if (!newName.trim() || !selectedVendorId || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/task-manager/vendor-contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vendor_staff_id: selectedVendorId, name: newName.trim() }),
      })
      if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error(b.error ?? 'Failed to add contact') }
      setNewName('')
      await loadContacts(selectedVendorId)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to add contact')
    } finally {
      setBusy(false)
    }
  }

  async function toggleActive(contact: VendorContact) {
    setContacts(prev => prev.map(c => c.id === contact.id ? { ...c, active: !c.active } : c))
    const res = await fetch(`/api/task-manager/vendor-contacts/${contact.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: !contact.active }),
    })
    if (!res.ok) { setError('Failed to update contact.'); await loadContacts(selectedVendorId) }
  }

  async function handleDeleteContact(contact: VendorContact) {
    const ok = confirm(
      `Permanently remove "${contact.name}" from this vendor's contacts?\n\nExisting tasks will stay intact (only the contact tag will be cleared).`
    )
    if (!ok) return
    setError(null)
    const res = await fetch(`/api/task-manager/vendor-contacts/${contact.id}`, { method: 'DELETE' })
    if (!res.ok) {
      const b = await res.json().catch(() => ({}))
      setError(b.error ?? 'Failed to delete contact.')
      return
    }
    setContacts(prev => prev.filter(c => c.id !== contact.id))
  }

  if (loading) return <div style={{ padding: '80px', textAlign: 'center', color: 'var(--ink4)' }}>Loading…</div>

  return (
    <>
      <PageHeader
        eyebrow="Task Manager"
        title="Vendor Contacts"
        description="Manage vendor/freelancer Task Manager status and named contacts at shared vendor logins (e.g. Pixelate, Cactus). Deactivating a vendor revokes their Task Manager access and hides them from assignee dropdowns."
        backHref="/admin/task-manager/console"
        backLabel="Admin Console"
      />
      <div style={{ padding: '20px 32px 48px', maxWidth: '720px' }}>
        <Toast message={error} type="error" onClose={() => setError(null)} />

        {vendors.length === 0 ? (
          <Card padded>
            <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>
              No vendor accounts found. An admin creates vendor logins from Admin → Vendor Accounts.
            </div>
          </Card>
        ) : (
          <Card padded>
            <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: '0.3px', marginBottom: '8px' }}>
              Vendor / Freelancer Account
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '18px' }}>
              <select
                value={selectedVendorId}
                onChange={e => setSelectedVendorId(e.target.value)}
                className="tfield"
                style={{ flex: '1 1 280px', maxWidth: '380px' }}
              >
                {vendors.map(v => (
                  <option key={v.id} value={v.id}>
                    {v.vendor_label ?? v.name} — {v.email}{v.task_manager_active ? '' : ' (Inactive)'}
                  </option>
                ))}
              </select>

              {selectedVendor && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      padding: '4px 9px',
                      borderRadius: '999px',
                      background: selectedVendor.task_manager_active ? 'var(--teal-light)' : 'var(--border-light)',
                      color: selectedVendor.task_manager_active ? 'var(--teal-mid)' : 'var(--ink4)',
                    }}
                  >
                    {selectedVendor.task_manager_active ? 'Active' : 'Inactive'}
                  </span>
                  <button
                    type="button"
                    disabled={togglingVendor}
                    onClick={toggleVendorActive}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '8px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: togglingVendor ? 'not-allowed' : 'pointer',
                      opacity: togglingVendor ? 0.6 : 1,
                      background: selectedVendor.task_manager_active ? 'var(--red-light)' : 'var(--teal-light)',
                      color: selectedVendor.task_manager_active ? 'var(--red)' : 'var(--teal-mid)',
                      border: `1px solid ${selectedVendor.task_manager_active ? 'var(--red-border)' : 'var(--teal-mid)'}`,
                      fontFamily: 'inherit',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {togglingVendor
                      ? 'Updating…'
                      : selectedVendor.task_manager_active
                        ? 'Deactivate Vendor'
                        : 'Reactivate Vendor'}
                  </button>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: '8px', marginBottom: '18px' }}>
              <Input placeholder="Contact name (e.g. Ravi)" value={newName} onChange={e => setNewName(e.target.value)} style={{ flex: 1 }} />
              <Button variant="teal" disabled={!newName.trim() || busy} onClick={handleAdd}>Add</Button>
            </div>

            <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--ink)', marginBottom: '10px' }}>
              Contacts ({contacts.length})
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {contacts.map(c => (
                <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 14px', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '10px' }}>
                  <span style={{ fontSize: '13px', fontWeight: 700, color: c.active ? 'var(--ink)' : 'var(--ink4)', flex: 1 }}>{c.name}</span>
                  {!c.active && <span style={{ fontSize: '11px', color: 'var(--ink4)' }}>Inactive</span>}
                  <button
                    type="button"
                    onClick={() => toggleActive(c)}
                    style={{ fontSize: '12.5px', fontWeight: 700, color: c.active ? 'var(--amber)' : 'var(--teal)', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}
                  >
                    {c.active ? 'Deactivate' : 'Reactivate'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteContact(c)}
                    style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--red)', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}
                    title={`Permanently delete ${c.name}`}
                  >
                    Delete
                  </button>
                </div>
              ))}
              {contacts.length === 0 && <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>No contacts yet.</div>}
            </div>
          </Card>
        )}
      </div>
    </>
  )
}
