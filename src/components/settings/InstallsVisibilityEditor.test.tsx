import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SWRConfig } from 'swr'
import { SettingsProvider } from '../../providers/SettingsProvider'
import { DevicePageNavigation } from '../navigation/DevicePageNavigation'
import { InstallsVisibilityEditor } from './InstallsVisibilityEditor'

// jsdom has no structuredClone, which the settings defaults use.
globalThis.structuredClone ??= <T,>(value: T): T => JSON.parse(JSON.stringify(value))

/** Serves the settings like the API: `show` follows the setting and whether there is data. */
function serve(hasData: boolean, options: { installs?: boolean; failSave?: boolean } = {}) {
  let general: Record<string, unknown> = { fleetName: 'Test', onboardingCompletedAt: '2026-01-01' }
  const saved: Array<Record<string, any>> = []
  global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      if (options.failSave) return { ok: false, json: async () => ({ error: 'Not allowed' }) }
      const doc = JSON.parse(String(init.body))
      saved.push(doc)
      general = doc.general
    }
    const setting = general.showInstalls ?? 'auto'
    const show = setting === 'on' || (setting === 'auto' && hasData)
    return {
      ok: true,
      json: async () => ({
        exists: true,
        schemaVersion: 1,
        value: { schemaVersion: 1, general },
        ...(options.installs === false ? {} : { installs: { setting, hasData, show } }),
      }),
    }
  }) as unknown as typeof fetch
  return saved
}

function open(readOnly = false) {
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <SettingsProvider>
        <DevicePageNavigation />
        <InstallsVisibilityEditor readOnly={readOnly} />
      </SettingsProvider>
    </SWRConfig>
  )
  return screen.getByLabelText('Installs section') as HTMLSelectElement
}

const link = () => screen.queryByRole('link', { name: 'Installs' })

describe('showing the Installs section', () => {
  it('hides Installs when no device has reported Munki or Cimian', async () => {
    serve(false)
    open()
    await waitFor(() => expect(link()).toBeNull())
    expect(screen.getByRole('link', { name: 'Applications' })).toBeTruthy()
    expect(screen.getByText(/It is hidden now/)).toBeTruthy()
  })

  it('keeps showing Installs with an API that does not know the setting', async () => {
    serve(false, { installs: false })
    const select = open()
    await waitFor(() => expect(select.disabled).toBe(false))
    expect(link()).toBeTruthy()
  })

  it('saves the choice, keeps the other settings and follows it at once', async () => {
    const saved = serve(true)
    const select = open()
    await waitFor(() => expect(select.disabled).toBe(false))
    fireEvent.change(select, { target: { value: 'off' } })
    await screen.findByText('Saved')
    expect(saved[0].general).toMatchObject({ fleetName: 'Test', showInstalls: 'off' })
    expect(link()).toBeNull()
  })

  it('says when saving failed and keeps the saved choice', async () => {
    serve(true, { failSave: true })
    const select = open()
    await waitFor(() => expect(select.disabled).toBe(false))
    fireEvent.change(select, { target: { value: 'off' } })
    await screen.findByText('Not allowed')
    expect(select.value).toBe('auto')
    expect(link()).toBeTruthy()
  })

  it('cannot be changed before the settings load, or without the right to', async () => {
    serve(true)
    const select = open(true)
    expect(select.disabled).toBe(true)
    await screen.findByText(/It is shown now/)
    expect(select.disabled).toBe(true)
  })
})
