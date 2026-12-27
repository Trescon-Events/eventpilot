import { HUBSPOT_MCP_URL, getHubspotSocialAccessToken } from './auth'

/* Minimal HubSpot MCP client (JSON-RPC over HTTP, streamable). One short session per call-batch; always acts as the given staff member. */

export type McpError = { code: 'not_connected' | 'needs_reconnect' | 'client_not_configured' | 'refresh_failed' | 'rpc_error'; message: string }

async function rpc(token: string, sid: { v: string | null }, id: number | null, method: string, params: unknown): Promise<unknown> {
  const body = id === null ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id, method, params }
  const res = await fetch(HUBSPOT_MCP_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, ...(sid.v ? { 'mcp-session-id': sid.v } : {}) },
    body: JSON.stringify(body),
  })
  sid.v = res.headers.get('mcp-session-id') ?? sid.v
  const text = await res.text()
  if (id === null) return null
  let j: { result?: unknown; error?: { message?: string } }
  if ((res.headers.get('content-type') ?? '').includes('event-stream')) {
    const d = text.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).filter(Boolean)
    j = JSON.parse(d[d.length - 1] ?? '{}')
  } else {
    try { j = JSON.parse(text) } catch { throw new Error(`HubSpot MCP ${res.status}`) }
  }
  if (j.error) throw new Error(j.error.message ?? 'HubSpot MCP error')
  return j.result
}

/** Runs several tool calls in one MCP session as `staffId`. Tool text results are JSON-parsed when possible. */
export async function hubspotMcp(staffId: string): Promise<{ call: (tool: string, args: Record<string, unknown>) => Promise<unknown> } | McpError> {
  const t = await getHubspotSocialAccessToken(staffId)
  if ('error' in t) return { code: t.error, message: t.error === 'needs_reconnect' ? 'Your HubSpot sign-in has expired — reconnect HubSpot.' : t.error === 'not_connected' ? 'Connect your HubSpot account first.' : 'Could not sign in to HubSpot.' }
  const sid = { v: null as string | null }
  let n = 1, ready = false
  const init = async () => {
    if (ready) return
    await rpc(t.token, sid, n++, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'eventpilot', version: '1.0' } })
    await rpc(t.token, sid, null, 'notifications/initialized', {})
    ready = true
  }
  return {
    call: async (tool, args) => {
      await init()
      const r = await rpc(t.token, sid, n++, 'tools/call', { name: tool, arguments: args }) as { content?: { text?: string }[]; isError?: boolean }
      const text = (r.content ?? []).map(c => c.text ?? '').join('\n')
      if (r.isError) throw new Error(text || 'HubSpot rejected the request')
      try { return JSON.parse(text) } catch { return text }
    },
  }
}
export const isMcpError = (x: unknown): x is McpError => !!x && typeof x === 'object' && 'code' in x && 'message' in x
