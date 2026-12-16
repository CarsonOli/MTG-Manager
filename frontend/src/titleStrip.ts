import { localContrast } from './localContrast'

// Align a small title crop to the lettering before asking OCR to read a single line.
// Row spacing and type size come from titles already recognized in the same stack.
export type TitleRegion = { x: number; y: number; height: number }

export function alignedTitleStrip(canvas: HTMLCanvasElement, region: TitleRegion, pitch: number,
  columnWidth: number, lightText: boolean) {
  const left = Math.max(0, Math.round(region.x - columnWidth * 0.035))
  const right = Math.min(canvas.width, Math.round(region.x + columnWidth * 0.66))
  const top = Math.max(0, Math.round(region.y - pitch * 0.53))
  const bottom = Math.min(canvas.height, Math.round(region.y + pitch * 0.53))
  if (right - left < 10 || bottom - top < region.height) return null

  const width = right - left, height = bottom - top
  const frame = canvas.getContext('2d')!.getImageData(left, top, width, height)
  const ink = localContrast(frame, Math.max(3, Math.round(region.height * 0.4)), {
    darkBackground: 78, darkContrast: 21, lightBackground: 256, lightContrast: 22, lightPixel: 139,
  })
  const polarity = lightText ? 2 : 1
  for (let i = 0; i < ink.length; i++) ink[i] = Number((ink[i] & polarity) !== 0)

  // Letter strokes produce frequent horizontal transitions. A frame edge can be dark
  // across the whole strip but contributes very few transitions to this projection.
  const expected = region.y - top
  const xStart = Math.max(1, Math.round(region.x - left))
  const xEnd = Math.min(width, Math.round(xStart + columnWidth * 0.4))
  const inner = Math.max(1, Math.round(region.height * 0.3))
  const outer = Math.max(inner + 1, Math.round(region.height))
  let best = -Infinity, center = expected, slope = 0
  for (const tilt of [-0.08, -0.04, 0, 0.04, 0.08]) {
    const projection = new Float64Array(height + 1)
    for (let y = 0; y < height; y++) {
      let flips = 0
      for (let x = xStart; x < xEnd; x += 2) {
        const row = Math.round(y + tilt * x)
        if (row < 0 || row >= height) continue
        const i = row * width + x
        flips += Math.abs(ink[i] - ink[i - 1])
      }
      projection[y + 1] = projection[y] + flips / Math.max(1, (xEnd - xStart) / 2)
    }
    for (let y = Math.max(0, Math.round(expected - pitch * 0.26)); y <= Math.min(height - 1, expected + pitch * 0.26); y++) {
      const a = Math.max(0, y - outer), b = Math.max(0, y - inner)
      const c = Math.min(height, y + inner + 1), d = Math.min(height, y + outer + 1)
      const middle = projection[c] - projection[b]
      const margins = projection[d] - projection[a] - middle
      const score = middle / (c - b) - margins / Math.max(1, d - a - (c - b)) -
        0.012 * Math.abs(y - expected) / region.height
      if (score > best) { best = score; center = y; slope = tilt }
    }
  }
  if (best <= 0) return null

  const half = Math.max(4, Math.round(region.height * 0.65))
  const pad = 12
  const strip = document.createElement('canvas')
  strip.width = width + 2 * pad
  strip.height = 2 * half + 1 + 2 * pad
  const ctx = strip.getContext('2d')!
  const output = ctx.createImageData(strip.width, strip.height)
  output.data.fill(255)
  for (let x = 0; x < width; x++) {
    const base = Math.round(center + slope * x)
    for (let offset = -half; offset <= half; offset++) {
      const y = base + offset
      if (y < 0 || y >= height || !ink[y * width + x]) continue
      const i = ((half + pad + offset) * strip.width + x + pad) * 4
      output.data.fill(0, i, i + 3)
    }
  }
  ctx.putImageData(output, 0, 0)
  return strip
}
