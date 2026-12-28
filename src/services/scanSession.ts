import { digitReader, type Region } from './scanNumbers'
import { lowDetail, PageDetector, sampleHeight, sampleWidth, type ScanKind, type ScanState } from './scanDetector'

export interface ScanFrame {
  image: Blob
  seconds: number
  weak: boolean
  number?: number
}

export interface ScanStatus {
  mode: 'opening' | 'preview' | 'running' | 'paused' | 'complete' | 'closed'
  hint?: ScanState
  saving?: boolean
  note?: string
}

function stop(stream: MediaStream | null) {
  stream?.getTracks().forEach(track => track.stop())
}

async function snapshot(video: HTMLVideoElement) {
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 2560 / Math.max(video.videoWidth, video.videoHeight))
  canvas.width = Math.round(video.videoWidth * scale)
  canvas.height = Math.round(video.videoHeight * scale)
  try {
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('无法保存画面，请重试')), 'image/jpeg', 0.94))
  } finally {
    canvas.width = canvas.height = 0
  }
}

/** Owns exactly one media source. No audio, network calls or recognition tasks. */
export class ScanSession {
  private video: HTMLVideoElement
  private fileUrl?: string
  private stream: MediaStream | null = null
  private timer?: number
  private timeout?: number
  private read?: ReturnType<typeof digitReader>
  private detector: PageDetector
  private preview: CanvasRenderingContext2D
  private status: ScanStatus = { mode: 'opening' }
  private report: (status: ScanStatus) => void
  private save: (frame: ScanFrame) => Promise<boolean>
  readonly kind: ScanKind

  constructor(video: HTMLVideoElement, kind: ScanKind, report: (status: ScanStatus) => void,
    save: (frame: ScanFrame) => Promise<boolean>) {
    this.video = video
    this.kind = kind
    this.report = report
    this.save = save
    this.detector = new PageDetector(kind)
    const canvas = document.createElement('canvas')
    canvas.width = sampleWidth
    canvas.height = sampleHeight
    this.preview = canvas.getContext('2d', { willReadFrequently: true })!
  }

  private update(next: ScanStatus) {
    if (this.status.mode === 'closed') return
    this.status = next
    this.report(next)
  }

  get hasRegion() { return !!this.read }

  setRegion(region?: Region) {
    this.read = region ? digitReader(region) : undefined
    if (this.video.readyState >= 2) return this.read?.(this.video)
  }

  async open(file?: File) {
    const video = this.video
    video.muted = true
    video.onloadeddata = () => {
      if (this.status.mode !== 'opening') return
      clearTimeout(this.timeout)
      this.update({ mode: 'preview' })
    }
    video.oncanplay = video.onloadeddata
    video.onerror = () => this.close(file ? '无法播放这段录屏，请换用可播放的视频或批量截图。' : '画面中断，请重新连接。')
    video.onended = () => {
      if (file) {
        this.pause()
        this.update({ mode: 'complete', saving: this.status.saving })
      } else this.close('视频来源已关闭。')
    }
    try {
      if (file) {
        this.fileUrl = URL.createObjectURL(file)
        video.preload = 'auto'
        video.src = this.fileUrl
        video.load()
      } else {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
          facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 },
        } })
        if (this.status.mode === 'closed') { stop(stream); return }
        this.stream = stream
        stream.getVideoTracks()[0].onended = () => this.close('相机已停止。')
        video.srcObject = stream
        await video.play()
      }
      if (this.status.mode === 'opening') {
        this.timeout = window.setTimeout(() => this.close('未能读取画面，请重新选择来源。'), 15000)
      }
    } catch {
      this.close(this.kind === 'paper'
        ? '无法打开相机，请检查权限和连接，或返回使用「拍摄试卷」。'
        : '无法打开录屏，请换用可播放的视频。')
    }
  }

  start(speed = 2) {
    if (!['paused', 'preview'].includes(this.status.mode) || this.status.saving) return
    this.detector.reset()
    this.update({ mode: 'running', hint: 'moving' })
    if (this.fileUrl) {
      try { this.video.playbackRate = speed }
      catch { this.pause('设备不支持此播放速度，请使用 1 倍。'); return }
      this.playRecording()
    }
    this.timer = window.setInterval(() => this.tick(), this.fileUrl ? 55 : 145)
  }

  private playRecording() {
    void this.video.play().catch(() => {
      if (this.status.mode === 'running') this.pause('播放失败，请重试或更换录屏。')
    })
  }

  pause(note?: string) {
    if (this.status.mode !== 'running') return
    clearInterval(this.timer)
    if (this.fileUrl) this.video.pause()
    this.update({ mode: 'paused', note, saving: this.status.saving })
  }

  seek(time: number) {
    if (!this.fileUrl || this.status.saving || this.status.mode === 'opening' || this.status.mode === 'closed' || !Number.isFinite(time)) return
    this.pause()
    this.video.currentTime = time
    this.update({ mode: 'paused' })
  }

  forget() {
    this.detector = new PageDetector(this.kind)
  }

  private frame() {
    this.preview.drawImage(this.video, 0, 0, sampleWidth, sampleHeight)
    return this.preview.getImageData(0, 0, sampleWidth, sampleHeight).data
  }

  private tick() {
    if (this.status.mode !== 'running' || this.status.saving || this.video.readyState < 2 || this.video.seeking) return
    try {
      const frame = this.frame()
      const hint = this.detector.inspect(frame, this.fileUrl ? this.video.currentTime * 1000 : performance.now(), this.read?.(this.video))
      if (hint === 'ready') void this.capture(frame)
      else if (this.status.hint !== hint) this.update({ mode: 'running', hint })
    } catch {
      this.pause('无法读取当前画面，请检查视频来源。')
    }
  }

  async capture(autoFrame?: Uint8ClampedArray) {
    if (this.status.saving || this.status.mode === 'closed') return
    if (this.video.readyState < 2 || this.video.seeking) {
      this.update({ ...this.status, note: '正在定位画面，稍后请再点一次。' })
      return
    }
    if (this.fileUrl) this.video.pause()
    this.update({ mode: this.status.mode, saving: true })
    try {
      const frame = autoFrame ?? this.frame()
      const seconds = this.video.currentTime
      const number = this.read?.(this.video)
      const weak = this.kind === 'paper' && lowDetail(frame)
      const image = await snapshot(this.video)
      const added = await this.save({ image, seconds, weak, number })
      this.detector.remember(frame, number)
      this.update({ mode: this.status.mode, hint: 'same', note: added ? undefined : '已有这张图片，已跳过。' })
      if (this.fileUrl && this.status.mode === 'running') this.playRecording()
    } catch (error) {
      this.pause()
      const note = error instanceof Error && error.name === 'QuotaExceededError'
        ? '本机空间不足，请先备份并释放空间。' : '保存失败，请检查本机空间后补拍。'
      this.update({ mode: this.status.mode, note })
    }
  }

  close(note?: string) {
    if (this.status.mode === 'closed') return
    clearTimeout(this.timeout)
    clearInterval(this.timer)
    const video = this.video
    video.onloadeddata = video.oncanplay = video.onerror = video.onended = null
    video.pause()
    this.stream?.getTracks().forEach(track => { track.onended = null })
    stop(this.stream)
    video.srcObject = null
    video.removeAttribute('src')
    video.load()
    if (this.fileUrl) URL.revokeObjectURL(this.fileUrl)
    this.update({ mode: 'closed', note })
  }
}
