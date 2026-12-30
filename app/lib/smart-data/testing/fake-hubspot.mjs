// A small HubSpot for tests: the endpoints the bulk sender uses, with HubSpot's own habits (a batch is refused whole, a second email conflicts).
const enumOf = (fieldType, ...v) => ({ type: 'enumeration', fieldType, options: v.map(value => ({ label: value, value })) })
const text = { type: 'string', fieldType: 'text', options: [] }
export const PROPS = {
  contacts: Object.fromEntries([...'firstname lastname jobtitle company website country city linkedin hs_linkedin_url mobilephone phone'.split(' ').map(n => [n, text]), ['industry_sector_l1', enumOf('select', 'Banking', 'Retail')], ['sub_industry_l2', enumOf('checkbox', 'Banks', 'Insurance', 'Retail Chains')], ['industry_field', enumOf('select', 'BANKING')], ['hs_seniority', enumOf('select', 'executive', 'director')], ['lead_source', enumOf('checkbox', 'DRT Bulk Upload', 'KonfHub')], ['smart_data_tags', { ...text, fieldType: 'textarea' }], ['email_check_result', enumOf('select', 'Good', 'Risky')], ['email_checked_on', { ...text, type: 'date', fieldType: 'date' }], ['details_checked_on', { ...text, type: 'date', fieldType: 'date' }], ['provider_do_not_call', { type: 'enumeration', fieldType: 'booleancheckbox', options: [{ label: 'Yes', value: 'true' }, { label: 'No', value: 'false' }] }]]),
  companies: { name: text, domain: text, country: text, industry_sector: enumOf('select', 'Banking', 'Retail'), sub_industry_l2: enumOf('checkbox', 'Banks', 'Insurance', 'Retail Chains') },
}
export function fakeHubSpot(state = { contacts: {}, companies: {}, lists: {}, next: 1000 }) {
  const calls = [], links = state.links ??= []
  const find = email => Object.values(state.contacts).find(c => c.properties.email === email), also = email => Object.values(state.contacts).find(c => (c.also ?? []).includes(email))
  const bad = (type, p) => Object.entries(p).find(([k, v]) => { const d = PROPS[type][k]; if (!d) return k !== 'email'; return d.type === 'enumeration' && v && !v.split(';').every(x => d.options.some(o => o.value === x)) })
  const write = (rec, p, at = new Date().toISOString()) => { for (const [k, v] of Object.entries(p)) { rec.properties[k] = v === '' ? null : v; (rec.history ??= {})[k] = [{ value: v, timestamp: at }] } }
  const add = (type, p, also) => { const id = String(state.next++); state[type][id] = { id, properties: {}, also }; write(state[type][id], p); return state[type][id] }
  const view = (r, props = []) => ({ id: r.id, properties: Object.fromEntries([...props, 'email', 'domain'].map(k => [k, k === 'associatedcompanyid' ? links.find(l => l.from === r.id)?.to ?? null : r.properties[k] ?? null])), propertiesWithHistory: r.history ?? {} })
  const ok = (body, status = 200) => ({ status, body })
  const call = async (method, path, body) => {
    calls.push(`${method} ${path.split('?')[0]}`)
    if (state.fail && state.fail(method, path)) return ok({ message: 'simulated failure' }, 500)
    let m
    if ((m = path.match(/^\/crm\/v3\/properties\/(\w+)\/batch\/read$/))) return ok({ results: body.inputs.filter(i => PROPS[m[1]][i.name]).map(i => ({ name: i.name, ...PROPS[m[1]][i.name] })) })
    if ((m = path.match(/^\/crm\/v3\/properties\/(\w+)\/(\w+)$/))) return PROPS[m[1]]?.[m[2]] ? ok({ name: m[2], ...PROPS[m[1]][m[2]] }) : ok({}, 404)
    if (path === '/crm/v3/objects/contacts/batch/read') return ok({ results: body.inputs.map(i => body.idProperty === 'email' ? find(i.id) : state.contacts[i.id]).filter(Boolean).map(r => view(r, body.properties)) })
    if ((m = path.match(/^\/crm\/v3\/objects\/(\w+)\/search$/))) return ok({ results: Object.values(state[m[1]]).filter(r => body.query ? `${r.properties.name} ${r.properties.domain}`.toLowerCase().includes(body.query.toLowerCase()) : body.filterGroups.some(g => g.filters.every(f => (f.values ?? [f.value]).map(x => String(x).toLowerCase()).includes(String(r.properties[f.propertyName] ?? '').toLowerCase())))).map(r => view(r, body.properties)) })
    if (path === '/crm/v3/objects/contacts/batch/create') {
      if (body.inputs.some(i => bad('contacts', i.properties))) return ok({ message: 'Property values were not valid' }, 400)
      if (body.inputs.some(i => find(i.properties.email) || also(i.properties.email))) return ok({ message: 'Contact already exists.' }, 409)
      return ok({ results: body.inputs.map(i => view(add('contacts', i.properties))).reverse() }, 201)
    }
    if (path === '/crm/v3/objects/contacts/batch/update') { if (body.inputs.some(i => bad('contacts', i.properties))) return ok({ message: 'Property values were not valid' }, 400); body.inputs.forEach(i => write(state.contacts[i.id], i.properties)); return ok({ results: [] }) }
    if ((m = path.match(/^\/crm\/v3\/objects\/(contacts|companies)(?:\/(\d+))?(?:\?.*)?$/))) {
      const [, type, id] = m
      if (method === 'GET') return state[type][id] ? ok(view(state[type][id], new URLSearchParams(path.split('?')[1]).get('properties').split(','))) : ok({}, 404)
      const wrong = bad(type, body.properties)
      if (wrong) return ok({ message: `${wrong[0]} is not valid` }, 400)
      if (method === 'PATCH') { write(state[type][id], body.properties); return ok(view(state[type][id])) }
      const dup = type === 'contacts' && (find(body.properties.email) ?? also(body.properties.email))
      return dup ? ok({ message: `Contact already exists. Existing ID: ${dup.id}` }, 409) : ok(view(add(type, body.properties)), 201)
    }
    if (path.includes('/batch/associate/default')) { for (const i of body.inputs) if (!links.some(l => l.from === i.from.id && l.to === i.to.id)) links.push({ from: i.from.id, to: i.to.id }); return ok({}) }
    if ((m = path.match(/^\/crm\/v3\/objects\/companies\/batch\/read$/))) return ok({ results: body.inputs.map(i => state.companies[i.id]).filter(Boolean).map(r => view(r, body.properties)) })
    if (method === 'GET' && (m = path.match(/^\/crm\/v3\/lists\/(\d+)$/))) return state.lists[m[1]] ? ok({ list: { listId: m[1] } }) : ok({}, 404)
    if (path === '/crm/v3/lists') { if (Object.values(state.lists).some(l => l.name === body.name)) return ok({ message: 'A list with this name exists' }, 400); const listId = String(state.next++); state.lists[listId] = { name: body.name, ids: [] }; return ok({ list: { listId } }) }
    if ((m = path.match(/^\/crm\/v3\/lists\/(\d+)\/memberships\/(add|remove)$/))) { const l = state.lists[m[1]]; if (!l) return ok({ message: 'List not found' }, 404); l.ids = m[2] === 'add' ? [...new Set([...l.ids, ...body])] : l.ids.filter(x => !body.includes(x)); return ok({}) }
    if ((m = path.match(/\/name\/(.+)$/))) { const e = Object.entries(state.lists).find(([, l]) => l.name === decodeURIComponent(m[1])); return e ? ok({ list: { listId: e[0] } }) : ok({}, 404) }
    throw new Error(`fake HubSpot has no ${method} ${path}`)
  }
  return { state, calls, call, add }
}
