// Temperature gradient: green (newest) -> yellow -> orange -> red (oldest)
export const getTemperatureColor = (index: number, total: number): string => {
  if (total <= 1) return '#10B981' // Single item = green

  // Normalize index to 0-1 range (0 = newest = green, 1 = oldest = red)
  const ratio = index / (total - 1)

  // Color stops: green -> lime -> yellow -> orange -> red
  const colors = [
    { r: 16, g: 185, b: 129 },   // #10B981 - Emerald (newest)
    { r: 132, g: 204, b: 22 },   // #84CC16 - Lime
    { r: 234, g: 179, b: 8 },    // #EAB308 - Yellow
    { r: 249, g: 115, b: 22 },   // #F97316 - Orange
    { r: 239, g: 68, b: 68 },    // #EF4444 - Red (oldest)
  ]

  // Find which segment we're in
  const segment = ratio * (colors.length - 1)
  const startIdx = Math.floor(segment)
  const endIdx = Math.min(startIdx + 1, colors.length - 1)
  const t = segment - startIdx

  // Interpolate between colors
  const r = Math.round(colors[startIdx].r + (colors[endIdx].r - colors[startIdx].r) * t)
  const g = Math.round(colors[startIdx].g + (colors[endIdx].g - colors[startIdx].g) * t)
  const b = Math.round(colors[startIdx].b + (colors[endIdx].b - colors[startIdx].b) * t)

  return `rgb(${r}, ${g}, ${b})`
}
