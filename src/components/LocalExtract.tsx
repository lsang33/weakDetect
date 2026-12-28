import { useEffect, useRef, useState } from 'react'
import { FileScan, ShieldCheck } from 'lucide-react'
import { MODULE_LABELS, type ExamModule } from '../models/exam'
import { localIntake, type LocalInput } from '../services/localIntake'

type Runner = (signal: AbortSignal, progress: (text: string) => void) => Promise<void>

export function LocalAction({ label, run, disabled, primary, onError }: {
  label: string; run: Runner; disabled?: boolean; primary?: boolean; onError: (text: string) => void
}) {
  const active = useRef<AbortController | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [message, setMessage] = useState('')
  useEffect(() => () => { active.current?.abort() }, [])
  async function start() {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setMessage('正在读取原件')
    dialog.current?.showModal()
    try {
      await run(controller.signal,setMessage)
    } catch (err) {
      onError(controller.signal.aborted ? '已停止本机提取' :
        err instanceof Error ? err.message : '本机提取失败，原图已保留')
    } finally {
      dialog.current?.close()
      active.current = null
    }
  }
  return <>
    <button type="button" className={primary ? 'intake-btn device-primary' : 'intake-btn'}
      disabled={disabled} onClick={start}><FileScan size={16}/>{label}</button>
    <dialog ref={dialog} aria-label="本机提取进度" className="device-progress"
      onCancel={e => { e.preventDefault(); active.current?.abort() }}>
      <h3 className="font-serif-cn text-base font-semibold">正在本机处理</h3>
      <p className="text-pine my-3 tabular" role="status">{message}</p>
      <p className="text-ink-muted leading-relaxed">请保持页面打开。图片不会上传，停止后已完成的草稿会保留。</p>
      <button type="button" className="intake-btn w-full mt-4" onClick={() => active.current?.abort()}>停止提取</button>
    </dialog>
  </>
}

export function LocalExtract({ input, onDone, onNote, disabled }: {
  input: LocalInput; onDone: (note: string) => void; onNote: (note: string) => void; disabled?: boolean
}) {
  const [subject, setSubject] = useState<ExamModule | ''>('')
  const [forceImage, setForceImage] = useState(false)
  const total = input.ids.length
  const isPaper = !!input.paper
  const all = isPaper && input.paper!.pages.filter(p => p.role==='exam').length === total
  const label = all ? `本机提取整卷 · ${total} 页` : `本机提取 ${total} 页`
  async function start(signal: AbortSignal, report: (message:string) => void) {
    const result = await localIntake({ ...input, module:subject || undefined, forceImage }, signal, report)
    if (result.count) onDone(result.note)
    else onNote(result.note)
  }
  return <div className="device-extract">
    <div className="flex gap-2 items-center justify-between">
      <span className="inline-flex items-center gap-1 font-semibold text-pine"><ShieldCheck size={15}/>本机处理</span>
      <span className="text-ink-muted text-[11px]">不上传 · 无需密钥</span>
    </div>
    <div className="flex items-center flex-wrap gap-2 mt-2">
      <select aria-label="本机提取科目" className="intake-input min-w-0 flex-1" value={subject} disabled={disabled}
        onChange={e => setSubject(e.target.value as ExamModule | '')}>
        <option value="">自动建议科目</option>
        {Object.entries(MODULE_LABELS).map(([key,value]) => <option key={key} value={key}>{value}</option>)}
      </select>
      <LocalAction label={label} run={start} primary disabled={disabled || !total} onError={onNote}/>
    </div>
    <details className="mt-2 leading-relaxed text-ink-muted">
      <summary className="cursor-pointer">优先读取 PDF 文字，图片逐页识别</summary>
      <p className="pt-1">先联网打开一次，资源缓存完成后可离线使用。照片、截图和扫描件较慢，建议先试一页。已有草稿和任务会跳过。</p>
      <label className="flex items-center gap-2 mt-1 py-1">
        <input type="checkbox" checked={forceImage} onChange={e => setForceImage(e.target.checked)}/>
        PDF 文字乱码时改用图片识别
      </label>
    </details>
  </div>
}

export function OfflineStatus() {
  const [status, setStatus] = useState('首次联网准备离线包')
  useEffect(() => {
    let mounted = true
    async function inspect() {
      try {
        if (!('serviceWorker' in navigator) || !('caches' in window)) throw new Error()
        await navigator.serviceWorker.ready
        const path = import.meta.env.BASE_URL+'ocr/'
        const required = ['worker.min.js','chi_sim.traineddata.gz','eng.traineddata.gz',
          'tesseract-core-lstm.wasm.js','tesseract-core-simd-lstm.wasm.js','tesseract-core-relaxedsimd-lstm.wasm.js']
        const cached = await Promise.all(required.map(s=>caches.match(path+s, {ignoreSearch:true})))
        if (mounted) setStatus(cached.every(Boolean) ? '离线识别包已就绪' : '识别包未缓存完整')
      } catch {
        if (mounted) setStatus('离线缓存不可用')
      }
    }
    void inspect()
    navigator.serviceWorker?.addEventListener('controllerchange',inspect)
    return () => {
      mounted = false
      navigator.serviceWorker?.removeEventListener('controllerchange',inspect)
    }
  }, [])
  return <span className="text-pine text-[11px]">{status}</span>
}
