import { versionRangePredicate } from './versionRange'

describe('application version ranges', () => {
  it('compares numeric segments and excludes the cutoff itself', () => {
    const older = versionRangePredicate('10.2.30.108', '')
    expect(older('10.2.30.89')).toBe(true)
    expect(older('v10.2.30.108.0')).toBe(false)
  })

  it('combines two exclusive bounds', () => {
    const between = versionRangePredicate('11.0.40.59', '10.2.30.89')
    expect(between('10.2.30.108')).toBe(true)
    expect(between('11.0.40.59')).toBe(false)
    expect(between('10.2.30.89')).toBe(false)
  })

  it('excludes unreported versions only when a cutoff is active', () => {
    expect(versionRangePredicate('10.2.30.108', '')('Unknown')).toBe(false)
    expect(versionRangePredicate('', '')('Unknown')).toBe(true)
  })
})
