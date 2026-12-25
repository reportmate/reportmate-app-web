/**
 * Role-based authorization helpers.
 *
 * Roles are Entra ID app roles, read from the `roles` claim of the ID token at
 * sign-in (see app/api/auth/[...nextauth]/route.ts). Only the app role whose
 * value is exactly `admin` grants admin rights. Define it under "App roles" on
 * the app registration named by AZURE_AD_CLIENT_ID and assign it to users or
 * groups on the matching enterprise application.
 *
 * Roles are honoured for ROLE_MAX_AGE_SECONDS after sign-in. The session itself
 * is renewed while in use, so without that limit a removed role would last for
 * as long as the browser stayed active. Signing in again reads the roles afresh.
 */

import type { Session } from 'next-auth'
import { getToken, type JWT } from 'next-auth/jwt'
import { NextResponse } from 'next/server'

export const ADMIN_ROLE = 'admin'

export const ROLE_MAX_AGE_SECONDS = 8 * 60 * 60

/**
 * The app roles in a set of ID token claims. Call this only with claims from an
 * ID token whose signature has been verified. Returns no roles unless the token
 * was issued by the configured tenant for the configured client.
 */
export function rolesFromIdToken(
  claims: { tid?: unknown; aud?: unknown; roles?: unknown } | undefined,
  expected: { tenantId: string | undefined; clientId: string | undefined }
): string[] {
  const { tenantId, clientId } = expected
  if (!claims || !tenantId || !clientId) return []
  if (typeof claims.tid !== 'string' || claims.tid.toLowerCase() !== tenantId.toLowerCase()) return []
  if (claims.aud !== clientId) return []
  if (!Array.isArray(claims.roles)) return []
  return claims.roles.filter((role): role is string => typeof role === 'string')
}

/** The token's roles, or none once they are older than ROLE_MAX_AGE_SECONDS. */
export function activeRoles(token: JWT | null): string[] {
  if (!token || !Array.isArray(token.roles) || typeof token.rolesAt !== 'number') return []
  const age = Math.floor(Date.now() / 1000) - token.rolesAt
  return age < ROLE_MAX_AGE_SECONDS ? token.roles : []
}

export function hasRole(roles: string[] | undefined, role: string): boolean {
  return Array.isArray(roles) && roles.includes(role)
}

export function isAdmin(session: Session | null): boolean {
  return hasRole(session?.user?.roles, ADMIN_ROLE)
}

export function tokenIsAdmin(token: JWT | null): boolean {
  return hasRole(activeRoles(token), ADMIN_ROLE)
}

/**
 * Server-side guard for API route handlers. Returns a minimal session built
 * from the JWT on success, or a `NextResponse` with a 401/403 that the caller
 * should return directly.
 *
 *   const guard = await requireAdmin(request)
 *   if (guard instanceof NextResponse) return guard
 *   // ...authorized work...
 */
export async function requireAdmin(request: Request): Promise<Session | NextResponse> {
  const token = await getToken({
    req: request as any,
    secret: process.env.NEXTAUTH_SECRET,
    secureCookie: process.env.NODE_ENV === 'production',
  })

  if (!token) {
    return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 })
  }

  if (!tokenIsAdmin(token)) {
    return NextResponse.json(
      { error: 'Forbidden', detail: `Requires role ${ADMIN_ROLE}` },
      { status: 403 }
    )
  }

  return {
    user: {
      id: token.sub ?? '',
      provider: (token.provider as string) ?? '',
      roles: activeRoles(token),
      tenantId: token.tenantId as string | undefined,
      name: token.name ?? null,
      email: token.email ?? null,
      image: token.picture ?? null,
    },
  } as unknown as Session
}
