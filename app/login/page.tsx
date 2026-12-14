'use client'

import { useState, useEffect } from 'react'
import Image from 'next/image'

export default function LoginPage() {
  const [ssoError, setSsoError] = useState('')
  const [nextParam, setNextParam] = useState('')
  // Sandbox mode (test project only): the list stays empty, and the block hidden, on the live site.
  const [personas, setPersonas] = useState<{ id: string; name: string; department: string | null; role: string | null; finance_roles: string[] }[]>([])
  const [picked, setPicked] = useState('')
  useEffect(() => {
    fetch('/api/auth/sandbox/personas').then(r => (r.ok ? r.json() : null)).then(d => { if (d?.personas) setPersonas(d.personas) }).catch(() => {})
  }, [])
  async function sandboxLogin() {
    if (!picked) return
    const r = await fetch('/api/auth/sandbox/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staff_id: picked }) })
    const d = await r.json().catch(() => ({}))
    if (r.ok) window.location.href = nextParam || d.next || '/finance'
    else setSsoError(d.error ?? 'Sandbox sign-in failed')
  }
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const err = params.get('error')
    if (err) setSsoError(err)
    const next = params.get('next')
    if (next) setNextParam(next)
  }, [])

  const C = {
    teal:    'var(--teal-mid)',
    tealDk:  'var(--teal)', // NOTE: named "tealDk" historically; migration table maps this hex to var(--teal), not var(--teal-dark)
    lime:    'var(--lime)',
    bg:      'var(--surface)',
    border:  'var(--border)',
    text:    'var(--ink)',
    muted:   'var(--ink3)',
  }

  return (
    <div style={{
      fontFamily: 'var(--font-manrope), Manrope, sans-serif',
      background: C.bg,
      minHeight:  '100vh',
      display:    'grid',
      gridTemplateColumns: '1fr 480px',
    }}>

      {/* ── LEFT PANEL ── */}
      <div style={{
        background:     `linear-gradient(145deg, #004D40 0%, #00695C 45%, #00897B 100%)`,
        padding:        '56px 72px',
        display:        'flex',
        flexDirection:  'column',
        justifyContent: 'space-between',
        position:       'relative',
        overflow:       'hidden',
      }}>
        <div style={{ position: 'absolute', top: '-120px', right: '-80px', width: '520px', height: '520px', borderRadius: '50%', background: 'radial-gradient(circle, rgba(192,244,60,0.12) 0%, transparent 60%)', pointerEvents: 'none' }} />
        <div style={{ position: 'absolute', bottom: '-60px', left: '-100px', width: '420px', height: '420px', borderRadius: '50%', background: 'radial-gradient(circle, rgba(0,191,165,0.15) 0%, transparent 65%)', pointerEvents: 'none' }} />
        <div style={{ position: 'absolute', top: '40%', left: '30%', width: '300px', height: '300px', borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,255,255,0.03) 0%, transparent 70%)', pointerEvents: 'none' }} />

        {/* Top: Logo */}
        <div style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', gap: '18px' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', background: 'rgba(255,255,255,0.95)', borderRadius: '12px', padding: '10px 20px' }}>
            <Image src="/trescon-logo.png" alt="Trescon" width={180} height={44} style={{ height: '44px', width: 'auto', display: 'block' }} />
          </div>
          <div style={{ width: '1px', height: '32px', background: 'rgba(255,255,255,0.25)' }} />
          <div>
            <div style={{ fontSize: '14px', fontWeight: 900, color: '#FFFFFF', letterSpacing: '0.5px' }}>Event Pilot</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px' }}>
              <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: C.lime, animation: 'pulse 2s infinite' }} />
              <span style={{ fontSize: '11px', fontWeight: 800, letterSpacing: '2px', textTransform: 'uppercase', color: 'rgba(255,255,255,0.85)' }}>Live Platform</span>
            </div>
          </div>
        </div>

        {/* Middle: Hero */}
        <div style={{ position: 'relative', zIndex: 1 }}>
          <div style={{ fontSize: '11px', fontWeight: 800, letterSpacing: '3px', textTransform: 'uppercase', color: C.lime, marginBottom: '20px' }}>Event Management Platform</div>
          <h1 style={{ fontSize: '54px', fontWeight: 900, color: '#FFFFFF', lineHeight: 1.06, letterSpacing: '-2.5px', margin: '0 0 24px' }}>
            Manage Events<br />
            <span style={{ color: C.lime }}>Intelligently!</span>
          </h1>
        </div>

        {/* Bottom: offices */}
        <div style={{ position: 'relative', zIndex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {['Dubai', 'Bangalore', 'Mangalore', 'Manipal'].map((city, i) => (
              <span key={city} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'rgba(255,255,255,0.70)' }}>{city}</span>
                {i < 3 && <span style={{ color: C.lime, fontWeight: 900, fontSize: '13px', opacity: 0.6 }}>·</span>}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* ── RIGHT PANEL ── */}
      <div style={{
        background:     'var(--card)',
        display:        'flex',
        flexDirection:  'column',
        alignItems:     'center',
        justifyContent: 'center',
        padding:        '56px 52px',
        borderLeft:     `1px solid ${C.border}`,
      }}>
        <div style={{ width: '100%', maxWidth: '360px' }}>

          {/* Header */}
          <div style={{ marginBottom: '36px' }}>
            <div style={{ width: '48px', height: '48px', background: `linear-gradient(135deg, ${C.teal} 0%, ${C.tealDk} 100%)`, borderRadius: '14px', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '24px' }}>
              <svg width="22" height="22" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            </div>
            <div style={{ fontSize: '12px', fontWeight: 800, letterSpacing: '2.5px', textTransform: 'uppercase', color: C.teal, marginBottom: '10px' }}>Welcome Back</div>
            <h2 style={{ fontSize: '32px', fontWeight: 900, color: C.text, margin: 0, letterSpacing: '-0.5px', lineHeight: 1.1 }}>Sign in to<br />Event Pilot</h2>
          </div>

          {/* SSO error */}
          {ssoError && (
            <div style={{ padding: '12px 16px', background: 'var(--red-light)', border: '1px solid var(--red-border)', borderLeft: '4px solid var(--red)', borderRadius: '10px', fontSize: '13px', color: 'var(--red)', fontWeight: 700, lineHeight: 1.5, marginBottom: '20px' }}>
              {ssoError}
            </div>
          )}

          {/* Microsoft SSO button */}
          <a
            href={`/api/auth/microsoft${nextParam ? '?next=' + encodeURIComponent(nextParam) : ''}`}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px', padding: '14px 20px', borderRadius: '12px', border: `1.5px solid ${C.border}`, background: '#FFFFFF', color: '#0F1923', fontSize: '15px', fontWeight: 700, textDecoration: 'none', cursor: 'pointer', transition: 'border-color 0.2s, box-shadow 0.2s', boxShadow: '0 2px 8px rgba(0,0,0,0.07)', fontFamily: 'inherit', marginBottom: '20px' }}
            onMouseOver={e => { (e.currentTarget as HTMLAnchorElement).style.borderColor = C.teal; (e.currentTarget as HTMLAnchorElement).style.boxShadow = '0 4px 16px rgba(0,137,123,0.18)' }}
            onMouseOut={e => { (e.currentTarget as HTMLAnchorElement).style.borderColor = C.border; (e.currentTarget as HTMLAnchorElement).style.boxShadow = '0 2px 8px rgba(0,0,0,0.07)' }}
          >
            <svg width="20" height="20" viewBox="0 0 21 21" fill="none" xmlns="http://www.w3.org/2000/svg">
              <rect x="1" y="1"   width="9" height="9" fill="#F35325"/>
              <rect x="11" y="1"  width="9" height="9" fill="#81BC06"/>
              <rect x="1" y="11"  width="9" height="9" fill="#05A6F0"/>
              <rect x="11" y="11" width="9" height="9" fill="#FFBA08"/>
            </svg>
            Sign in with Microsoft 365
          </a>

          {/* Sandbox sign-in: only appears in the separate test project */}
          {personas.length > 0 && (
            <div style={{ border: '1.5px dashed var(--amber, var(--border))', borderRadius: '12px', padding: '14px 16px', marginBottom: '20px', background: 'var(--surface)' }}>
              <div style={{ fontSize: '11px', fontWeight: 800, letterSpacing: '2px', textTransform: 'uppercase', color: C.muted, marginBottom: '8px' }}>Test environment — pick a fake person</div>
              <select value={picked} onChange={e => setPicked(e.target.value)} style={{ width: '100%', padding: '10px', borderRadius: '8px', border: `1px solid ${C.border}`, fontSize: '14px', fontFamily: 'inherit', marginBottom: '10px' }}>
                <option value="">Choose a test person…</option>
                {personas.map(p => (
                  <option key={p.id} value={p.id}>{p.name}{p.finance_roles.length ? ` — ${p.finance_roles.join(', ')}` : ''}{p.department ? ` (${p.department})` : ''}</option>
                ))}
              </select>
              <button onClick={sandboxLogin} disabled={!picked} style={{ width: '100%', padding: '10px', borderRadius: '8px', border: 'none', background: C.teal, color: 'var(--card)', fontWeight: 800, fontSize: '14px', cursor: picked ? 'pointer' : 'not-allowed', opacity: picked ? 1 : 0.5, fontFamily: 'inherit' }}>Sign in as this person</button>
            </div>
          )}

          {/* Bottom wordmark */}
          <div style={{ marginTop: '28px', textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
            <div style={{ width: '5px', height: '5px', borderRadius: '50%', background: C.teal, animation: 'pulse 2s infinite' }} />
            <span style={{ fontSize: '12px', fontWeight: 700, color: C.muted, letterSpacing: '1.5px', textTransform: 'uppercase' }}>Event Pilot · Trescon</span>
          </div>
        </div>
      </div>

      <style>{`
        @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:0.4} }
      `}</style>
    </div>
  )
}
