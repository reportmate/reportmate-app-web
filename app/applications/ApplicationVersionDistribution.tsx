'use client'

import { useState } from 'react'
import { Cell, Pie, PieChart } from 'recharts'
import { List, PieChart as PieIcon } from 'lucide-react'
import { getTemperatureColor } from '@/src/lib/modules/graphs/versionTemperature'

interface VersionCard {
  name: string
  total: number
  versions: Record<string, number>
}

interface Props {
  cards: VersionCard[]
  selectedVersions: string[]
  listView: boolean
  onViewChange: () => void
  onVersionSelect: (version: string, app: string) => void
}

const versionOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const percentage = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 })
const neutral = '#6b7280'
const unversioned = (version: string) => !version.trim() || /^unknown$/i.test(version.trim())

function VersionChart({ card, selectedVersions, listView, onVersionSelect }: {
  card: VersionCard
  selectedVersions: string[]
  listView: boolean
  onVersionSelect: Props['onVersionSelect']
}) {
  const [otherExpanded, setOtherExpanded] = useState(false)
  const entries = Object.entries(card.versions)
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => Number(unversioned(a)) - Number(unversioned(b)) ||
      versionOrder.compare(b.replace(/^v(?=\d)/i, ''), a.replace(/^v(?=\d)/i, '')))
  const total = entries.reduce((sum, [, count]) => sum + count, 0)
  const knownCount = entries.filter(([version]) => !unversioned(version)).length
  const versions = entries.map(([version, count], index) => ({
    version, count,
    color: unversioned(version) ? neutral : getTemperatureColor(index, knownCount),
    label: unversioned(version) ? 'Unknown' : /^v(?=\d)/i.test(version) ? version : `v${version}`,
    selected: selectedVersions.includes(`${card.name}:${version}`),
  }))
  // Keep the age endpoints visible. Give the remaining slots to the largest slices.
  const individuallyVisible = new Set([
    versions[0], versions[knownCount - 1],
    ...versions.filter((_, index) => index > 0 && index !== knownCount - 1)
      .filter(entry => entry.count / total >= 0.02)
      .sort((a, b) => b.count - a.count)
      .slice(0, 4),
  ])
  const other = versions.filter(entry => !individuallyVisible.has(entry))
  const grouped = other.length > 1
  const slices = grouped ? [
    ...versions.filter(entry => individuallyVisible.has(entry)),
    { version: null, label: 'Other versions', count: other.reduce((sum, entry) => sum + entry.count, 0),
      color: neutral, selected: other.some(entry => entry.selected) },
  ] : versions

  if (!total) return null

  const toggle = (version: string | null) => {
    if (version === null) setOtherExpanded(expanded => !expanded)
    else onVersionSelect(version, card.name)
  }
  const hasSelection = versions.some(entry => entry.selected)
  const maxCount = Math.max(...slices.map(entry => entry.count))

  return (
    <article className="min-w-0 flex-[1_1_26rem] max-w-[36rem] rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-gray-600 dark:bg-gray-700">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="truncate text-sm font-semibold text-gray-900 dark:text-white" title={card.name}>{card.name}</h4>
        <span className="shrink-0 text-xs text-gray-600 dark:text-gray-300">
          {card.total.toLocaleString()} {card.total === 1 ? 'device' : 'devices'}
        </span>
      </div>
      <div className={listView ? 'mt-3 max-h-48 space-y-1.5 overflow-y-auto' : 'mt-2 flex flex-wrap items-center gap-x-4 gap-y-2'}>
        {!listView && (
          <div className="mx-auto h-36 w-36 shrink-0" aria-hidden="true">
            <PieChart width={144} height={144}>
              <Pie
                data={slices}
                dataKey="count"
                nameKey="label"
                innerRadius={47}
                outerRadius={68}
                startAngle={90}
                endAngle={-270}
                strokeWidth={0.5}
                isAnimationActive={false}
                onClick={(_, index) => toggle(slices[index].version)}
                className="cursor-pointer"
              >
                {slices.map(entry => (
                  <Cell key={entry.version === null ? 'group' : `version:${entry.version}`} fill={entry.color} className="stroke-gray-50 dark:stroke-gray-700" opacity={hasSelection && !entry.selected ? 0.35 : 1} />
                ))}
              </Pie>
            </PieChart>
          </div>
        )}
        <div className="min-w-40 flex-1 space-y-1">
          {(listView ? versions : [...slices, ...(grouped && otherExpanded ? other : [])]).map(entry => (
            <button
              type="button"
              key={entry.version === null ? 'group' : `version:${entry.version}`}
              onClick={() => toggle(entry.version)}
              aria-pressed={entry.version === null ? undefined : entry.selected}
              aria-expanded={entry.version === null ? otherExpanded : undefined}
              className={`block w-full rounded px-2 py-1 text-left text-xs hover:bg-gray-200 dark:hover:bg-gray-600 ${entry.selected ? 'bg-blue-100 dark:bg-blue-900/50' : ''}`}
            >
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-medium text-gray-900 dark:text-white" title={entry.label}>
                  {entry.label}{entry.version === null ? ` (${other.length}) ${otherExpanded ? '−' : '+'}` : ''}
                </span>
                {listView ? (
                  <span className="shrink-0 tabular-nums text-gray-600 dark:text-gray-300">
                    {entry.count.toLocaleString()} ({percentage.format(entry.count / total)})
                  </span>
                ) : (
                  <>
                    <span className="h-5 w-16 shrink-0 rounded bg-gray-200 dark:bg-gray-600">
                      <span
                        className={`flex h-full items-center justify-end rounded px-1.5 font-semibold tabular-nums ${entry.color === neutral ? 'text-white' : 'text-gray-950'}`}
                        style={{
                          backgroundColor: entry.color,
                          width: `min(100%, max(${entry.count / maxCount * 100}%, ${entry.count.toLocaleString().length * 7 + 12}px))`,
                        }}
                      >
                        {entry.count.toLocaleString()}
                      </span>
                    </span>
                    <span className="w-11 shrink-0 text-right tabular-nums text-gray-600 dark:text-gray-300">
                      {percentage.format(entry.count / total)}
                    </span>
                  </>
                )}
              </span>
              {listView && (
                <span className="mt-1 block h-1.5 rounded-full bg-gray-200 dark:bg-gray-500">
                  <span className="block h-full rounded-full bg-blue-600" style={{ width: `${entry.count / total * 100}%` }} />
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    </article>
  )
}

export function ApplicationVersionDistribution({ cards, onViewChange, ...controls }: Props) {
  if (!cards.length) return null
  const Icon = controls.listView ? PieIcon : List
  return (
    <section className="border-b border-gray-200 bg-white px-6 py-4 dark:border-gray-700 dark:bg-gray-800">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex flex-wrap items-center gap-2 text-lg font-medium text-gray-900 dark:text-white">
          <PieIcon className="h-5 w-5 text-blue-500" aria-hidden="true" />
          Version Distribution
          {controls.selectedVersions.length > 0 && (
            <span className="text-sm font-normal text-gray-600 dark:text-gray-300">
              ({controls.selectedVersions.length} selected)
            </span>
          )}
        </h3>
        <button type="button" onClick={onViewChange} className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-100 dark:hover:bg-gray-700">
          <Icon className="h-4 w-4" aria-hidden="true" /> {controls.listView ? 'Donut view' : 'List view'}
        </button>
      </div>
      <div className="flex flex-wrap items-start gap-4">
        {cards.map(card => <VersionChart key={card.name} card={card} {...controls} />)}
      </div>
    </section>
  )
}
