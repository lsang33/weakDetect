import { preparePaper } from './paperPhoto'
import type { Worker as TextWorker } from 'tesseract.js'

export function aborted(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('已停止本机提取', 'AbortError')
}

function guarded<T>(operation: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const cancel = () => end(() => reject(new DOMException('已停止本机提取', 'AbortError')))
    const timer = window.setTimeout(() => end(() => reject(new Error('本页识别超时，请裁剪图片或减少页数重试'))), 120000)
    function end(done: () => void) {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      done()
    }
    signal.addEventListener('abort', cancel, { once:true })
    if (signal.aborted) cancel()
    operation.then(value => end(() => resolve(value)), err => end(() => reject(err)))
  })
}

// One worker per local action, even for a 100-page batch. No canvas is retained between pages.
export async function withDeviceReader<T>(signal: AbortSignal, report: (text: string) => void,
  run: (read: (image: Blob) => Promise<string>) => Promise<T>, paper = false) {
  let worker: Promise<TextWorker> | undefined
  async function init() {
    if (typeof WebAssembly === 'undefined' || typeof Worker === 'undefined') {
      throw new Error('当前浏览器不支持本机图片识别，可手动整理或换用新版浏览器')
    }
    report(paper ? '正在加载中文识别包' : '正在加载本机中英文识别包')
    const base = new URL(import.meta.env.BASE_URL + 'ocr/', window.location.origin).href
    const { createWorker, OEM, PSM } = await import('tesseract.js')
    aborted(signal)
    let fail!: (reason: Error) => void
    const initError = new Promise<never>((_,reject) => { fail = reject })
    const boot = createWorker(paper ? ['chi_sim'] : ['chi_sim','eng'], OEM.LSTM_ONLY, {
      workerPath: base + 'worker.min.js', workerBlobURL: false, corePath: base, langPath: base, cacheMethod: 'none',
      logger: info => { if (!signal.aborted && info.status === 'recognizing text') report(`本页识别 ${Math.round(info.progress*100)}%`) },
      errorHandler: () => fail(new Error('无法初始化本机识别包')),
    })
    const engine = await Promise.race([boot,initError])
    try {
      await engine.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, user_defined_dpi:'240' })
      return engine
    } catch (e) { await engine.terminate(); throw e }
  }

  async function read(image: Blob) {
    aborted(signal)
    worker ??= init()
    let engine: TextWorker
    try { engine = await guarded(worker,signal) }
    catch {
      aborted(signal)
      throw new Error('本机识别包未就绪，请联网打开一次应用，等缓存完成后重试。图片未上传。')
    }
    const url = URL.createObjectURL(image)
    const img = new Image()
    const canvas = document.createElement('canvas')
    try {
      img.src = url
      try { await guarded(img.decode(),signal) }
      catch {
        aborted(signal)
        throw new Error('浏览器无法解码此图，请从相册改选 JPEG、PNG 或截图。')
      }
      const longest = Math.max(img.naturalWidth,img.naturalHeight)
      // Preserve short screenshots at their native scale. Dense full pages
      // benefit from a consistent line height, with a slightly higher cap for photographs.
      const scale = longest >= 1300 ? (paper ? 2100 : 1920)/longest : Math.min(1.6, Math.max(1, 1000/longest))
      canvas.width = Math.max(1,Math.round(img.naturalWidth*scale))
      canvas.height = Math.max(1,Math.round(img.naturalHeight*scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('图像处理内存不足，请先关闭其他页面再试')
      context.fillStyle = '#fff'
      context.fillRect(0,0,canvas.width,canvas.height)
      context.drawImage(img,0,0,canvas.width,canvas.height)
      img.src = ''
      if (paper) preparePaper(canvas)
      const png = await guarded(new Promise<Blob>((resolve,reject) => canvas.toBlob(
        b => b ? resolve(b) : reject(new Error('图片转换失败')), 'image/png')),signal)
      canvas.width = canvas.height = 0
      const result = await guarded(engine.recognize(png), signal)
      return result.data.text.trim()
    } finally {
      img.removeAttribute('src')
      URL.revokeObjectURL(url)
      canvas.width = canvas.height = 0
    }
  }

  try { return await run(read) }
  finally { if (worker) void worker.then(w => w.terminate()).catch(() => {}) }
}
