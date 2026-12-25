/** @jest-environment node */

import NextAuth, { type NextAuthOptions } from 'next-auth'
import { encode, type JWT } from 'next-auth/jwt'
import { NextRequest, NextResponse } from 'next/server'

import { DELETE as deleteDevice } from '../../../app/api/admin/device/[deviceId]/route'
import { POST as archive } from '../../../app/api/admin/device/[deviceId]/archive/route'
import { POST as unarchive } from '../../../app/api/admin/device/[deviceId]/unarchive/route'
import { POST as bulkDelete } from '../../../app/api/admin/devices/bulk-delete/route'
import { DELETE as clearErrors } from '../../../app/api/admin/installs/clear-errors/route'
import { PUT as saveSettings } from '../../../app/api/settings/route'
import { GET as discover } from '../../../app/api/settings/inventory/discover/route'
import '../../../app/api/auth/[...nextauth]/route'
import { getInternalApiHeaders } from '../../../lib/api-auth'

jest.mock('next-auth', () => ({ __esModule: true, default: jest.fn(() => jest.fn()) }))

const SECRET = 'test-secret-test-secret-test-secret'
const SCOPE = 'api://reportmate/access_as_user'

const options = jest.mocked(NextAuth).mock.calls[0][0] as unknown as NextAuthOptions
const callbacks = options.callbacks!

type Handler = (request: NextRequest, context: { params: Promise<{ deviceId: string }> }) => Promise<Response>

const routes: Array<[string, string, Handler]> = [
  ['delete a device', 'DELETE', deleteDevice as Handler],
  ['archive', 'POST', archive as Handler],
  ['unarchive', 'POST', unarchive as Handler],
  ['bulk delete', 'POST', bulkDelete as unknown as Handler],
  ['clear errors', 'DELETE', clearErrors as unknown as Handler],
  ['save settings', 'PUT', saveSettings as unknown as Handler],
  ['discover inventory', 'GET', discover as unknown as Handler],
]

const originalEnv = process.env
const later = () => Math.floor(Date.now() / 1000) + 3600
const earlier = () => Math.floor(Date.now() / 1000) - 10

let upstream: jest.Mock
let identity: jest.Mock
let sequence = 0

// A new refresh token each time, so nothing is answered from the refresh cache.
const session = (extra: Partial<JWT> = {}): JWT => ({
  sub: 'person',
  email: 'admin@example.org',
  roles: ['admin'],
  rolesAt: Math.floor(Date.now() / 1000),
  ...extra,
})
const expired = () => session({
  apiAccessToken: 'old', apiRefreshToken: `refresh-${++sequence}`, apiExpiresAt: earlier(),
})

async function call(handler: Handler, method: string, token: JWT) {
  return handler(
    new NextRequest('https://reports.example/api/x', {
      method,
      headers: {
        'content-type': 'application/json',
        cookie: `next-auth.session-token=${await encode({ token, secret: SECRET })}`,
      },
      body: method === 'GET' ? undefined : JSON.stringify({ serialNumbers: ['device-1'] }),
    }),
    { params: Promise.resolve({ deviceId: 'device-1' }) }
  )
}

const sent = () => upstream.mock.calls[0][1].headers as Record<string, string>

beforeEach(() => {
  process.env = {
    ...originalEnv,
    AZURE_AD_TENANT_ID: 'tenant',
    AZURE_AD_CLIENT_ID: 'client',
    AZURE_AD_CLIENT_SECRET: 'client-secret',
    AZURE_AD_API_SCOPE: SCOPE,
    NEXTAUTH_SECRET: SECRET,
    API_BASE_URL: 'https://api.example',
    API_INTERNAL_SECRET: 'internal',
    REPORTMATE_API_KEY: '',
  }
  upstream = jest.fn(async () => NextResponse.json({ ok: true }))
  identity = jest.fn(async () => NextResponse.json({ access_token: 'renewed', expires_in: 3600 }))
  global.fetch = jest.fn((url: string, init: RequestInit) =>
    url.startsWith('https://login.microsoftonline.com/') ? identity(url, init) : upstream(url, init)
  ) as unknown as typeof fetch
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  process.env = originalEnv
  jest.restoreAllMocks()
})

describe.each(routes)('%s', (_name, method, handler) => {
  it('goes out as the signed-in person, without the shared secret', async () => {
    await call(handler, method, session({ apiAccessToken: 'mine', apiExpiresAt: later() }))
    expect(sent().Authorization).toBe('Bearer mine')
    expect(sent()).not.toHaveProperty('X-Internal-Secret')
    expect(sent()).not.toHaveProperty('X-API-Key')
  })

  it('renews an expired token', async () => {
    await call(handler, method, expired())
    expect(sent().Authorization).toBe('Bearer renewed')
    expect(identity).toHaveBeenCalledTimes(1)
  })

  it('stops, rather than using the secret, when the token cannot be renewed', async () => {
    identity.mockImplementation(async () => NextResponse.json({ error: 'invalid_grant' }, { status: 400 }))
    const response = await call(handler, method, expired())
    expect(response.status).toBe(401)
    expect(upstream).not.toHaveBeenCalled()
  })

  it('uses the secret for a session from before the feature was on', async () => {
    await call(handler, method, session())
    expect(sent()['X-Internal-Secret']).toBe('internal')
    expect(sent()['X-Updated-By']).toBe('admin@example.org')
    expect(sent()).not.toHaveProperty('Authorization')
  })

  it('uses the secret while the feature is off', async () => {
    delete process.env.AZURE_AD_API_SCOPE
    await call(handler, method, session({ apiAccessToken: 'mine', apiExpiresAt: later() }))
    expect(sent()['X-Internal-Secret']).toBe('internal')
    expect(sent()).not.toHaveProperty('Authorization')
  })
})

describe('the service credential', () => {
  it('is the read key when there is one, and otherwise the secret', () => {
    expect(getInternalApiHeaders()['X-Internal-Secret']).toBe('internal')
    process.env.REPORTMATE_API_KEY = 'rm_read_key'
    expect(getInternalApiHeaders()['X-API-Key']).toBe('rm_read_key')
    expect(getInternalApiHeaders()).not.toHaveProperty('X-Internal-Secret')
  })

  it('leaves a session without a token writing with the secret, not the read key', async () => {
    process.env.REPORTMATE_API_KEY = 'rm_read_key'
    await call(routes[0][2], 'DELETE', session())
    expect(sent()['X-Internal-Secret']).toBe('internal')
    expect(sent()).not.toHaveProperty('X-API-Key')
  })
})

describe('sign-in', () => {
  const account = { provider: 'azure-ad', access_token: 'access', refresh_token: 'refresh', expires_at: 2000000000 }
  const signIn = () => callbacks.jwt!({ token: { sub: 'person' }, account, profile: {} } as never)

  it('keeps the API tokens in the cookie and out of the browser session', async () => {
    const token = await signIn()
    expect(token).toMatchObject({ apiAccessToken: 'access', apiRefreshToken: 'refresh', apiExpiresAt: 2000000000 })
    const visible = await callbacks.session!({ session: { user: {} }, token } as never)
    expect(JSON.stringify(visible)).not.toMatch(/access|refresh/i)
  })

  it('keeps none while the feature is off', async () => {
    delete process.env.AZURE_AD_API_SCOPE
    expect(await signIn()).not.toHaveProperty('apiAccessToken')
  })

  it('saves a renewed token back to the cookie', async () => {
    const renewed = await callbacks.jwt!({ token: expired() } as never)
    expect(renewed.apiAccessToken).toBe('renewed')
  })
})
