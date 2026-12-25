/** @jest-environment node */

import { NextRequest } from 'next/server'
import { getToken } from 'next-auth/jwt'
import { GET as healthz } from '../../../app/api/healthz/route'
import { GET as testAuth } from '../../../app/api/test-auth/route'
import { GET as device } from '../../../app/api/device/[deviceId]/route'

jest.mock('next-auth/jwt', () => ({ getToken: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authOptions: { providers: [] } }))

const request = () => new NextRequest('https://dashboard.example/api/test-auth')

describe('diagnostic responses', () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      API_BASE_URL: 'http://backend.internal:8000',
      API_INTERNAL_SECRET: 'internal-secret',
      NEXTAUTH_URL: 'https://dashboard.internal.example',
    }
  })

  afterEach(() => {
    process.env = originalEnv
    jest.restoreAllMocks()
  })

  it('keeps configuration out of the public health check', async () => {
    const body = await (await healthz()).json()
    expect(body.status).toBe('healthy')
    expect(Object.keys(body).sort()).toEqual(['service', 'status', 'timestamp', 'version'])
  })

  it.each([
    [null, 401],
    [{ role: 'viewer' }, 403],
    [{ roles: [] }, 403],
  ])('refuses test-auth to %j', async (token, status) => {
    jest.mocked(getToken).mockResolvedValue(token)
    expect((await testAuth(request())).status).toBe(status)
  })

  it('does not echo NEXTAUTH_URL to an administrator', async () => {
    jest.mocked(getToken).mockResolvedValue({ roles: ['admin'], rolesAt: Math.floor(Date.now() / 1000) })
    const response = await testAuth(request())
    expect(response.status).toBe(200)
    expect(await response.text()).not.toContain('dashboard.internal.example')
  })

  it('does not list variable names when the API is not configured', async () => {
    delete process.env.API_BASE_URL
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const response = await device(request(), { params: Promise.resolve({ deviceId: 'ABC123' }) })
    expect(response.status).toBe(500)
    expect(await response.json()).not.toHaveProperty('debug')
  })
})
