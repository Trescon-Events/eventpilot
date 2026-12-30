// The path of a data request (PRD 3.1). Pure: given where a request is and who is asking, may they do it, and what follows.
export const STAGES = ['submitted', 'assigned', 'building', 'list_approval', 'enriching', 'drt_review', 'final_approval', 'delivering', 'delivered'] as const
export type Stage = typeof STAGES[number]
export type Side = 'sent_back' | 'on_hold' | 'cancelled'
export const STAGE_LABEL: Record<Stage, string> = { submitted: 'Submitted', assigned: 'Assigned', building: 'Building the list', list_approval: 'List approval', enriching: 'Enriching', drt_review: 'DRT review', final_approval: 'Final approval', delivering: 'Sending to HubSpot', delivered: 'Delivered' }
export const SIDE_LABEL: Record<Side, string> = { sent_back: 'Sent back', on_hold: 'On hold', cancelled: 'Cancelled' }

export interface Approval { by: string; for?: string; at: string; /** credits this cost approval covers */ upTo?: number }
export type Approvals = Partial<Record<'list' | 'cost' | 'phones' | 'review' | 'final', Approval>>
export interface RequestState { stage: Stage; side: Side | null; approvals: Approvals; requesterId: string; assigneeId: string | null; estimate: number; wantsPhone: boolean }
export interface Actor { staffId: string; drt: boolean; lead: boolean; admin: boolean; /** backup manager or admin: may approve for a requester who is away */ cover: boolean }
export interface Context { people: number; ready: number; unsent: number; failed: number; running: boolean; creditLimit: number; /** Apollo and Lusha credits used so far */ used: number; /** something from this request is in HubSpot */ written: boolean; phonesNeedAdmin: boolean; exactList: boolean; mappingApproved: boolean; /** why the HubSpot target cannot be written yet, or null */ targetWaits: string | null }
export type Action = 'assign' | 'start' | 'submit_list' | 'approve_list' | 'approve_cost' | 'approve_phones' | 'send_back' | 'finish_review' | 'approve_final' | 'retry_send' | 'finish_without' | 'send_more' | 'undo' | 'resume_job' | 'hold' | 'resume' | 'cancel'
export type Effect = 'enrich' | 'check_hubspot' | 'send' | 'undo' | 'resume_job' | 'pause_jobs' | 'cancel_jobs' | 'tell_requester' | 'tell_worker' | 'tell_lead' | 'tell_admin'
export interface Decision { stage: Stage; side: Side | null; note: string | null; approvals: Approvals; effects: Effect[] }

export const taskStatus = (stage: Stage, side: Side | null) => side === 'cancelled' || stage === 'delivered' ? 'Completed' : stage === 'submitted' || stage === 'assigned' ? 'Not-Started' : 'In-Progress'

/** How many credits this request may use before the DRT lead is asked again. */
export const capOf = (a: Approvals, creditLimit: number) => Math.max(creditLimit, a.cost?.upTo ?? 0)

/** What still stops an approved list from being enriched. */
export function startBlockers(r: Pick<RequestState, 'approvals' | 'estimate' | 'wantsPhone'>, c: Pick<Context, 'creditLimit' | 'phonesNeedAdmin'>): ('cost' | 'phones')[] {
  const out: ('cost' | 'phones')[] = []
  if (r.estimate > capOf(r.approvals, c.creditLimit)) out.push('cost')
  if (r.wantsPhone && c.phonesNeedAdmin && !r.approvals.phones) out.push('phones')
  return out
}

/** Which people may press which button now. The screen shows these and the server checks the same list. */
export function decide(r: RequestState, action: Action, who: Actor, c: Context, opts: { note?: string; now?: string } = {}): Decision | { error: string } {
  const at = opts.now ?? new Date().toISOString(), note = opts.note?.trim() || null
  const requester = who.staffId === r.requesterId, worker = who.lead || (who.drt && who.staffId === r.assigneeId)
  const no = (error: string) => ({ error })
  const go = (stage: Stage, effects: Effect[] = [], more: Partial<Decision> = {}): Decision => ({ stage, side: null, note: null, approvals: r.approvals, effects, ...more })
  const sign = (): Approval => ({ by: who.staffId, at, ...(requester ? {} : { for: r.requesterId }) })
  const wrong = no(`This cannot be done while the request is at "${r.side && r.side !== 'sent_back' ? SIDE_LABEL[r.side] : STAGE_LABEL[r.stage]}".`)

  if (r.side === 'cancelled' && action !== 'undo') return wrong
  if (r.side === 'on_hold' && !['resume', 'cancel', 'assign', 'undo'].includes(action)) return wrong
  const drtOnly = no('Only the DRT member on this request, or the DRT lead, can do this.')
  const busy = no('Work is still running. Wait for it to finish.')
  const ownerOnly = no('Only the person who asked for the data, or the backup manager, can approve this.')
  const enrichIfClear = (approvals: Approvals): Decision => {
    const waiting = startBlockers({ ...r, approvals }, c)
    if (!waiting.length) return go('enriching', ['enrich'], { approvals })
    return go('list_approval', [...(waiting.includes('cost') ? ['tell_lead' as const] : []), ...(waiting.includes('phones') ? ['tell_admin' as const] : [])], { approvals })
  }

  switch (action) {
    case 'assign':
      if (!who.lead) return no('Only the DRT lead can assign work.')
      if (r.stage === 'delivered') return wrong
      return { ...go(r.stage === 'submitted' ? 'assigned' : r.stage), side: r.side, note: null }
    case 'start':
      if (!worker) return drtOnly
      return r.stage === 'assigned' || r.stage === 'submitted' ? go('building') : wrong
    case 'submit_list': {
      if (!worker) return drtOnly
      if (r.stage !== 'building') return wrong
      if (c.running) return busy
      if (!c.people) return no('Add at least one person first.')
      // PRD 3.1: the requester gave the exact people and it is within the limits, so there is nothing for them to approve.
      if (c.exactList && !startBlockers({ ...r, approvals: {} }, c).length) return go('enriching', ['enrich'], { approvals: {} })
      return go('list_approval', ['tell_requester'], { approvals: {} })
    }
    case 'approve_list':
      if (!requester && !who.cover) return ownerOnly
      if (r.stage !== 'list_approval' || r.approvals.list) return wrong
      return enrichIfClear({ ...r.approvals, list: sign() })
    case 'approve_cost':
    case 'approve_phones': {
      if (r.stage !== 'list_approval' || !startBlockers(r, c).includes(action === 'approve_cost' ? 'cost' : 'phones')) return wrong
      const cost = action === 'approve_cost'
      if (cost ? !who.lead : !who.admin) return no(cost ? 'Only the DRT lead can approve the cost.' : 'Only a module admin can approve phones now.')
      const approvals = { ...r.approvals, [cost ? 'cost' : 'phones']: { by: who.staffId, at, ...(cost ? { upTo: Math.max(r.estimate, c.creditLimit) } : {}) } }
      return r.approvals.list ? enrichIfClear(approvals) : go('list_approval', [], { approvals, side: r.side })
    }
    case 'send_back':
      if (!requester && !who.cover) return ownerOnly
      if (!note) return no('Say what needs to change.')
      if (r.stage === 'list_approval') return go('building', ['tell_worker'], { side: 'sent_back', note, approvals: {} })
      if (r.stage === 'final_approval') return go('drt_review', ['tell_worker'], { side: 'sent_back', note, approvals: { ...r.approvals, review: undefined } })
      return wrong
    case 'finish_review':
      if (!worker) return drtOnly
      if (r.stage !== 'drt_review' || c.running || r.approvals.review) return c.running || r.approvals.review ? busy : wrong
      if (!c.ready) return no('Nobody is ready to send yet.')
      if (c.targetWaits) return no(c.targetWaits)
      return go('drt_review', ['check_hubspot'], { approvals: { ...r.approvals, review: { by: who.staffId, at } } })
    case 'approve_final':
      if (!requester && !who.cover) return ownerOnly
      if (r.stage !== 'final_approval') return wrong
      if (!c.mappingApproved) return no('Nothing can be sent yet: the field mapping has not been approved. A module admin does that on the Field mapping page.')
      if (c.targetWaits) return no(c.targetWaits)
      return go('delivering', ['send'], { approvals: { ...r.approvals, final: sign() } })
    case 'retry_send':
      if (!worker) return drtOnly
      if (r.stage !== 'delivering') return wrong
      if (c.running) return busy
      if (c.targetWaits) return no(c.targetWaits)
      return go('delivering', ['send'])
    case 'finish_without':
      if (!worker) return drtOnly
      if (r.stage !== 'delivering') return wrong
      if (c.running) return busy
      return go('delivered', ['tell_requester'])
    case 'send_more':
      if (!worker) return drtOnly
      if (r.stage !== 'delivered') return wrong
      if (c.running) return busy
      if (!c.unsent) return no('There is nobody new to send.')
      if (c.targetWaits) return no(c.targetWaits)
      return go('delivered', ['send'])
    case 'undo':
      if (!who.lead) return no('Only the DRT lead can undo a HubSpot send.')
      if (r.stage !== 'delivered' && r.stage !== 'delivering') return wrong
      if (r.stage === 'delivering' && !r.side) return no('Put the request on hold first, so nothing more is sent.')
      if (c.running && r.side !== 'on_hold') return busy
      if (!c.written) return no('Nothing from this request is in HubSpot.')
      return { ...go(r.stage, ['undo']), side: r.side }
    case 'resume_job':
      if (!worker) return drtOnly
      if (c.used >= capOf(r.approvals, c.creditLimit)) {
        if (!who.lead) return no('The approved credits are used up. Only the DRT lead can approve more.')
        return { ...go(r.stage, ['resume_job'], { approvals: { ...r.approvals, cost: { by: who.staffId, at, upTo: Math.ceil(c.used) + c.creditLimit } } }), side: r.side }
      }
      return { ...go(r.stage, ['resume_job']), side: r.side }
    case 'hold':
      if (!worker && !requester) return drtOnly
      if (r.stage === 'delivered') return wrong
      return note ? { ...go(r.stage, ['pause_jobs']), side: 'on_hold', note } : no('Say why it is on hold.')
    case 'resume':
      if (!worker && !requester) return drtOnly
      return r.side === 'on_hold' ? go(r.stage, ['resume_job']) : wrong
    case 'cancel':
      if (!worker && !requester) return drtOnly
      if (r.stage === 'delivered') return wrong
      return note ? { ...go(r.stage, ['cancel_jobs', requester ? 'tell_worker' : 'tell_requester']), side: 'cancelled', note } : no('Give the reason for cancelling.')
  }
}

export const ACTIONS: Action[] = ['assign', 'start', 'submit_list', 'approve_list', 'approve_cost', 'approve_phones', 'send_back', 'finish_review', 'approve_final', 'retry_send', 'finish_without', 'send_more', 'undo', 'resume_job', 'hold', 'resume', 'cancel']
export const allowed = (r: RequestState, who: Actor, c: Context) => ACTIONS.filter(a => !('error' in decide(r, a, who, c, { note: 'x' })))

/* What a request may cost at most, in Apollo and Lusha credits. Measured on 29 December: 1 for a match, about 1 in 4 people also need
   Lusha for the email, and a phone is about 6. */
export const estimateCredits = (people: number, wantsPhone: boolean) => Math.ceil(people * (1.3 + (wantsPhone ? 6 : 0)))
