/** @jest-environment node */

import { readdirSync } from 'fs'
import { join } from 'path'
import NextAuth, { type NextAuthOptions } from 'next-auth'
import { encode, decode, type JWT } from 'next-auth/jwt'
import { NextRequest, NextResponse } from 'next/server'

import { ROLE_MAX_AGE_SECONDS } from '../../../lib/auth-roles'
import { DELETE as deleteDevice } from '../../../app/api/admin/device/[deviceId]/route'
import { POST as archive } from '../../../app/api/admin/device/[deviceId]/archive/route'
import { POST as unarchive } from '../../../app/api/admin/device/[deviceId]/unarchive/route'
import { POST as bulkDelete } from '../../../app/api/admin/devices/bulk-delete/route'
import { DELETE as clearErrors } from '../../../app/api/admin/installs/clear-errors/route'
import { PUT as saveSettings } from '../../../app/api/settings/route'
import { GET as discover } from '../../../app/api/settings/inventory/discover/route'
import '../../../app/api/auth/[...nextauth]/route'

jest.mock('next-auth', () => ({ __esModule: true, default: jest.fn(() => jest.fn()) }))

const TENANT = '11111111-1111-1111-1111-111111111111'
const CLIENT = '22222222-2222-2222-2222-222222222222'
const SECRET = 'test-secret-test-secret-test-secret'

const options = jest.mocked(NextAuth).mock.calls[0][0] as unknown as NextAuthOptions
const callbacks = options.callbacks!

const claims = (extra: Record<string, unknown> = {}) =>
  ({ sub: 'person', tid: TENANT, aud: CLIENT, ...extra })

async function signIn(profile: Record<string, unknown>, provider = 'azure-ad'): Promise<JWT> {
  return callbacks.jwt!({
    token: { sub: 'person', email: 'person@example.com' },
    user: { id: 'person' },
    account: { provider, type: 'oauth', providerAccountId: 'person' },
    profile,
  })
}

async function sessionFor(token: JWT) {
  return callbacks.session!({
    session: { user: { email: token.email }, expires: '' },
    token,
  } as never) as unknown as Promise<{ user: { roles: string[]; tenantId?: string; provider: string } }>
}

type Handler = (request: NextRequest) => Promise<Response>
const params = { params: Promise.resolve({ deviceId: 'device-1' }) }

const routes: Array<[string, string, Handler]> = [
  ['admin/device/[deviceId]', 'DELETE', r => deleteDevice(r, params)],
  ['admin/device/[deviceId]/archive', 'POST', r => archive(r, params)],
  ['admin/device/[deviceId]/unarchive', 'POST', r => unarchive(r, params)],
  ['admin/devices/bulk-delete', 'POST', r => bulkDelete(r)],
  ['admin/installs/clear-errors', 'DELETE', r => clearErrors(r)],
  ['settings', 'PUT', r => saveSettings(r)],
  ['settings/inventory/discover', 'GET', r => discover(r)],
]

async function call(handler: Handler, method: string, token?: JWT, query = '') {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) {
    headers.cookie = `next-auth.session-token=${await encode({ token, secret: SECRET })}`
  }
  return handler(new NextRequest(`https://reports.example/api/x${query}`, {
    method,
    headers,
    body: method === 'GET' ? undefined : JSON.stringify({ serialNumbers: ['device-1'], roles: ['admin'] }),
  }))
}

const originalEnv = process.env
let upstream: jest.Mock

beforeEach(() => {
  process.env = {
    ...originalEnv,
    AZURE_AD_TENANT_ID: TENANT,
    AZURE_AD_CLIENT_ID: CLIENT,
    NEXTAUTH_SECRET: SECRET,
    API_BASE_URL: 'https://api.example',
    API_INTERNAL_SECRET: 'internal',
  }
  upstream = jest.fn(async () => NextResponse.json({ ok: true }))
  global.fetch = upstream
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  process.env = originalEnv
  jest.useRealTimers()
  jest.restoreAllMocks()
})

it('reads claims from the verified ID token rather than userinfo', () => {
  const provider = options.providers[0] as unknown as { options: { idToken?: boolean } }
  expect(provider.options.idToken).toBe(true)
})

it('covers every route under app/api/admin', () => {
  const root = join(__dirname, '../../../app/api/admin')
  const found = (readdirSync(root, { recursive: true }) as string[])
    .filter(file => file.endsWith('route.ts'))
    .map(file => `admin/${file.replace(/\\/g, '/').replace(/\/route\.ts$/, '')}`)
  expect(routes.map(([name]) => name).filter(name => name.startsWith('admin/')).sort())
    .toEqual(found.sort())
})

describe('a signed-in admin', () => {
  it('has the role in the session', async () => {
    const session = await sessionFor(await signIn(claims({ roles: ['admin', 'user'] })))
    expect(session.user).toMatchObject({ roles: ['admin', 'user'], tenantId: TENANT, provider: 'azure-ad' })
  })

  it.each(routes)('is let through %s', async (_name, method, handler) => {
    const response = await call(handler, method, await signIn(claims({ roles: ['admin'] })))
    expect(response.status).toBe(200)
    expect(upstream).toHaveBeenCalled()
  })
})

const refused: Array<[string, () => Promise<JWT>]> = [
  ['has no roles claim', () => signIn(claims())],
  ['has another role', () => signIn(claims({ roles: ['user'] }))],
  ['has a wrongly named role', () => signIn(claims({ roles: ['Admin', 'Administrator', 'admins', 'ReportMate.Admin'] }))],
  ['has roles as a string', () => signIn(claims({ roles: 'admin' }))],
  ['is from another tenant', () => signIn(claims({ roles: ['admin'], tid: '33333333-3333-3333-3333-333333333333' }))],
  ['holds a token for another client', () => signIn(claims({ roles: ['admin'], aud: 'another-client' }))],
  ['used another provider', () => signIn(claims({ roles: ['admin'] }), 'google')],
  ['signed in before roles were recorded', async () => ({ sub: 'person', roles: ['admin'] })],
]

describe.each(refused)('a session that %s', (_case, make) => {
  it('shows no admin role', async () => {
    const session = await sessionFor(await make())
    expect(session.user.roles).not.toContain('admin')
  })

  it.each(routes)('is refused by %s', async (_name, method, handler) => {
    const response = await call(handler, method, await make())
    expect(response.status).toBe(403)
    expect(upstream).not.toHaveBeenCalled()
  })
})

describe('a direct call with no session', () => {
  it.each(routes)('is refused by %s', async (_name, method, handler) => {
    const response = await call(handler, method, undefined, '?roles=admin')
    expect(response.status).toBe(401)
    expect(upstream).not.toHaveBeenCalled()
  })
})

it('stops honouring a role after the limit, even on a renewed session', async () => {
  const start = Date.now()
  const signedIn = await signIn(claims({ roles: ['admin'] }))

  jest.useFakeTimers({ now: start + (ROLE_MAX_AGE_SECONDS - 60) * 1000, doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] })
  const renewed = await callbacks.jwt!({ token: signedIn } as never)
  const reissued = await decode({ token: await encode({ token: renewed, secret: SECRET }), secret: SECRET })
  expect((await call(routes[0][2], 'DELETE', reissued!)).status).toBe(200)

  jest.setSystemTime(start + (ROLE_MAX_AGE_SECONDS + 60) * 1000)
  upstream.mockClear()
  expect((await call(routes[0][2], 'DELETE', reissued!)).status).toBe(403)
  expect((await sessionFor(reissued!)).user.roles).toEqual([])
  expect(upstream).not.toHaveBeenCalled()
})
