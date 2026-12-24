import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { getToken } from 'next-auth/jwt'
import { isDemoMode } from './src/lib/demo-mode'
import { viewerMayRead, matchKioskToken, issueKioskSession, endKioskSession, kioskCookieName, KIOSK_ROLE } from './src/lib/kiosk/tokens'

// Define routes that should not trigger auto-redirect
const publicRoutes = [
  '/api/auth',          // NextAuth authentication endpoints
  '/kiosk',             // Kiosk token exchange (validates its own token)
  '/open',              // Native-app handoff: tries reportmate:// then falls back to the page
  '/api/transmission',  // Device data transmission endpoint (client authentication via passphrase)
  '/api/healthz',       // Health check endpoint for Front Door
  '/api/health',        // Alternative health check endpoint
  '/api/version',       // Build/version metadata endpoint for status widgets
  '/auth',
  '/_next',
  '/favicon',              // favicon.ico + favicon-16x16/32x32/48x48.png
  '/public',
  '/manifest.json',
  '/browserconfig.xml',
  '/.well-known',
  '/robots.txt',
  '/reportmate-logo.png',  // ReportMate logo file
  '/icon-',                // PWA manifest icons (icon-192x192.png etc)
  '/apple-touch-icon',     // iOS home-screen icons
  '/mask-icon.svg',
  '/theme-init.js',        // Theme initialization script
  '/sw.js',                // PWA service worker (must be reachable before auth)
  '/offline.html',         // PWA offline fallback (served from SW cache)
  '/swe-worker'            // Serwist worker chunks (swe-worker-*.js)
]

function isPublicRoute(pathname: string): boolean {
  return publicRoutes.some(route => pathname.startsWith(route))
}

// Simple identifier type detection
function identifyDeviceIdentifierType(identifier: string): 'uuid' | 'assetTag' | 'serialNumber' | 'deviceName' | 'hostname' {
  // UUID pattern: 8-4-4-4-12 hexadecimal characters
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  
  if (uuidPattern.test(identifier)) {
    return 'uuid'
  }
  
  // If it contains spaces, it's probably a device name
  if (identifier.includes(' ')) {
    return 'deviceName'
  }
  
  // Asset tag pattern: a letter followed by digits (e.g. DUMMY36, ASSET-000)
  const assetTagPattern = /^[A-Z]\d+$/i
  if (assetTagPattern.test(identifier)) {
    return 'assetTag'
  }
  
  // Hostname pattern: contains dots or dashes typical of hostnames (e.g., device.domain.com, device-name)
  const hostnamePattern = /^[a-zA-Z0-9]([a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?)*$/
  if (hostnamePattern.test(identifier) && (identifier.includes('.') || identifier.includes('-'))) {
    return 'hostname'
  }
  
  // Everything else is assumed to be a serial number
  return 'serialNumber'
}

// Device resolution for middleware - direct API call, no Next.js dependency
async function resolveDeviceInMiddleware(identifier: string, _request: NextRequest): Promise<string | null> {
  const identifierType = identifyDeviceIdentifierType(identifier)
  
  // Only resolve asset tags, device names, and hostnames - not UUIDs or serial numbers
  if (identifierType === 'serialNumber' || identifierType === 'uuid') {
    return null
  }
  
  try {
    // Get the API base URL from environment
    const apiBaseUrl = process.env.API_BASE_URL
    if (!apiBaseUrl) {
      return null
    }
    
    // Build authentication headers
    const headers: Record<string, string> = {
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache',
      'User-Agent': 'ReportMate-Middleware/1.0'
    }
    
    // Priority 1: Internal secret for container-to-container authentication (production)
    if (process.env.API_INTERNAL_SECRET) {
      headers['X-Internal-Secret'] = process.env.API_INTERNAL_SECRET
    }
    // Priority 2: Passphrase authentication (local development fallback)
    else if (process.env.REPORTMATE_PASSPHRASE) {
      headers['X-API-PASSPHRASE'] = process.env.REPORTMATE_PASSPHRASE
    }
    
    // Fetch devices directly from the Azure Function API (not the Next.js API)
    const response = await fetch(`${apiBaseUrl}/api/v1/devices`, {
      headers
    })
    
    if (!response.ok) {
      console.error('[MIDDLEWARE] Failed to fetch devices from API:', response.status)
      return null
    }
    
    const data = await response.json()
    
    // Handle both response formats: {devices: [...]} or just [...]
    const devices = Array.isArray(data) ? data : data.devices
    
    if (!Array.isArray(devices)) {
      console.error('[MIDDLEWARE] Invalid devices response format:', typeof data)
      return null
    }
    
    // Try asset tag matches first (most common case for the reported issue)
    let device = devices.find((d: any) => d.assetTag === identifier)
    if (device && device.serialNumber) {
      return device.serialNumber
    }
    
    // Check for asset tag in inventory modules  
    device = devices.find((d: any) => d.inventory?.assetTag === identifier)
    if (device && device.serialNumber) {
      return device.serialNumber
    }
    
    // Check device names
    device = devices.find((d: any) => 
      d.name === identifier || 
      d.inventory?.deviceName === identifier ||
      d.inventory?.device_name === identifier ||
      d.inventory?.computerName === identifier ||
      d.inventory?.computer_name === identifier
    )
    if (device && device.serialNumber) {
      return device.serialNumber
    }
    
    // Check hostnames in network modules
    device = devices.find((d: any) => 
      d.network?.hostname === identifier ||
      d.network?.host_name === identifier ||
      d.system?.hostname === identifier ||
      d.system?.host_name === identifier
    )
    if (device && device.serialNumber) {
      return device.serialNumber
    }
    
    return null
    
  } catch (error) {
    console.error('[MIDDLEWARE] Error resolving device identifier:', error)
    return null
  }
}

export default async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  const hostname = request.nextUrl.hostname
  
  // Force correct base URL for callbacks in production
  const getCorrectUrl = (originalUrl: string): string => {
    const configuredBase = process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_SITE_URL
    if (process.env.NODE_ENV === 'production' && configuredBase) {
      return originalUrl.replace(/(https?:\/\/)[^\/]+/, configuredBase)
    }
    return originalUrl
  }
  
  // A device page opened by asset tag or name redirects to its serial. Only
  // for requests already let in: the answer says which devices exist.
  const proceed = async (): Promise<NextResponse> => {
    const match = pathname.match(/^\/device\/([^\/]+)/)
    if (!match) return NextResponse.next()
    let identifier: string
    try {
      identifier = decodeURIComponent(match[1])
    } catch {
      return NextResponse.next()
    }
    const serial = await resolveDeviceInMiddleware(identifier, request)
    if (!serial || serial === identifier) return NextResponse.next()
    const url = new URL(getCorrectUrl(request.url))
    url.pathname = `/device/${encodeURIComponent(serial)}`
    return NextResponse.redirect(url)
  }

  // STRICT LOCALHOST BYPASS - ONLY FOR ACTUAL LOCAL DEVELOPMENT
  const isActualLocalhost = (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0') && process.env.NODE_ENV === 'development'
  
  if (isActualLocalhost) {
    return proceed()
  }
  
  // DEMO MODE BYPASS - Skip auth for demo environment
  if (isDemoMode()) {
    return proceed()
  }
  
  // Don't redirect public routes
  if (isPublicRoute(pathname)) {
    return NextResponse.next()
  }
  
  // PRODUCTION: Check if user has valid session
  
  try {
    const token = await getToken({ 
      req: request, 
      secret: process.env.NEXTAUTH_SECRET,
      secureCookie: process.env.NODE_ENV === 'production'
    })
    
    if (token) {
      // A kiosk viewer holds a long-lived session that may only read: GET/HEAD
      // on the report pages and their APIs. Anything else is refused outright
      // rather than redirected, so a screen never lands on the sign-in page.
      if ((token as { role?: string }).role === KIOSK_ROLE) {
        // The session outlives its token: check the pinned token is still
        // listed, so removing it from KIOSK_TOKENS ends that screen's session.
        const secure = process.env.NODE_ENV === 'production'
        if (!matchKioskToken(request.cookies.get(kioskCookieName(secure))?.value)) {
          const base = process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin
          const refused = pathname.startsWith('/api/')
            ? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
            : NextResponse.redirect(new URL('/auth/signin', base))
          // Cleared, or the sign-in page would see a session and send it back.
          endKioskSession(refused, secure)
          return refused
        }
        const readMethod = request.method === 'GET' || request.method === 'HEAD'
        if (!readMethod || !viewerMayRead(pathname)) {
          if (pathname.startsWith('/api/')) {
            return NextResponse.json({ error: 'Forbidden', details: 'Kiosk sessions are read-only' }, { status: 403 })
          }
          return NextResponse.redirect(new URL('/events', process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin))
        }
      }
      return await proceed()
    }

    // No live session, but a kiosk cookie: NextAuth re-issues session JWTs
    // with its 24h maxAge, so a wall display's session lapses daily. While
    // the pinned token is still listed, mint a fresh viewer session in place
    // and carry on, under the same read-only rules.
    const secure = process.env.NODE_ENV === 'production'
    const kioskToken = request.cookies.get(kioskCookieName(secure))?.value
    const kioskLabel = matchKioskToken(kioskToken)
    if (kioskLabel && kioskToken && process.env.NEXTAUTH_SECRET) {
      const readMethod = request.method === 'GET' || request.method === 'HEAD'
      if (!readMethod || !viewerMayRead(pathname)) {
        if (pathname.startsWith('/api/')) {
          return NextResponse.json({ error: 'Forbidden', details: 'Kiosk sessions are read-only' }, { status: 403 })
        }
        return NextResponse.redirect(new URL('/events', process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin))
      }
      const response = await proceed()
      await issueKioskSession(response, { label: kioskLabel, token: kioskToken, secret: process.env.NEXTAUTH_SECRET, secure })
      return response
    }

    // API routes answer with JSON 401 rather than an HTML redirect: fetch()
    // callers with an expired session need a parseable error, and BFF data
    // routes must not be reachable anonymously — the X-Internal-Secret on the
    // upstream hop authenticates the proxy to FastAPI, not the user.
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const correctBaseUrl = process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin
    const correctUrl = request.url.replace(/(https?:\/\/)[^\/]+/, correctBaseUrl)
    const callbackUrl = encodeURIComponent(correctUrl)
    // Redirect directly to signin without error parameters
    return NextResponse.redirect(
      new URL(`/auth/signin?callbackUrl=${callbackUrl}`, correctBaseUrl)
    )
  } catch (error) {
    console.error('[MIDDLEWARE] Error checking session:', error)
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    // If there's an error checking the session, redirect to sign in without error parameters
    const correctBaseUrl = process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin
    const correctUrl = request.url.replace(/(https?:\/\/)[^\/]+/, correctBaseUrl)
    const callbackUrl = encodeURIComponent(correctUrl)
    return NextResponse.redirect(
      new URL(`/auth/signin?callbackUrl=${callbackUrl}`, correctBaseUrl)
    )
  }
}

export const config = {
  matcher: [
    /*
     * Match all request paths to enforce authentication everywhere
     * except for static assets, authentication endpoints, health endpoints,
     * and internal API routes (which handle their own authentication)
     */
    '/((?!_next/static|_next/image|favicon|sw.js|offline.html|swe-worker|manifest.json|robots.txt|browserconfig.xml|icon-|apple-touch-icon|mask-icon.svg|reportmate-logo.png|theme-init.js|api/auth|api/healthz|api/health|api/transmission|api/version).*)',
  ],
}
