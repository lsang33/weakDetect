import { useState, useRef } from 'react'
import { Camera, Image, X, RefreshCw, Crop } from 'lucide-react'
import ReactCrop, { type Crop as CropType } from 'react-image-crop'
import 'react-image-crop/dist/ReactCrop.css'
import { analyzeExamImage, analyzeExamImageBatch, type OcrResult } from '../services/ocrService'

const API_ERR = '请先在设置页填写通义千问 API Key'

/** canvas 裁切 */
function cropImage(image: HTMLImageElement, crop: CropType): Promise<File> {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas')
    const scaleX = image.naturalWidth / image.width
    const scaleY = image.naturalHeight / image.height
    canvas.width = crop.width * scaleX
    canvas.height = crop.height * scaleY
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(
      image,
      crop.x * scaleX, crop.y * scaleY, crop.width * scaleX, crop.height * scaleY,
      0, 0, canvas.width, canvas.height,
    )
    canvas.toBlob((blob) => {
      resolve(new File([blob!], 'crop.jpg', { type: 'image/jpeg' }))
    }, 'image/jpeg', 0.85)
  })
}

export function CameraCapture({ onResult, batchMode, onBatchResult }: {
  onResult: (result: OcrResult) => void
  batchMode?: boolean
  onBatchResult?: (results: OcrResult[]) => void
}) {
  const [status, setStatus] = useState<'idle' | 'crop' | 'analyzing' | 'done' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState('')
  const [imgSrc, setImgSrc] = useState('')
  const [crop, setCrop] = useState<CropType>()
  const imgRef = useRef<HTMLImageElement | null>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)

  function handlePick(ref: React.RefObject<HTMLInputElement | null>) {
    if (!localStorage.getItem('dashscope_key')) {
      setStatus('error'); setErrorMsg(API_ERR); return
    }
    ref.current?.click()
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const url = URL.createObjectURL(file)
    setImgSrc(url)
    setCrop({ unit: '%', width: 85, height: 65, x: 7.5, y: 0 })
    setStatus('crop')
    setErrorMsg('')
  }

  async function handleCrop() {
    if (!crop) return
    setStatus('analyzing')
    try {
      // 如果图片还没加载完，用 canvas 创建临时图片加载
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
      if (batchMode && onBatchResult) {
        const results = await analyzeExamImageBatch(croppedFile, localStorage.getItem('dashscope_key')!)
        setStatus('idle')
        onBatchResult(results)
      } else {
        const result = await analyzeExamImage(croppedFile, localStorage.getItem('dashscope_key')!)
        setStatus('done')
        onResult(result)
      }
    } catch (err) {
      setStatus('error')
      setErrorMsg(err instanceof Error ? err.message : '识别失败，请重试')
    }
  }

  function reset() {
    if (imgSrc) URL.revokeObjectURL(imgSrc)
    setStatus('idle'); setErrorMsg(''); setImgSrc(''); setCrop(undefined); imgRef.current = null
    if (cameraRef.current) cameraRef.current.value = ''
    if (galleryRef.current) galleryRef.current.value = ''
  }

  return (
    <div className="space-y-3">
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" onChange={handleFile} className="hidden" />
      <input ref={galleryRef} type="file" accept="image/*" onChange={handleFile} className="hidden" />

      {status === 'idle' && (
        <div className="flex gap-2">
          <button onClick={() => handlePick(cameraRef)}
            className="flex-1 py-2.5 rounded-lg bg-ink hover:bg-ink/90 active:scale-[0.98] text-paper text-xs font-semibold flex items-center justify-center gap-2 transition-all">
            <Camera size={16} /> 拍照识题
          </button>
          <button onClick={() => handlePick(galleryRef)}
            className="flex-1 py-2.5 rounded-lg border border-ink bg-paper-card hover:bg-paper-deep active:scale-[0.98] text-ink text-xs font-semibold flex items-center justify-center gap-2 transition-all">
            <Image size={16} /> 从相册选图
          </button>
        </div>
      )}

      {status === 'crop' && imgSrc && (
        <div className="bg-paper-card rounded-lg border border-rule overflow-hidden animate-fade-in">
          <div className="bg-paper-deep px-3 py-2 flex items-center gap-2 border-b border-rule">
            <Crop size={14} className="text-indigoSeal" />
            <span className="text-xs text-ink font-medium">拖动边框裁切题目区域</span>
          </div>
          <ReactCrop crop={crop} onChange={c => setCrop(c)} aspect={undefined} minWidth={40} minHeight={30} keepSelection>
            <img ref={imgRef} src={imgSrc} alt="" className="max-h-72 w-full object-contain bg-paper-deep" />
          </ReactCrop>
          <div className="p-3 flex gap-2 border-t border-rule">
            <button onClick={reset} className="flex-1 py-2 rounded-lg border border-rule bg-paper text-xs font-medium text-ink-muted">重新选择</button>
            <button onClick={handleCrop}
              className="flex-1 py-2 rounded-lg bg-ink text-paper text-xs font-semibold active:scale-[0.98] transition-all">
              确认识别
            </button>
          </div>
        </div>
      )}

      {status === 'analyzing' && (
        <div className="py-4 rounded-lg bg-paper-card border border-rule text-center animate-fade-in">
          <RefreshCw size={20} className="text-indigoSeal mx-auto animate-spin mb-2" />
          <p className="text-xs text-ink font-medium">正在识别题目内容...</p>
        </div>
      )}

      {status === 'done' && (
        <div className="py-3 rounded-lg bg-pine/10 border border-pine/30 text-center animate-fade-in">
          <p className="text-xs text-pine font-semibold">识别完成，表单已自动填写</p>
          <button onClick={reset} className="text-[11px] text-indigoSeal mt-1.5 underline">重新拍照</button>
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
