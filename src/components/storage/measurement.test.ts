import { countIncomplete, formatDirectorySize, measurementNote } from './measurement'

const bytes = (n: number) => `${n} B`

describe('directory measurement', () => {
  it('never shows a size for a directory that could not be read', () => {
    const dir = { size: 0, measurementStatus: 'unknown' }
    expect(formatDirectorySize(dir, bytes)).toBe('Unknown')
    expect(measurementNote(dir)).toBe('Could not be read')
  })

  it('marks a partly read directory as a lower bound', () => {
    const dir = { size: 5, measurementStatus: 'partial' }
    expect(formatDirectorySize(dir, bytes)).toBe('At least 5 B')
    expect(measurementNote(dir)).toBe('Not read in full')
  })

  it('shows measured and unmarked sizes as they are', () => {
    expect(formatDirectorySize({ size: 0, measurementStatus: 'complete' }, bytes)).toBe('0 B')
    expect(formatDirectorySize({ size: 7 }, bytes)).toBe('7 B')
    expect(measurementNote({ size: 7 })).toBeNull()
  })

  it('counts only the directories that were not read in full', () => {
    expect(countIncomplete([
      { size: 1 },
      { size: 1, measurementStatus: 'complete' },
      { size: 1, measurementStatus: 'partial' },
      { size: 0, measurementStatus: 'unknown' },
    ])).toBe(2)
  })
})
