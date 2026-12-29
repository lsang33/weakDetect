import { photoFile, photoTypes } from '../services/heif'
import { useState, useRef, useEffect, useCallback } from 'react'
import { Camera, Image, Images, X, RefreshCw, Crop, Zap } from 'lucide-react'
import ReactCrop, { type Crop as CropType } from 'react-image-crop'
import 'react-image-crop/dist/ReactCrop.css'
import { withDeviceReader } from '../services/deviceOcr'
import { extractQuestions } from '../services/localText'
import { analyzeExamImage, analyzeExamImageBatch, type OcrResult } from '../services/ocrService'

const API_ERR = '请先在设置页填写通义千问 API Key'

/** canvas 裁切（同时兼容 px 与 % 单位） */
function cropImage(image: HTMLImageElement, crop: CropType): Promise<File> {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas')
    const isPct = crop.unit === '%'
    const sx = isPct ? (crop.x / 100) * image.naturalWidth : crop.x * (image.naturalWidth / image.width)
    const sy = isPct ? (crop.y / 100) * image.naturalHeight : crop.y * (image.naturalHeight / image.height)
    const sw = isPct ? (crop.width / 100) * image.naturalWidth : crop.width * (image.naturalWidth / image.width)
    const sh = isPct ? (crop.height / 100) * image.naturalHeight : crop.height * (image.naturalHeight / image.height)

    canvas.width = Math.max(1, Math.round(sw))
    canvas.height = Math.max(1, Math.round(sh))
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
    canvas.toBlob((blob) => {
      resolve(new File([blob!], 'crop.jpg', { type: 'image/jpeg' }))
    }, 'image/jpeg', 0.85)
  })
}

export function CameraCapture({
  onResult,
  batchMode,
  onBatchResult,
  pastedFile,
  onPastedFileConsumed,
}: {
  onResult: (result: OcrResult) => void
  batchMode?: boolean
  onBatchResult?: (results: OcrResult[], failedCount?: number) => void
  pastedFile?: File | null
  onPastedFileConsumed?: () => void
}) {
  const [status, setStatus] = useState<'idle' | 'crop' | 'analyzing' | 'done' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState('')
  const [progressText, setProgressText] = useState('')
  const [imgSrc, setImgSrc] = useState('')
  const [crop, setCrop] = useState<CropType>()
  const imgRef = useRef<HTMLImageElement | null>(null)
  const rawFileRef = useRef<File | null>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  const multiGalleryRef = useRef<HTMLInputElement>(null)
  const cancelMultiRef = useRef(false)
  const [cloud, setCloud] = useState(() => !!localStorage.getItem('dashscope_key')?.trim() && localStorage.getItem('bank_ocr') !== 'local')
  const local = useRef<AbortController | null>(null)
  useEffect(() => () => { local.current?.abort() }, [])
  useEffect(() => () => { if (imgSrc) URL.revokeObjectURL(imgSrc) }, [imgSrc])

  async function readLocal(files: File[], multiple: boolean) {
    const ctrl = new AbortController()
    local.current = ctrl
    setStatus('analyzing')
    setErrorMsg('')
    const results: OcrResult[] = []
    let failures = 0
    let prefix = ''
    try {
      await withDeviceReader(ctrl.signal, s => setProgressText(prefix + s), async read => {
        for (const [i,file] of files.entries()) {
          prefix = `${i+1} / ${files.length} · `
          setProgressText(prefix+'本机识别')
          const text = await read(await photoFile(file,ctrl.signal,setProgressText))
          const { questions } = extractQuestions([{id:'local',text,image:true}])
          if (!questions.length) { failures++; continue }
          for (const {draft} of questions) {
            results.push({ number:draft.number, questionStem:draft.questionStem, correctAnswer:draft.correctAnswer,
              myAnswer:draft.myAnswer, module:draft.module ?? '', subCategory:'', knowledgePoint:'', difficulty:3 })
          }
        }
      })
      if (ctrl.signal.aborted) return
      if (!results.length) throw new Error('未读到清晰的题目，请检查裁切范围或手动填写。')
      if (onBatchResult && (batchMode || multiple || results.length>1)) {
        setStatus('idle')
        onBatchResult(results,failures)
      } else {
        if (results.length>1) throw new Error('图片包含多道题，请裁切到需要的一道再试。')
        setStatus('done')
        onResult(results[0])
      }
    } catch (e) {
      if (ctrl.signal.aborted) return
      setStatus('error')
      setErrorMsg(e instanceof Error ? e.message : '本机处理失败，请重试')
    } finally {
      if (local.current === ctrl) {
        local.current = null
        setProgressText('')
      }
    }
  }

  const openSingleFileForCrop = useCallback(async (file: File) => {
    local.current?.abort()
    const controller = new AbortController()
    local.current = controller
    try {
      file = await photoFile(file,controller.signal,s=>{setStatus('analyzing');setProgressText(s)})
      if (controller.signal.aborted) return
    } catch (err) {
      if (!controller.signal.aborted) {
        setStatus('error')
        setErrorMsg(err instanceof Error ? err.message : '照片解码失败')
      }
      return
    } finally {
      if (local.current === controller) { local.current=null; setProgressText('') }
    }
    rawFileRef.current = file
    setImgSrc(prev => {
      if (prev) URL.revokeObjectURL(prev)
      return URL.createObjectURL(file)
    })
    setCrop({ unit: '%', width: 92, height: 80, x: 4, y: 4 })
    setStatus('crop')
    setErrorMsg('')
  }, [])

  // 接收外部粘贴过来的图片文件
  useEffect(() => {
    if (!pastedFile) return
    const timer = setTimeout(() => {
      void openSingleFileForCrop(pastedFile)
      onPastedFileConsumed?.()
    }, 0)
    return () => clearTimeout(timer)
  }, [pastedFile, openSingleFileForCrop, onPastedFileConsumed])

  function handlePick(ref: React.RefObject<HTMLInputElement | null>) {
    if (cloud && !localStorage.getItem('dashscope_key')) {
      setStatus('error')
      setErrorMsg(API_ERR)
      return
    }
    ref.current?.click()
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    openSingleFileForCrop(file)
  }

  /** 多图连选：默认跳过逐张裁切，按队列批量 OCR（单张失败不影响其余） */
  async function handleMultiFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (files.length === 0) return
    if (!cloud) return readLocal(files, true)

    const apiKey = localStorage.getItem('dashscope_key')
    if (!apiKey) {
      setStatus('error')
      setErrorMsg(API_ERR)
      return
    }

    if (files.length === 1 && !onBatchResult) {
      openSingleFileForCrop(files[0])
      return
    }

    cancelMultiRef.current = false
    setStatus('analyzing')
    setErrorMsg('')

    const collected: OcrResult[] = []
    let failedCount = 0

    for (let i = 0; i < files.length; i++) {
      if (cancelMultiRef.current) break
      setProgressText(`正在识别第 ${i + 1} / ${files.length} 张截图...`)
      try {
        const res = await analyzeExamImage(await photoFile(files[i]), apiKey)
        collected.push(res)
      } catch {
        failedCount++
      }
    }

    setProgressText('')

    if (collected.length === 0) {
      setStatus('error')
      setErrorMsg(cancelMultiRef.current ? '已取消批量识别' : '所有图片均识别失败，请检查网络或 API Key')
      return
    }

    setStatus('idle')
    if (onBatchResult) {
      onBatchResult(collected, failedCount)
    } else if (collected[0]) {
      onResult(collected[0])
    }
  }

  async function runOcrOnFile(file: File) {
    if (!cloud) return readLocal([file], false)
    const apiKey = localStorage.getItem('dashscope_key')
    if (!apiKey) {
      setStatus('error')
      setErrorMsg(API_ERR)
      return
    }
    setStatus('analyzing')
    setProgressText('正在识别题目内容...')
    try {
      if (batchMode && onBatchResult) {
        const results = await analyzeExamImageBatch(file, apiKey)
        setStatus('idle')
        setProgressText('')
        onBatchResult(results, 0)
      } else {
        const result = await analyzeExamImage(file, apiKey)
        setStatus('done')
        setProgressText('')
        onResult(result)
      }
    } catch (err) {
      setStatus('error')
      setProgressText('')
      setErrorMsg(err instanceof Error ? err.message : '识别失败，请重试')
    }
  }

  async function handleCrop() {
    if (!crop) return
    setStatus('analyzing')
    setProgressText('正在裁切并识别...')
    try {
      let img = imgRef.current
      if (!img || !img.complete) {
        img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const i = document.createElement('img')
          i.onload = () => resolve(i)
          i.onerror = () => reject(new Error('图片加载失败'))
          i.src = imgSrc
        })
      }
      const croppedFile = await cropImage(img, crop)
      await runOcrOnFile(croppedFile)
    } catch (err) {
      setStatus('error')
      setProgressText('')
      setErrorMsg(err instanceof Error ? err.message : '识别失败，请重试')
    }
  }

  async function handleDirectOcr() {
    if (!rawFileRef.current) return
    await runOcrOnFile(rawFileRef.current)
  }

  function reset() {
    local.current?.abort()
    local.current = null
    cancelMultiRef.current = true
    if (imgSrc) URL.revokeObjectURL(imgSrc)
    setStatus('idle')
    setErrorMsg('')
    setProgressText('')
    setImgSrc('')
    setCrop(undefined)
    imgRef.current = null
    rawFileRef.current = null
    if (cameraRef.current) cameraRef.current.value = ''
    if (galleryRef.current) galleryRef.current.value = ''
    if (multiGalleryRef.current) multiGalleryRef.current.value = ''
  }

  return (
    <div className="space-y-2.5">
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" onChange={handleFile} className="hidden" />
      <input ref={galleryRef} type="file" accept={photoTypes} onChange={handleFile} className="hidden" />
      <input ref={multiGalleryRef} type="file" accept={photoTypes} multiple onChange={handleMultiFiles} className="hidden" />

      {(status==='idle' || status==='crop') && <div className="intake space-y-1.5">
        <div className="flex gap-2 text-xs">
          <button type="button" className="intake-chip" aria-pressed={!cloud} onClick={() => setCloud(false)}>本机识别</button>
          <button type="button" className="intake-chip" aria-pressed={cloud} onClick={() => setCloud(true)}>云端识别</button>
        </div>
        <p className="text-[11px] text-ink-muted">{cloud ? '所选图片会发送给通义千问，可能计费。多图选定后直接开始。' : '图片不上传。请校对题干、选项与科目，整卷可从「收录」导入文本题库。'}</p>
      </div>}
      {status === 'idle' && (
        <div className="space-y-2">
          <div className="flex gap-2">
            <button onClick={() => handlePick(cameraRef)}
              className="flex-1 py-2.5 rounded-lg bg-ink hover:bg-ink/90 active:scale-[0.98] text-paper text-xs font-semibold flex items-center justify-center gap-1.5 transition-all">
              <Camera size={15} /> 拍照
            </button>
            <button onClick={() => handlePick(galleryRef)}
              className="flex-1 py-2.5 rounded-lg border border-ink bg-paper-card hover:bg-paper-deep active:scale-[0.98] text-ink text-xs font-semibold flex items-center justify-center gap-1.5 transition-all">
              <Image size={15} /> 相册单图
            </button>
            {onBatchResult && (
              <button onClick={() => handlePick(multiGalleryRef)}
                className="flex-1 py-2.5 rounded-lg border border-indigoSeal bg-indigoSeal/10 hover:bg-indigoSeal/15 active:scale-[0.98] text-indigoSeal text-xs font-semibold flex items-center justify-center gap-1.5 transition-all">
                <Images size={15} /> 多图连选
              </button>
            )}
          </div>
          <p className="text-[11px] text-ink-faint text-center">
            平板截图推荐「多图连选」免裁切批量识别 · 也支持直接粘贴截图（Cmd+V）
          </p>
        </div>
      )}

      {status === 'crop' && imgSrc && (
        <div className="bg-paper-card rounded-lg border border-rule overflow-hidden animate-fade-in">
          <div className="bg-paper-deep px-3 py-2 flex items-center justify-between gap-2 border-b border-rule">
            <span className="flex items-center gap-1.5 text-xs text-ink font-medium">
              <Crop size={14} className="text-indigoSeal" /> 拖动边框裁切，或直接原图识别
            </span>
            <button onClick={reset} className="text-xs text-ink-faint hover:text-ink">重选</button>
          </div>
          <ReactCrop crop={crop} onChange={c => setCrop(c)} aspect={undefined} minWidth={40} minHeight={30} keepSelection>
            <img ref={imgRef} src={imgSrc} alt="" className="max-h-72 w-full object-contain bg-paper-deep" />
          </ReactCrop>
          <div className="p-3 flex gap-2 border-t border-rule">
            <button onClick={handleDirectOcr}
              className="flex-1 py-2 rounded-lg border border-indigoSeal bg-indigoSeal/10 text-indigoSeal text-xs font-semibold flex items-center justify-center gap-1 active:scale-[0.98] transition-all">
              <Zap size={13} /> 免裁切直识
            </button>
            <button onClick={handleCrop}
              className="flex-1 py-2 rounded-lg bg-ink text-paper text-xs font-semibold active:scale-[0.98] transition-all">
              裁切后识别
            </button>
          </div>
        </div>
      )}

      {status === 'analyzing' && (
        <div className="py-4 px-3 rounded-lg bg-paper-card border border-rule text-center animate-fade-in space-y-2">
          <RefreshCw size={20} className="text-indigoSeal mx-auto animate-spin" />
          <p className="text-xs text-ink font-medium tabular">{progressText || '正在识别题目内容...'}</p>
          {(progressText.includes('/') || progressText.includes('HEIC')) && (
            <button onClick={reset} className="text-[11px] text-vermilion underline">停止剩余识别</button>
          )}
        </div>
      )}

      {status === 'done' && (
        <div className="py-3 rounded-lg bg-pine/10 border border-pine/30 text-center animate-fade-in">
          <p className="text-xs text-pine font-semibold">识别完成，请核对自动填写的内容</p>
          <button onClick={reset} className="text-[11px] text-indigoSeal mt-1.5 underline">继续拍下一张</button>
        </div>
      )}

      {status === 'error' && (
        <div className="p-3 rounded-lg bg-vermilion/5 border border-vermilion/30 animate-fade-in">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs text-vermilion">{errorMsg}</p>
            <button onClick={reset}><X size={15} className="text-vermilion" /></button>
          </div>
          <button onClick={reset} className="text-[11px] text-vermilion underline mt-2">重试</button>
        </div>
      )}
    </div>
  )
}
