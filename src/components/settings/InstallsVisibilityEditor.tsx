"use client"

/**
 * Whether the Installs section is shown. Saved on the shared settings document
 * as general.showInstalls, so every ReportMate app follows the same choice.
 */

import React, { useState } from "react"
import { useSettings } from "../../providers/SettingsProvider"
import type { SettingsDocument, ShowInstalls } from "../../lib/settings/types"

const OPTIONS: Array<{ value: ShowInstalls; label: string }> = [
  { value: "auto", label: "Automatic" },
  { value: "on", label: "Always show" },
  { value: "off", label: "Hide" },
]

export function InstallsVisibilityEditor({ readOnly = false }: { readOnly?: boolean }) {
  const { settings, showInstalls, isLoading, error, refresh } = useSettings()
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null)
  const saved = settings.general?.showInstalls ?? "auto"

  async function save(value: ShowInstalls) {
    setSaving(true)
    setMessage(null)
    const doc: SettingsDocument = { ...settings, general: { ...settings.general, showInstalls: value } }
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(doc),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || data.detail || "Save failed")
      await refresh()
      setMessage({ text: "Saved", failed: false })
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Network error", failed: true })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2" htmlFor="show-installs">
        Installs section
      </label>
      <div className="flex items-center gap-4">
        {/* Saving before the settings have loaded would overwrite them with the defaults. */}
        <select id="show-installs" value={saved} disabled={readOnly || saving || isLoading || Boolean(error)}
          onChange={e => save(e.target.value as ShowInstalls)}
          className="w-48 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white disabled:opacity-60">
          {OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <span role="status" className={`text-sm ${message?.failed ? "text-red-600 dark:text-red-400" : "text-gray-500 dark:text-gray-400"}`}>
          {saving ? "Saving…" : message?.text}
        </span>
      </div>
      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        Automatic shows Installs once a device reports Munki or Cimian.
        {saved === "auto" && !isLoading && !error && (showInstalls ? " It is shown now." : " It is hidden now.")}
      </p>
    </div>
  )
}
