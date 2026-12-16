import { localContrast } from './localContrast'
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js'
import { simd } from 'wasm-feature-detect'
import fastCorePath from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url'
import workerPath from 'tesseract.js/dist/worker.min.js?url'
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url'
import languagePath from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url'
import { alignedTitleStrip, type TitleRegion } from './titleStrip'
import { bodyTextRepeatsTitle, createTitleMatcher } from './titleMatcher'

type Hit = { name: string; score: number; x: number; y: number; height: number }

// Local contrast helps isolate small dark titles from multicolored card frames.
function enhanceTitles(canvas: HTMLCanvasElement, isolateLetters: boolean) {
  const ctx = canvas.getContext('2d')!
  const { width, height } = canvas
  const frame = ctx.getImageData(0, 0, width, height)
  const ink = localContrast(frame, Math.max(3, Math.round(width / 85)), {
    darkBackground: 95, darkContrast: 24, lightBackground: 145, lightContrast: 58, lightPixel: 175,
  })
  for (let i = 0; i < ink.length; i++) {
    frame.data.fill(!isolateLetters && (ink[i] & 1) ? 0 : 255, i * 4, i * 4 + 3)
  }
  if (isolateLetters) paintLetterShapes(ink, frame)
  ctx.putImageData(frame, 0, 0)
}

// Frames can surround an entire title and cause OCR to read it as a single symbol.
// Keep small connected ink regions and discard edges, artwork, and speckles at other scales.
function paintLetterShapes(ink: Uint8Array, frame: ImageData) {
  const { width, height } = frame
  const pixels = new Int32Array(ink.length)
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start]) continue
    ink[start] = 0
    pixels[0] = start
    let size = 1, minX = width, maxX = 0, minY = height, maxY = 0
    for (let pos = 0; pos < size; pos++) {
      const i = pixels[pos], x = i % width, y = Math.floor(i / width)
      minX = Math.min(x, minX); maxX = Math.max(x, maxX)
      minY = Math.min(y, minY); maxY = Math.max(y, maxY)
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const neighbor = ny * width + nx
          if (!ink[neighbor]) continue
          pixels[size++] = neighbor
          ink[neighbor] = 0
        }
      }
    }
    const w = maxX - minX + 1, h = maxY - minY + 1
    if (size < 6 || w > width * 0.13 || h > width * 0.12 || h < width * 0.003 || w > h * 6) continue
    for (let pos = 0; pos < size; pos++) {
      const pixel = 4 * pixels[pos]
      frame.data.fill(0, pixel, pixel + 3)
    }
  }
}

export async function scanOnDevice(file: File, count: number, catalog: Map<string, string>,
  signal: AbortSignal, progress: (text: string) => void) {
  signal.throwIfAborted()
  progress('Loading the text scanner…')
  const image = await createImageBitmap(file)
  try {
    signal.throwIfAborted()
    const worker = await createWorker('eng', OEM.LSTM_ONLY, {
      langPath: languagePath.slice(0, languagePath.lastIndexOf('/')),
      workerPath,
      corePath: await simd() ? fastCorePath : corePath,
      workerBlobURL: false,
      errorHandler: () => { /* Job errors reject the calling promise. */ },
    })
    // Terminating the OCR worker does not settle its pending jobs. Settle the caller as well.
    let stop!: () => void
    const cancelled = new Promise<never>((_, reject) => { stop = () => reject(signal.reason) })
    signal.addEventListener('abort', stop, { once: true })
    try {
      signal.throwIfAborted()
      return await Promise.race([readColumns(worker, image, count, catalog, signal, progress), cancelled])
    } finally {
      signal.removeEventListener('abort', stop)
      await worker.terminate()
    }
  } finally { image.close() }
}

async function readColumns(worker: Worker, image: ImageBitmap, count: number, catalog: Map<string, string>,
  signal: AbortSignal, progress: (text: string) => void) {
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
  const match = createTitleMatcher(catalog.values())
  // Some short names are also the first word of longer legendary card titles.
  const prefixes = new Set<string>()
  for (const name of catalog.values()) {
    const comma = name.indexOf(',')
    if (comma > 0) prefixes.add(name.slice(0, comma))
  }
  const columns = []
  const columnWidth = image.width / count
  for (let c = 0; c < count; c++) {
    progress(`Reading column ${c + 1} of ${count}…`)
    // A small margin accommodates skew. Assign each line to the column containing its center.
    const left = Math.max(0, Math.floor((c - 0.12) * columnWidth))
    const right = Math.min(image.width, Math.ceil((c + 1.12) * columnWidth))
    const scale = Math.min(2, 1600 / (right - left), 3600 / image.height,
      Math.sqrt(3500000 / ((right - left) * image.height)))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round((right - left) * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const drawOriginal = () => ctx.drawImage(image, left, 0, right - left, image.height, 0, 0, canvas.width, canvas.height)
    const hits: Hit[] = []
    for (const pass of ['original', 'contrast', 'letters']) {
      signal.throwIfAborted()
      drawOriginal()
      if (pass !== 'original') enhanceTitles(canvas, pass === 'letters')
      const { data } = await worker.recognize(canvas, {}, { blocks: true })
      for (const block of data.blocks ?? []) for (const para of block.paragraphs) for (const line of para.lines) {
        const box = line.bbox
        const center = left + (box.x0 + box.x1) / (2 * scale)
        if (Math.floor(center / columnWidth) !== c) continue
        const title = match(line.text)
        if (!title || (title.name.length <= 3 && line.confidence < 93)) continue
        const y = (box.y0 + box.y1) / 2, height = box.y1 - box.y0
        const hit = { ...title, x: box.x0, y, height }
        // Merge repeated readings of a physical row, retaining copies at distinct positions.
        const same = hits.findIndex(h => Math.abs(h.y - y) <= Math.min(h.height, height) * 0.7)
        if (same < 0) hits.push(hit)
        else if (hit.score > hits[same].score) hits[same] = hit
      }
    }
    // Re-read gaps between recognized title bars only when the spacing forms a regular stack.
    drawOriginal()
    hits.sort((a, b) => a.y - b.y)
    await reviewTitleRows(worker, canvas, hits, match, signal, columnWidth * scale, prefixes)
    columns.push(hits.sort((a, b) => a.y - b.y).map(hit => ({ name: hit.name, uncertain: hit.score < 1 })))
    canvas.width = canvas.height = 0
  }
  return { columns }
}

// A missing row is only added when its own crop produces a catalog match.
async function reviewTitleRows(worker: Worker, canvas: HTMLCanvasElement, hits: Hit[],
  match: ReturnType<typeof createTitleMatcher>, signal: AbortSignal, columnWidth: number, prefixes: Set<string>) {
  const anchors = hits.filter(hit => hit.name.length > 3)
  if (anchors.length < 4) return
  const gaps = anchors.slice(1).map((hit, i) => hit.y - anchors[i].y)
  const ordered = [...gaps].sort((a, b) => a - b)
  const pitch = ordered[Math.floor(ordered.length / 3)]
  if (pitch <= 0 || gaps.filter(gap => Math.abs(gap - pitch) < pitch * 0.25).length < 2) return
  const heights = anchors.map(hit => hit.height).sort((a, b) => a - b)
  const letterHeight = Math.min(pitch / 2, heights[Math.floor(heights.length / 2)] * 0.83)
  const regions: (TitleRegion & { existing?: Hit; repeated?: boolean })[] = []
  for (const [i, hit] of anchors.entries()) {
    // Body/flavor text can mention the card name underneath a fully exposed card.
    // Repeated names at ordinary stack spacing remain independent physical copies.
    const repeated = i > 0 && gaps[i - 1] > pitch * 2.5 && hit.score < 1 &&
      anchors[i - 1].name === hit.name
    if (repeated || prefixes.has(hit.name)) regions.push({ ...hit, existing: hit, repeated })
  }
  for (let i = 0; i < gaps.length; i++) {
    const steps = Math.round(gaps[i] / pitch)
    if (steps < 2 || steps > 5 || Math.abs(gaps[i] / steps - pitch) > pitch * 0.25) continue
    const a = anchors[i], b = anchors[i + 1]
    for (let n = 1; n < steps; n++) {
      const fraction = n / steps
      regions.push({ x: a.x + (b.x - a.x) * fraction, y: a.y + gaps[i] * fraction, height: Math.min(a.height, b.height) })
    }
  }
  for (const [anchor, direction] of [[anchors[0], -1], [anchors.at(-1)!, 1]] as const)
    regions.push({ ...anchor, y: anchor.y + pitch * direction })
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
  try {
    for (const region of regions) {
      signal.throwIfAborted()
      const readings: string[] = []
      const options = []
      for (const lightText of [false, true]) {
        signal.throwIfAborted()
        const strip = alignedTitleStrip(canvas, { ...region, height: letterHeight }, pitch, columnWidth, lightText)
        if (!strip) continue
        const { data } = await worker.recognize(strip)
        readings.push(data.text)
        const option = match(data.text, true)
        if (option) options.push(option)
        strip.width = strip.height = 0
      }
      options.sort((a, b) => b.score - a.score)
      const existing = region.existing
      if (existing) {
        const full = options.find(option => option.name.startsWith(existing.name + ','))
        if (full) Object.assign(existing, full)
        else if (region.repeated && !options.some(option => option.name === existing.name) &&
          readings.some(line => bodyTextRepeatsTitle(line, existing.name))) {
          hits.splice(hits.indexOf(existing), 1)
        }
        continue
      }
      let candidate = options.find(option => option.name.length > 3)
      if (!candidate) {
        const top = Math.max(0, Math.round(region.y - Math.min(pitch * 0.32, region.height * 0.95)))
        const bottom = Math.min(canvas.height, Math.round(region.y + Math.min(pitch * 0.32, region.height * 0.95)))
        const left = Math.max(0, Math.round(region.x - canvas.width * 0.018))
        const width = Math.min(canvas.width - left, Math.round(canvas.width * 0.69))
        if (bottom <= top || width < 1) continue
        const { data } = await worker.recognize(canvas, { rectangle: { left, top, width, height: bottom - top } })
        candidate = match(data.text) ?? undefined
      }
      if (candidate && candidate.name.length > 3 && !hits.some(hit => Math.abs(hit.y - region.y) < pitch * 0.45))
        hits.push({ ...region, ...candidate, score: Math.min(candidate.score, 0.99) })
    }
  } finally {
    if (!signal.aborted) await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
  }
}
