/**
 * The signed-in person's own API token, for calls the API must authorise as
 * them: admin and settings writes.
 *
 * On when AZURE_AD_API_SCOPE names a scope exposed by the API's app
 * registration. The access and refresh tokens stay in the encrypted session
 * cookie and are never put in the session the browser can read.
 *
 * Server only.
 */

import { createHash } from 'crypto'
import { getToken, type JWT } from 'next-auth/jwt'
import { NextResponse } from 'next/server'
import { getInternalApiHeaders } from './api-auth'

export function apiScope(): string | undefined {
  return process.env.AZURE_AD_API_SCOPE?.trim() || undefined
}

/** Seconds of life an access token needs to still be worth sending. */
const MARGIN_SECONDS = 60

export interface ApiTokens {
  apiAccessToken: string
  apiRefreshToken?: string
  apiExpiresAt: number
}

// Route handlers cannot rewrite the session cookie, so a refreshed token is kept
// here until the cookie's own copy is renewed by the session endpoint.
const refreshed = new Map<string, ApiTokens>()

const now = () => Math.floor(Date.now() / 1000)
const usable = (expiresAt: unknown) => typeof expiresAt === 'number' && expiresAt > now() + MARGIN_SECONDS

/** A current access token for this session, or null when it cannot be had. */
export async function currentApiTokens(token: JWT): Promise<ApiTokens | null> {
  const { apiAccessToken, apiRefreshToken, apiExpiresAt } = token
  if (apiAccessToken && usable(apiExpiresAt)) {
    return { apiAccessToken, apiRefreshToken, apiExpiresAt: apiExpiresAt as number }
  }

  const scope = apiScope()
  const { AZURE_AD_TENANT_ID, AZURE_AD_CLIENT_ID, AZURE_AD_CLIENT_SECRET } = process.env
  if (!scope || !apiRefreshToken || !AZURE_AD_TENANT_ID || !AZURE_AD_CLIENT_ID || !AZURE_AD_CLIENT_SECRET) {
    return null
  }

  const key = createHash('sha256').update(apiRefreshToken).digest('hex')
  const cached = refreshed.get(key)
  if (cached && usable(cached.apiExpiresAt)) return cached

  try {
    const response = await fetch(
      `https://login.microsoftonline.com/${encodeURIComponent(AZURE_AD_TENANT_ID)}/oauth2/v2.0/token`,
      {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: AZURE_AD_CLIENT_ID,
          client_secret: AZURE_AD_CLIENT_SECRET,
          refresh_token: apiRefreshToken,
          scope: `${scope} offline_access`,
        }),
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      }
    )
    const data = await response.json()
    if (!response.ok || typeof data.access_token !== 'string') {
      console.error('[API-TOKEN] Refresh refused:', response.status, data?.error)
      return null
    }
    const next: ApiTokens = {
      apiAccessToken: data.access_token,
      apiRefreshToken: data.refresh_token ?? apiRefreshToken,
      apiExpiresAt: now() + Number(data.expires_in ?? 0),
    }
    refreshed.forEach((value, k) => {
      if (!usable(value.apiExpiresAt)) refreshed.delete(k)
    })
    refreshed.set(key, next)
    return next
  } catch (error) {
    console.error('[API-TOKEN] Refresh failed:', error instanceof Error ? error.message : String(error))
    return null
  }
}

/**
 * Headers for a call the API should authorise as the signed-in person. Call it
 * after requireAdmin.
 *
 * Sends their token alone when there is one. A session without one (the feature
 * is off, or the person signed in before it was turned on) uses the service
 * credential, which the API can be told to refuse. A session whose token cannot
 * be renewed gets a 401 rather than that fallback.
 */
export async function getUserApiHeaders(request: Request): Promise<Record<string, string> | NextResponse> {
  const headers = getInternalApiHeaders()
  const token = await getToken({
    req: request as any,
    secret: process.env.NEXTAUTH_SECRET,
    secureCookie: process.env.NODE_ENV === 'production',
  })

  if (apiScope() && (token?.apiAccessToken || token?.apiRefreshToken)) {
    const tokens = await currentApiTokens(token)
    if (!tokens) {
      return NextResponse.json(
        { error: 'Your sign-in has expired. Sign out and sign in again.' },
        { status: 401 }
      )
    }
    delete headers['X-Internal-Secret']
    delete headers['X-API-Key']
    delete headers['X-API-PASSPHRASE']
    headers.Authorization = `Bearer ${tokens.apiAccessToken}`
    return headers
  }

  if (process.env.API_INTERNAL_SECRET) {
    delete headers['X-API-Key']
    headers['X-Internal-Secret'] = process.env.API_INTERNAL_SECRET
  }
  if (token?.email) headers['X-Updated-By'] = token.email
  return headers
}
