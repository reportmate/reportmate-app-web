/** @jest-environment node */

import { NextRequest } from 'next/server'
import { getToken } from 'next-auth/jwt'
import middleware from '../../../middleware'

jest.mock('next-auth/jwt', () => ({ getToken: jest.fn(), encode: jest.fn() }))

const page = () => new NextRequest('https://reports.example/device/A0001?tab=installs')

describe('device pages opened by asset tag', () => {
  const originalEnv = process.env
  const originalFetch = global.fetch
  const fetchMock = jest.fn()

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NEXT_PUBLIC_DEMO_MODE: 'false',
      NEXTAUTH_SECRET: 'test-session-secret',
      API_BASE_URL: 'https://api.example',
    }
    fetchMock.mockResolvedValue(Response.json({ devices: [{ assetTag: 'A0001', serialNumber: 'TESTSERIAL' }] }))
    global.fetch = fetchMock
  })

  afterEach(() => {
    process.env = originalEnv
    global.fetch = originalFetch
    jest.clearAllMocks()
  })

  it('tells an anonymous caller nothing and does not query the API', async () => {
    jest.mocked(getToken).mockResolvedValue(null)
    const response = await middleware(page())
    const location = response.headers.get('location') ?? ''
    expect(new URL(location).pathname).toBe('/auth/signin')
    expect(location).not.toContain('TESTSERIAL')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('redirects a signed-in user to the serial, keeping the query', async () => {
    jest.mocked(getToken).mockResolvedValue({ email: 'user@example.com' })
    const response = await middleware(page())
    expect(response.headers.get('location')).toBe('https://reports.example/device/TESTSERIAL?tab=installs')
  })
})
