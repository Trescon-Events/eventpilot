import { NextRequest, NextResponse } from 'next/server'
import type { TcsSession } from '@/app/lib/access/session'

/*
  Route protection middleware.
  Session is stored in the httpOnly 'tcs_session' cookie as
  base64(JSON).HMAC-SHA256 — see app/lib/access/session.ts's encodeSession()
  for how it's signed. This file used to carry its own inline atob()-only
  decoder (pre-2026-09-04 signing fix), then briefly imported session.ts's
  decodeSession() directly — both were wrong, for different reasons.

  Importing decodeSession() (which uses Node's `crypto` via `require`)
  looked right per Next's own docs ("Proxy defaults to using the Node.js
  runtime" — node_modules/next/dist/docs/.../file-conventions/proxy.md's
  Runtime section) but broke live: this repo's file is still named
  middleware.ts, not proxy.ts, and empirically still bundles under Edge
  constraints regardless of what that doc claims — `require('node:crypto')`
  here throws "Cannot find module 'node:crypto': Unsupported external type
  Url for commonjs reference" (confirmed via a temporary diagnostic header
  on a live deploy, 2026-09-04). session.ts's sign()/verify() silently
  caught that throw and returned null, so every real signed-in session
  looked like "no session" and bounced straight back to /login — a total
  production login outage, twice in one day from two different root causes
  behind the same symptom.

  Fix: verify the HMAC here using Web Crypto (`crypto.subtle`), which is
  the one primitive guaranteed to exist on both Edge and Node runtimes, so
  this doesn't depend on which one actually ends up bundling this file.
  Only the TYPE import above comes from session.ts (erased at compile
  time, no runtime module load) — the signing/verification LOGIC is
  deliberately duplicated below rather than shared, so a future "helpful"
  consolidation back into one shared crypto import doesn't silently
  reintroduce this exact bug. If session.ts's signing scheme ever changes,
  both copies need updating together.

  Route rules:
  - /login, /join, /api/login, /api/join, static assets → public
  - /admin/*  → requires adm === true
  - /hr/*     → requires adm === true OR dept === 'HR'
  - Everything else → requires any valid session
*/

const PUBLIC_PREFIXES = [
  '/login',
  '/join',
  '/api/join',
  '/api/public',
  '/api/domain-lookup',
  '/api/verify-staff',    // used by /profile setup flow (no session at that point)
  '/api/task-profiles',           // used by /profile setup flow (no session at that point)
  '/api/admin/setup-pilots',     // one-time setup, auth checked inside via x-setup-key header
  '/api/admin/pilots',            // create/backfill pilot projects, auth checked inside (session or x-setup-key)
  '/api/build-requests',         // build requests API, auth checked inside (session or x-setup-key)
  '/api/worker-callback',        // SmartExcel Python worker callback, auth checked inside via bearer token
  '/profile',             // AIRS assessment — staff arrive here before they have a session
  '/events',              // public event websites
  '/public',              // public stakeholder onboarding forms (SAE) — no session, external submitters
  '/vendor-portal',       // external licence vendors (Operations Hub). NOT staff-authenticated: every route under here (pages AND /vendor-portal/api/*) checks its own separate vendor session (app/lib/ops/vendor-auth). The vendor cookie is Path-scoped to this prefix, so it is never sent to any other route.
  '/welcome',
  '/_next',
  '/favicon',
]

const PUBLIC_FILE_EXTENSIONS = /\.(png|jpg|jpeg|svg|webp|webm|mp4|ico|ttf|woff|woff2)$/

function base64UrlToBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/')
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

let hmacKeyPromise: Promise<CryptoKey> | null = null
function getHmacKey(secret: string): Promise<CryptoKey> {
  // Cached across invocations within the same isolate — importKey isn't
  // free, and the secret never changes at runtime.
  if (!hmacKeyPromise) {
    hmacKeyPromise = crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  }
  return hmacKeyPromise
}

// Web Crypto verification of the same base64(JSON).HMAC-SHA256 format
// session.ts's encodeSession() produces — see this file's top comment for
// why this is a deliberate duplicate, not a shared import.
async function decodeSessionCookie(raw: string | undefined): Promise<TcsSession | null> {
  if (!raw) return null
  const dot = raw.lastIndexOf('.')
  if (dot === -1) return null
  const payloadB64 = raw.slice(0, dot)
  const providedSig = raw.slice(dot + 1)
  const secret = process.env.SESSION_SECRET
  if (!secret) return null
  try {
    const key = await getHmacKey(secret)
    const valid = await crypto.subtle.verify('HMAC', key, base64UrlToBytes(providedSig), new TextEncoder().encode(payloadB64))
    if (!valid) return null
    const session = JSON.parse(atob(payloadB64))
    return session?.sid ? session : null
  } catch {
    return null
  }
}

// ── Custom domain → event slug rewriting ─────────────────────────────────
const PLATFORM_HOSTS = [
  'eventpilot.tresconglobal.com',
  'taos-discovery.vercel.app',
  'eventpilot-former-developer.vercel.app',
  'localhost',
  '127.0.0.1',
]

// DocuHub's permanent-link domains — fixed platform hostnames (not
// per-tenant custom domains), so they're handled separately from
// resolveCustomDomain() below and checked first. Two domains, not one:
// docuhub.tresconglobal.com serves internal-visibility documents (needs the
// tcs_session cookie, which only works within the tresconglobal.com family),
// while docs.tresconevents.com serves public documents on a separate domain
// Trescon owns, kept apart from the main platform domain by design. Both
// rewrite to the same resolve route, which itself decides public vs internal
// per-document regardless of which host was hit.
const DOCUHUB_HOSTS = ['docuhub.tresconglobal.com', 'docs.tresconevents.com']

async function resolveCustomDomain(host: string, req: NextRequest): Promise<NextResponse | null> {
  // Strip port
  const cleanHost = host.split(':')[0]
  // Only intercept if not a platform host
  if (PLATFORM_HOSTS.some(h => cleanHost === h || cleanHost.endsWith(`.${h}`))) return null
  // Lookup slug for this domain
  try {
    const lookupUrl = new URL(`/api/domain-lookup?host=${encodeURIComponent(cleanHost)}`, req.nextUrl.origin)
    const res = await fetch(lookupUrl.toString(), { next: { revalidate: 60 } })
    if (!res.ok) return null
    const { slug } = await res.json()
    if (!slug) return null
    // Rewrite: custom domain root → /events/{slug}, and subpaths too
    const url = req.nextUrl.clone()
    const subPath = url.pathname === '/' ? '' : url.pathname
    url.pathname = `/events/${slug}${subPath}`
    return NextResponse.rewrite(url)
  } catch {
    return null
  }
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  // ── Custom domain rewriting (must run before auth) ──
  const host = req.headers.get('host') ?? ''

  // DocuHub host detection uses x-original-host, NOT the raw Host header.
  // The eventpilot-proxy Worker (infra/eventpilot-proxy/proxy-worker.js)
  // rewrites Host to the fixed Railway target for every request regardless
  // of which public hostname was used, and Railway's own edge separately
  // overwrites the standard x-forwarded-host header too (confirmed via a
  // live header-inspection test) — so a custom header the Worker sets
  // (added 2026-07-08) is the only reliable signal for which of
  // eventpilot.tresconglobal.com / docuhub.tresconglobal.com / docs.tresconevents.com was hit.
  const originalHost = (req.headers.get('x-original-host') ?? host).split(':')[0]

  if (DOCUHUB_HOSTS.includes(originalHost)) {
    const url = req.nextUrl.clone()
    url.pathname = `/api/docuhub/resolve${url.pathname}`
    return NextResponse.rewrite(url)
  }

  const domainRewrite = await resolveCustomDomain(host, req)
  if (domainRewrite) return domainRewrite

  // ── Legacy path redirects (KB/DocuHub/Assistant moved under
  // /admin/toolkit/*, 15 Jul 2026) ──
  // Old bookmarks/emails linking to /knowledge or /docuhub should keep
  // working rather than 404 — redirect to the new nested, tool_grant-gated
  // locations instead of leaving a stub page file behind at the old path.
  // Checked most-specific-first: /knowledge/assistant now lives as its own
  // separate tool, not nested under knowledge-base.
  if (pathname === '/knowledge/assistant' || pathname.startsWith('/knowledge/assistant/')) {
    const url = req.nextUrl.clone()
    url.pathname = '/admin/toolkit/knowledge-assistant' + pathname.slice('/knowledge/assistant'.length)
    return NextResponse.redirect(url)
  }
  if (pathname === '/knowledge' || pathname.startsWith('/knowledge/')) {
    const url = req.nextUrl.clone()
    url.pathname = '/admin/toolkit/knowledge-base' + pathname.slice('/knowledge'.length)
    return NextResponse.redirect(url)
  }
  if (pathname === '/docuhub' || pathname.startsWith('/docuhub/')) {
    const url = req.nextUrl.clone()
    url.pathname = '/admin/toolkit/docuhub' + pathname.slice('/docuhub'.length)
    return NextResponse.redirect(url)
  }

  // Allow static assets and public file extensions
  if (PUBLIC_FILE_EXTENSIONS.test(pathname)) return NextResponse.next()

  // Allow public routes
  if (PUBLIC_PREFIXES.some(p => pathname === p || pathname.startsWith(p + '/'))) {
    return NextResponse.next()
  }

  // Allow public API routes that don't need auth
  if (
    pathname.startsWith('/api/auth/') ||   // covers session, logout, microsoft SSO, callback
    pathname.startsWith('/api/platform-docs') ||
    // 2026-09-25: staff-portal-sync, hr/attendance/sync, admin/set-password, admin/set-job-level, admin/tool-permissions and the
    // seed-* routes were REMOVED from this list. They used to bypass the session check and rely on a shared admin code (or an
    // unsigned cookie); they now require a verified session both here and inside the route.
    pathname.startsWith('/api/cron/') ||
    pathname.startsWith('/api/webhooks/') ||  // external callers, auth checked inside via bearer token (e.g. GitHub Actions)
    pathname === '/api/kb/intel/run' ||  // cron-job.org calls this with no session cookie; auth checked inside via bearer token or admin_staff_id. NOT startsWith — that would also match /api/kb/intel/runs (the run-history GET) and make it public.
    pathname.startsWith('/api/docuhub/resolve') ||  // public permanent-link resolver; visibility (public/internal) is checked inside the route itself, not here
    // SAE approval review: reachable via a signed approval_token with no
    // EventPilot session (external approvers). Auth is checked inside the
    // route via the token, not here. Scoped tightly with a regex so this
    // doesn't accidentally open up the rest of the announcements tree. The
    // review PAGE itself lives under /public/announcement-review (already
    // covered by the PUBLIC_PREFIXES '/public' rule above) — it used to
    // live under /admin/events/[id]/announcements/.../review with its own
    // regex exemption here, but that admin-nested layout does its own
    // unconditional session redirect with no awareness of this exemption,
    // so a real external reviewer always got bounced to /login regardless
    // (found live 2026-08-27). Moved rather than patched.
    /^\/api\/events\/stakeholders\/announcements\/[^/]+\/approve$/.test(pathname) ||
    /^\/api\/events\/stakeholders\/announcements\/[^/]+\/review-data$/.test(pathname)
  ) {
    return NextResponse.next()
  }

  // Content Guidelines API (2026-09-16): the validate route now also
  // accepts an external `Authorization: Bearer ep_cg_<token>` call with no
  // EventPilot session (see app/lib/content/guideline-tokens.ts) — only
  // skip the session gate when that header is actually present, so the
  // route's original cookie-based calling convention (Content Check page,
  // umbrella workspace page) still requires a real session exactly as
  // before. The route itself rejects a missing/invalid/revoked token.
  if (pathname === '/api/events/stakeholders/content/validate' && req.headers.get('authorization')?.startsWith('Bearer ')) {
    return NextResponse.next()
  }

  const session = await decodeSessionCookie(req.cookies.get('tcs_session')?.value)

  // No session → redirect to login
  if (!session) {
    const loginUrl = req.nextUrl.clone()
    loginUrl.pathname = '/login'
    loginUrl.search = `?next=${encodeURIComponent(pathname + req.nextUrl.search)}`
    return NextResponse.redirect(loginUrl)
  }

  // Tool routes: auth-only — page/layout handles the tool_grants check
  const isToolRoute =
    pathname.startsWith('/admin/toolkit') ||
    pathname.startsWith('/admin/bespoke') ||
    pathname.startsWith('/admin/commercial') ||
    // 2026-12-30: Credits. Sign-in only here; app/admin/credits/layout.tsx and its API check for a Smart Data admin, the DRT lead or the backup manager.
    pathname.startsWith('/admin/credits') ||
    pathname.startsWith('/admin/task-manager') ||
    // 2026-09-01: Khalifa gets view-only status on his own PRs here — the
    // real allowlist (Madhu decide, Khalifa view-only, everyone else
    // forbidden) lives in app/lib/github/dev-approvals-access.ts and is
    // enforced by the API routes, not this middleware.
    pathname.startsWith('/admin/dev-approvals') ||
    // 2026-10-31: EVERY page under an event workspace is sign-in-only here, except the few that are admin-only below. The real check is each page's own layout (a tool's permission,
    // else the workspace layout's hasAnyEventAccess). This used to be a hand-kept list of page names, and every page missing from it (agenda, press-releases, showcall…) bounced
    // non-admins to /no-access?tool=admin, where a click on "Request access" emailed an admin request. New pages no longer need adding to a list.
    (/^\/admin\/events\/[^/]+(\/|$)/.test(pathname) && !/^\/admin\/events\/[^/]+\/(access|integrations|settings|content-check)(\/|$)/.test(pathname)) ||
    // 2026-09-25: umbrella-level Operations (licence processing for a whole umbrella, e.g. DFFW). Auth-only here; app/admin/umbrellas/[id]/operations/layout.tsx does the real check.
    // 2026-12-18: Marketing (Email Senders) — auth-only here; app/admin/marketing/email-senders/layout.tsx and every /api/marketing/email-senders route check the module_access tier (user/admin) or platform admin.
    pathname.startsWith('/admin/marketing') ||
    pathname.startsWith('/admin/email-templates') ||
    // 2026-12-30: Websites — auth-only here; app/admin/websites/[id]/layout.tsx and every website-admin route check admin, this site's approver, or module_access 'website-admin'. The list shows only sites the person may open.
    /^\/admin\/websites(\/|$)/.test(pathname) ||
    /^\/admin\/umbrellas\/[^/]+\/operations(\/|$)/.test(pathname) ||
    // The umbrella's own URL is reachable by any signed-in person too, so an Operations user can enter its workspace: app/admin/umbrellas/[id]/page.tsx sends non-admins on to /operations, and the layout refuses anyone with neither admin nor ops.view.
    /^\/admin\/umbrellas\/[^/]+\/?$/.test(pathname) ||
    // 2026-10-17: Reference Documents — auth-only here; the page re-checks admin or sae.messaging.umbrella_manage on that umbrella, and every write re-checks it too.
    /^\/admin\/umbrellas\/[^/]+\/reference-docs\/?$/.test(pathname)

  // /admin/* → admin only
  if (pathname.startsWith('/admin') && !isToolRoute) {
    if (!session.adm) {
      const dest = req.nextUrl.clone()
      dest.pathname = '/no-access'
      dest.search = `?tool=admin&from=${encodeURIComponent(pathname)}`
      return NextResponse.redirect(dest)
    }
  }

  // /my-hr, /timesheets → accessible to ALL authenticated users
  if (pathname.startsWith('/my-hr') || pathname.startsWith('/timesheets')) {
    return NextResponse.next()
  }

  // /finance/* → every signed-in STAFF member (anyone can raise a payment request: "My requests"). Vendor and agency
  // logins are not staff and stay out. Everything beyond that is checked per role, on the server, by
  // app/lib/finance-portal/access.ts in each page layout and API route — this Edge middleware cannot query the
  // database, so it never decides who may approve, pay or see other people's requests.
  // (Salary and payroll are NOT here any more: they moved to /hr/salary and /hr/payroll, Board only.)
  if (pathname.startsWith('/finance')) {
    if (session.vt) {
      const dest = req.nextUrl.clone()
      dest.pathname = '/no-access'
      dest.search = `?tool=finance&from=${encodeURIComponent(pathname)}`
      return NextResponse.redirect(dest)
    }
    return NextResponse.next()
  }

  // /hr/salary and /hr/payroll → who may open them (Board + people the Board adds) lives in the database, which
  // this Edge middleware cannot query. The signed-in check above has already run; the real check is in
  // app/hr/salary/layout.tsx, app/hr/payroll/layout.tsx and every salary API (app/lib/finance/auth.ts).
  // Returning here ALSO skips the general /hr rule below, so HR-department staff get no special entry.
  if (pathname.startsWith('/hr/salary') || pathname.startsWith('/hr/payroll')) {
    return NextResponse.next()
  }

  // /hr/* → admin, HR access role, or HR department
  if (pathname.startsWith('/hr')) {
    const isHR = session.adm || (session.roles ?? []).includes('hr') || session.dept === 'HR'
    if (!isHR) {
      const dest = req.nextUrl.clone()
      dest.pathname = '/no-access'
      dest.search = `?tool=hr&from=${encodeURIComponent(pathname)}`
      return NextResponse.redirect(dest)
    }
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image).*)',
  ],
}
