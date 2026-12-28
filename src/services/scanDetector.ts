/** Only the centre of a small preview is compared. The saved picture is always the full frame. */
export const sampleWidth = 144
export const sampleHeight = 192
const W = sampleWidth, H = sampleHeight
export type ScanKind = 'paper' | 'recording'
export type ScanState = 'dark' | 'empty' | 'moving' | 'steady' | 'same' | 'ready'

interface Sample {
  pixels: Uint8Array
  edges: Uint8Array
  energy: number
  mean: number
}

function describe(rgba: Uint8ClampedArray): Sample {
  const pixels = new Uint8Array(W * H), edges = new Uint8Array(W * H)
  let sum = 0, energy = 0
  for (let i = 0; i < pixels.length; i++) {
    const k = 4 * i
    pixels[i] = (rgba[k] * 3 + rgba[k + 1] * 6 + rgba[k + 2]) / 10
    sum += pixels[i]
  }
  // Ignore status bars, page margins and subtle camera noise.
  for (let y = 16; y < H - 16; y++) for (let x = 9; x < W - 9; x++) {
    const i = y * W + x
    const contrast = Math.abs(4 * pixels[i] - pixels[i-1] - pixels[i+1] - pixels[i-W] - pixels[i+W]) / 4
    edges[i] = Math.max(0, Math.min(90, contrast) - 7)
    energy += edges[i]
  }
  return { pixels, edges, energy, mean: sum / pixels.length }
}

// Requiring a stable interval against one reference also rejects a slow continuous scroll.
function moving(a: Sample, b: Sample, paper: boolean) {
  const threshold = paper ? 22 : 12
  let changed = 0
  const limit = paper ? 290 : 70
  for (let y = 16; y < H - 16; y++) for (let x = 9; x < W - 9; x++) {
    const i = y * W + x
    if (Math.abs(a.pixels[i] - b.pixels[i]) > threshold && ++changed >= limit) return true
  }
  return false
}

function samePage(a: Sample, b: Sample, paper: boolean) {
  if (!paper) return !moving(a, b, false)
  // Match printed detail with a small allowance for a vibrating camera stand.
  const budget = (a.energy + b.energy) * 0.3
  for (const offset of [0, -1, 1, -W, W, -W-1, -W+1, W-1, W+1]) {
    let diff = 0
    for (let i = 15 * W; i < (H - 15) * W && diff < budget; i++) {
      diff += Math.abs(a.edges[i] - b.edges[i + offset])
    }
    if (diff >= budget) continue
    // Same layout can have almost identical edge maps. Check ink changes
    // independently, ignoring shifts in overall brightness from autofocus.
    let changed = 0
    const exposure = a.mean - b.mean
    for (let y = 16; y < H - 16 && changed < 460; y++) for (let x = 9; x < W - 9; x++) {
      const i = y*W + x
      if (Math.abs(a.pixels[i] - b.pixels[i + offset] - exposure) > 36) changed++
    }
    if (changed < 460) return true
  }
  return false
}

export function lowDetail(frame: Uint8ClampedArray) {
  const s = describe(frame)
  return s.mean < 60 || s.energy < 24000
}

export class PageDetector {
  private anchor?: Sample
  private since = 0
  private last = -Infinity
  private samples = 0
  private recent: {sample: Sample; number?: number}[] = []
  private paper: boolean
  private anchorNumber?: number

  constructor(kind: ScanKind) {
    this.paper = kind === 'paper'
  }

  reset() {
    this.anchor = undefined
    this.last = -Infinity
  }

  remember(frame: Uint8ClampedArray, number?: number) {
    this.recent.unshift({ sample: describe(frame), number })
    // On paper the same layout often returns every other page. Compare only to
    // the sheet currently under the camera, so a later page is not dropped.
    this.recent.length = Math.min(this.paper ? 1 : 4, this.recent.length)
    this.reset()
  }

  inspect(frame: Uint8ClampedArray, ms: number, number?: number): ScanState {
    const current = describe(frame)
    if (this.paper && current.mean < 55) { this.reset(); return 'dark' }
    if (current.energy < (this.paper ? 11000 : 3800)) { this.reset(); return 'empty' }
    if (!this.anchor || this.anchorNumber !== number || ms < this.last || ms - this.last > 550 || moving(current, this.anchor, this.paper)) {
      this.anchor = current
      this.anchorNumber = number
      this.since = ms
      this.samples = 1
    } else {
      this.samples++
    }
    this.last = ms
    if (this.recent.some(prev => (!number || !prev.number || prev.number === number) && samePage(prev.sample, current, this.paper))) return 'same'
    if (this.samples < 2) return 'moving'
    return this.samples >= 3 && ms - this.since >= (this.paper ? 850 : 420) ? 'ready' : 'steady'
  }
}
