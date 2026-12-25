import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { getToken } from 'next-auth/jwt'
import { getInternalApiHeaders } from '@/lib/api-auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * The API's change stream, passed through. The session gate in middleware.ts
 * fronts this route and the internal secret authenticates the proxy hop.
 */
export async function GET(request: NextRequest) {
  const apiBaseUrl = process.env.API_BASE_URL
  if (!apiBaseUrl) {
    return NextResponse.json({ error: 'API_BASE_URL not configured' }, { status: 500 })
  }

  const headers = getInternalApiHeaders()
  headers['Accept'] = 'text/event-stream'
  const viewer = await viewerId(request)
  // Everybody shares the web app's secret, so the API is told who is watching
  // in order to limit streams per person. A digest: it needs no name.
  if (viewer) headers['X-Stream-Viewer'] = viewer

  let upstream: Response
  try {
    upstream = await fetch(`${apiBaseUrl}/api/v1/events/stream`, {
      headers,
      cache: 'no-store',
      // Closes the upstream connection when the browser leaves.
      signal: request.signal,
    })
  } catch (error) {
    console.error('[EVENT STREAM PROXY] failed:', error)
    return NextResponse.json({ error: 'Stream unavailable' }, { status: 502 })
  }

  if (!upstream.ok || !upstream.body) {
    await upstream.body?.cancel()
    const retryAfter = upstream.headers.get('retry-after')
    return NextResponse.json(
      { error: 'Stream unavailable' },
      { status: upstream.status, headers: retryAfter ? { 'Retry-After': retryAfter } : undefined },
    )
  }

  return new Response(upstream.body, {
    headers: {
      'Content-Type': 'text/event-stream',
      // no-transform keeps Next's own compression, and proxies', from
      // buffering the stream.
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  })
}

async function viewerId(request: NextRequest): Promise<string | null> {
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) return null
  const token = await getToken({ req: request, secret, secureCookie: process.env.NODE_ENV === 'production' })
  const who = token?.email || token?.sub
  return who ? createHash('sha256').update(who).digest('hex').slice(0, 32) : null
}
