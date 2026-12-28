import type { Capture } from '../models/work'

export interface Region { x: number; y: number; width: number; height: number }

export function scanTime(t: number) {
  return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
}

export function scanOrder(a: Capture, b: Capture) {
  return (a.scan?.seconds ?? 0) - (b.scan?.seconds ?? 0) || (a.scan?.order ?? 0) - (b.scan?.order ?? 0)
}

export function checkScan(rows: Capture[], expected: number, numbered: boolean) {
  const counts = new Map<number, number>()
  for (const row of rows) {
    const n = row.scan?.number
    if (n) counts.set(n, (counts.get(n) ?? 0) + 1)
  }
  const missing: number[] = []
  if (numbered) {
    const last = expected || Math.max(0, ...counts.keys())
    for (let i = 1; i <= last; i++) if (!counts.has(i)) missing.push(i)
  }
  const flagged = rows.filter(row => {
    const n = row.scan?.number
    return row.scan?.weak || (numbered && (!n || counts.get(n) !== 1 || (expected && n > expected)))
  })
  return { missing, flagged, difference: expected ? expected - rows.length : 0 }
}

// Interpolate only a seek position. No inferred number is ever written to a capture.
export function locateGap(rows: Capture[], n: number, duration: number) {
  let left = 0, right = duration, start = 0, end = Infinity
  for (const row of rows) {
    const value = row.scan?.number
    if (!value) continue
    if (value < n && value > start) { start = value; left = row.scan!.seconds ?? 0 }
    if (value > n && value < end) { end = value; right = row.scan!.seconds ?? duration }
  }
  if (!Number.isFinite(end)) end = n + 1
  return Math.max(0, Math.min(duration, left + (right - left) * (n - start) / (end - start)))
}

// A small local digit reader for a fixed, user-selected counter. Normalise each
// connected run of ink columns, then compare it to browser-rendered glyphs.
const cols = 12, lines = 18
interface Glyph { aspect: number; bits: Uint8Array }

function glyphs(ctx: CanvasRenderingContext2D) {
  const { width: w, height: h } = ctx.canvas
  const rgba = ctx.getImageData(0, 0, w, h).data
  const pixels = new Uint8Array(w*h)
  let low = 255, high = 0, sum = 0
  for (let i = 0; i < pixels.length; i++) {
    const p = pixels[i] = (rgba[i*4]*3 + rgba[i*4+1]*6 + rgba[i*4+2]) / 10
    low = Math.min(low, p)
    high = Math.max(high, p)
    sum += p
  }
  if (high - low < 55) return []
  const split = (low + high) / 2, dark = sum / pixels.length > split
  const ink = (x: number, y: number) => (pixels[y*w+x] < split) === dark
  const result: Glyph[] = []
  let start = -1, top = h, bottom = 0
  for (let x = 0; x <= w; x++) {
    let found = false
    if (x < w) for (let y = 0; y < h; y++) if (ink(x, y)) {
      found = true
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
    if (found && start < 0) start = x
    if (found || start < 0) continue
    const width = x-start, height = bottom-top+1
    if (height >= Math.max(8, h * 0.24) && width >= 2) {
      const bits = new Uint8Array(cols * lines)
      for (let j = 0; j < lines; j++) for (let i = 0; i < cols; i++) {
        bits[j*cols+i] = +ink(start + Math.floor((i+.5)*width/cols), top + Math.floor((j+.5)*height/lines))
      }
      result.push({ aspect: width/height, bits })
    }
    start = -1
    top = h
    bottom = 0
  }
  return result
}

function context() {
  const canvas = document.createElement('canvas')
  return canvas.getContext('2d', { willReadFrequently: true })!
}

function templates() {
  const ctx = context()
  ctx.canvas.width = 64
  ctx.canvas.height = 72
  const table = []
  for (const font of ['Arial', 'system-ui', 'Helvetica Neue', 'monospace']) for (const weight of [400, 600]) {
    ctx.font = `${weight} 52px ${font}`
    for (let i = 0; i < 10; i++) {
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, 64, 72)
      ctx.fillStyle = '#000'
      ctx.fillText(String(i), 8, 56)
      const [sample] = glyphs(ctx)
      if (sample) table.push({ digit: i, sample })
    }
  }
  return table
}

let table: ReturnType<typeof templates> | undefined
export function digitReader(region: Region) {
  const ctx = context()
  const ratio = region.width / region.height
  return (video: HTMLVideoElement) => {
    const w = video.videoWidth, h = video.videoHeight
    if (!w || !h || !Number.isFinite(ratio)) return
    const out = Math.min(384, Math.round(64 * ratio * w / h))
    if (out < 6) return
    if (ctx.canvas.width !== out || ctx.canvas.height !== 64) {
      ctx.canvas.width = out
      ctx.canvas.height = 64
    }
    ctx.drawImage(video, region.x*w, region.y*h, region.width*w, region.height*h, 0, 0, out, 64)
    const digits = glyphs(ctx)
    if (!digits.length || digits.length > 4) return
    table ??= templates()
    let number = 0
    for (const glyph of digits) {
      const scores = Array<number>(10).fill(2)
      for (const { digit, sample } of table) {
        let errors = 0
        for (let i = 0; i < sample.bits.length; i++) errors += sample.bits[i] ^ glyph.bits[i]
        scores[digit] = Math.min(scores[digit], errors/sample.bits.length + Math.abs(sample.aspect-glyph.aspect)*0.24)
      }
      const best = Math.min(...scores)
      const digit = scores.indexOf(best)
      scores[digit] = 2
      if (best > .22 || Math.min(...scores) - best < .022) return
      number = number * 10 + digit
    }
    return number || undefined
  }
}
