/*
  Who is the INTERNAL approver for a request (PRD 2.3). A finance admin keeps a table of rules:
  expense group or type + scope -> approver. When several rules match, the MOST SPECIFIC wins:
    1. a rule for the exact expense TYPE beats a rule for the whole GROUP;
    2. then a rule for one specific event / one specific office beats a broad one (all events, corporate, "all").
  No matching rule -> null: the request goes straight to the finance reviewer and finance admins see a warning.
*/
import { supabaseAdmin } from '@/app/lib/supabase'

export interface RuleRow {
  id: string; group_code: string | null; type_id: string | null
  scope_kind: 'all_events' | 'event' | 'office' | 'corporate' | 'all'
  event_id: string | null; office_code: string | null; approver_staff_id: string
}
export interface RuleTarget { typeId: string; groupCode: string; costKind: 'event' | 'office' | 'corporate'; eventId?: string | null; officeCode?: string | null }

/** Pure: does this rule cover this request, and how specific is it? null = does not match. Higher = more specific. */
export function ruleScore(r: RuleRow, t: RuleTarget): number | null {
  let typePart: number
  if (r.type_id) { if (r.type_id !== t.typeId) return null; typePart = 100 }
  else if (r.group_code) { if (r.group_code !== t.groupCode) return null; typePart = 50 }
  else return null

  let scopePart: number
  switch (r.scope_kind) {
    case 'event':      if (t.costKind !== 'event'  || r.event_id !== t.eventId)       return null; scopePart = 10; break
    case 'office':     if (t.costKind !== 'office' || r.office_code !== t.officeCode) return null; scopePart = 10; break
    case 'all_events': if (t.costKind !== 'event')  return null; scopePart = 5; break
    case 'corporate':  if (t.costKind !== 'corporate') return null; scopePart = 5; break
    case 'all':        scopePart = 1; break
    default: return null
  }
  return typePart + scopePart
}

export function pickRule(rules: RuleRow[], t: RuleTarget): RuleRow | null {
  let best: RuleRow | null = null, bestScore = -1
  for (const r of rules) {
    const s = ruleScore(r, t)
    if (s !== null && s > bestScore) { best = r; bestScore = s }
  }
  return best
}

export async function resolveApprover(t: RuleTarget): Promise<{ approverId: string; ruleId: string } | null> {
  const { data } = await supabaseAdmin.from('fp_approval_rules')
    .select('id, group_code, type_id, scope_kind, event_id, office_code, approver_staff_id').eq('active', true)
  const hit = pickRule((data ?? []) as RuleRow[], t)
  return hit ? { approverId: hit.approver_staff_id, ruleId: hit.id } : null
}
