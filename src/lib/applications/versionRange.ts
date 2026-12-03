const compareVersions = new Intl.Collator('en', { numeric: true })

function numericVersion(value: string): string | null {
  const version = value.trim().replace(/^v/i, '')
  if (!/^\d+(?:\.\d+)*$/.test(version)) return null
  return version.replace(/(?:\.0+)+$/, '')
}

export function versionRangePredicate(olderThan: string, newerThan: string): (version: string) => boolean {
  const older = olderThan.trim()
  const newer = newerThan.trim()
  if (!older && !newer) return () => true

  const upper = numericVersion(older)
  const lower = numericVersion(newer)
  if ((older && !upper) || (newer && !lower)) return () => false

  return version => {
    const installed = numericVersion(version)
    return installed !== null &&
      (!upper || compareVersions.compare(installed, upper) < 0) &&
      (!lower || compareVersions.compare(installed, lower) > 0)
  }
}
