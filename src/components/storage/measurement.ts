/**
 * How a directory's size was measured, as the client reports it in `measurementStatus`:
 * "complete", "partial" (the size is a lower bound) or "unknown" (the size says nothing).
 * Payloads without the field are shown as measured.
 */

export interface MeasuredDirectory {
  size: number
  measurementStatus?: string | null
}

export const formatDirectorySize = (dir: MeasuredDirectory, formatBytes: (bytes: number) => string): string => {
  if (dir.measurementStatus === 'unknown') return 'Unknown'
  if (dir.measurementStatus === 'partial') return `At least ${formatBytes(dir.size)}`
  return formatBytes(dir.size)
}

/** Why a size is missing or short, or null when there is nothing to explain. */
export const measurementNote = (dir: MeasuredDirectory): string | null => {
  if (dir.measurementStatus === 'unknown') return 'Could not be read'
  if (dir.measurementStatus === 'partial') return 'Not read in full'
  return null
}

export const countIncomplete = (directories: MeasuredDirectory[]): number =>
  directories.filter(dir => measurementNote(dir) !== null).length
