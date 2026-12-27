/* CI gate (2026-12-27): every top-level module a person can open must be placed in a My Dashboard group
   (app/lib/registry/dashboard-groups.ts), so a new module can never be invisible there.
   "Top-level" = has a static href and is not a sub-page (no breadcrumbParent / sidebar parent / needsEvent / ':' param).
   Not a module someone opens directly? Add it to DASHBOARD_EXEMPT in dashboard-groups.ts with a reason. */
import { getModuleRegistry } from '../../app/lib/registry/modules'
import { DASHBOARD_GROUPS, DASHBOARD_EXEMPT } from '../../app/lib/registry/dashboard-groups'

const listed = new Set([...DASHBOARD_GROUPS.flatMap(g => g.keys), ...Object.keys(DASHBOARD_EXEMPT)])
const missing = getModuleRegistry().filter(m => {
  if (listed.has(m.key) || m.breadcrumbParent || m.sidebar?.parent || m.needsEvent) return false
  if (typeof m.href !== 'string' || !m.href || (m.href.includes(':') && !m.href.startsWith('http'))) return false
  return true
}).map(m => `${m.key} (${m.href})`)
const unknown = [...listed].filter(k => !getModuleRegistry().some(m => m.key === k))

if (missing.length || unknown.length) {
  if (missing.length) { console.error('Modules not placed in a My Dashboard group:'); missing.forEach(k => console.error('  ' + k)); console.error('  Fix: add the key to a group in app/lib/registry/dashboard-groups.ts (or DASHBOARD_EXEMPT with a reason).') }
  if (unknown.length) { console.error('dashboard-groups.ts lists keys that are not in the registry:'); unknown.forEach(k => console.error('  ' + k)) }
  process.exit(1)
}
console.log(`Dashboard groups check passed — ${listed.size} modules placed.`)
