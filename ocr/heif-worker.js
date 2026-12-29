// A disposable worker per photo keeps the decoder and its WASM heap out of the
// main thread and lets the caller release them before starting OCR.
importScripts('libheif-bundle.js')
const decoder = libheif()

// Average blocks before transferring pixels. Never allocate a full 24/48 MP
// canvas on the UI thread, even on browsers without OffscreenCanvas.
function reduce(data, width, height) {
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 3072))
  if (step === 1) return { data, width, height }
  const w = Math.floor(width / step), h = Math.floor(height / step)
  const output = new Uint8ClampedArray(w * h * 4)
  const area = step * step
  for (let y = 0, to = 0; y < h; y++) {
    for (let x = 0; x < w; x++, to += 4) {
      let r = 0, g = 0, b = 0
      for (let j = 0; j < step; j++) {
        let from = ((y * step + j) * width + x * step) * 4
        for (let k = 0; k < step; k++, from += 4) {
          r += data[from]
          g += data[from + 1]
          b += data[from + 2]
        }
      }
      output[to] = r / area
      output[to + 1] = g / area
      output[to + 2] = b / area
      output[to + 3] = 255
    }
  }
  return { data: output, width: w, height: h }
}

self.onunhandledrejection = () => self.postMessage({ error: 'decode' })
self.onmessage = async ({ data: file }) => {
  let images = []
  try {
    const lib = await decoder
    images = new lib.HeifDecoder().decode(new Uint8Array(await file.arrayBuffer()))
    const photo = images.find(i => i.is_primary()) ?? images[0]
    if (!photo) throw new Error()
    const width = photo.get_width(), height = photo.get_height()
    if (width < 1 || height < 1 || width * height > 52000000 || Math.max(width,height) > 16384) {
      self.postMessage({ error: 'size' })
      return
    }
    const data = new Uint8ClampedArray(width * height * 4)
    const ok = await new Promise(resolve => photo.display({ data, width, height }, resolve))
    if (!ok) throw new Error()
    const result = reduce(data, width, height)
    self.postMessage(result, [result.data.buffer])
  } catch {
    self.postMessage({ error: 'decode' })
  } finally {
    for (const image of images) image.free()
  }
}
