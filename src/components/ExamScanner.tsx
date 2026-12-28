import { useEffect, useRef, useState } from 'react'
import { Camera, ChevronRight, Crop, Film, Pause, Play, X } from 'lucide-react'
import type { QuestionType } from '../models/exam'
import type { Capture, ScanInfo } from '../models/work'
import { captureImage } from '../services/intake'
import type { ScanKind } from '../services/scanDetector'
import { ScanSession, type ScanStatus, type ScanFrame } from '../services/scanSession'
import { scanOrder, scanTime, type Region } from '../services/scanNumbers'
import { ScanReview } from './ScanReview'

const hints = {
  dark: '画面偏暗，请补光', empty: '未检测到足够的文字或图案', moving: '等待画面稳定',
  steady: '画面稳定，准备保存', same: '本页已拍，请翻页', ready: '正在保存',
}

function pointer(e: React.PointerEvent, video: HTMLVideoElement) {
  const rect = video.getBoundingClientRect()
  const scale = Math.min(rect.width/video.videoWidth, rect.height/video.videoHeight)
  const w = video.videoWidth * scale, h = video.videoHeight * scale
  const x = (rect.width - w)/2, y = (rect.height - h)/2
  const clamp = (n: number) => Math.max(0, Math.min(1, n))
  return { x: clamp((e.clientX-rect.left-x)/w), y: clamp((e.clientY-rect.top-y)/h), w, h, left: x, top: y }
}

export function ExamScanner({ batch, rows, type, starred, onFinish }: {
  batch: string; rows: Capture[]; type: QuestionType; starred: boolean; onFinish: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const session = useRef<ScanSession | null>(null)
  const pages = rows.filter(row => row.batch === batch && row.scan).sort(scanOrder)
  const initial = pages[0]?.scan
  const serial = useRef(Math.max(0, ...pages.map(row => row.scan!.order)))
  const replacement = useRef<Capture | null>(null)
  const [retake, setRetake] = useState<Capture | null>(null)
  const [kind, setKind] = useState<ScanKind | undefined>(initial?.kind)
  const [title, setTitle] = useState('')
  const [total, setTotal] = useState(initial?.expected?.toString() ?? '')
  const [status, setStatus] = useState<ScanStatus>({ mode: 'closed' })
  const [writing, setWriting] = useState(false)
  const [review, setReview] = useState(!!initial)
  const [speed, setSpeed] = useState(2)
  const [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0)
  const [area, setArea] = useState<Region>()
  const [drawing, setDrawing] = useState(false)
  const [detected, setDetected] = useState<number>()
  const origin = useRef<ReturnType<typeof pointer> | null>(null)
  const [rect, setRect] = useState<React.CSSProperties>()
  const paper = kind === 'paper'
  const running = status.mode === 'running'
  const closed = status.mode === 'closed'
  const opening = status.mode === 'opening'
  const completed = status.mode === 'complete'
  const saving = writing || status.saving
  const expected = Number(total) || 0
  const numbered = !!area || pages.some(p => p.scan?.numbered)
  const valid = !total || /^[1-9]\d{0,3}$/.test(total)
  const last = pages.at(-1)
  const [allowRegion, setAllowRegion] = useState(true)

  useEffect(() => {
    const el = dialog.current!
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    el.showModal()
    function interrupt() {
      const current = session.current
      if (current?.kind === 'paper') current.close('相机已关闭，已保存的页面仍在本机。')
      else current?.pause('已暂停，回到本页后可继续。')
    }
    function visibility() { if (document.hidden) interrupt() }
    window.addEventListener('pagehide', interrupt)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener('pagehide', interrupt)
      document.removeEventListener('visibilitychange', visibility)
      const current = session.current
      session.current = null
      current?.close()
      el.close()
    }
  }, [])

  useEffect(() => {
    const el = video.current
    if (!area || !el) return
    const resize = new ResizeObserver(() => {
      if (!el.videoWidth || !el.clientWidth || !el.clientHeight) return
      const scale = Math.min(el.clientWidth / el.videoWidth, el.clientHeight / el.videoHeight)
      const w = el.videoWidth * scale, h = el.videoHeight * scale
      setRect({ left: (el.clientWidth-w)/2 + area.x*w, top: (el.clientHeight-h)/2 + area.y*h,
        width: w*area.width, height: h*area.height })
    })
    resize.observe(el)
    return () => resize.disconnect()
  }, [area])

  function finish() {
    if (saving) return
    session.current?.close()
    onFinish()
  }

  function replace(row: Capture | null) {
    replacement.current = row
    setRetake(row)
  }

  function connect(source: ScanKind, recording?: File) {
    if (!video.current || !valid || saving) return
    session.current?.close()
    setKind(source)
    setAllowRegion(true)
    setReview(false)
    setStatus({ mode: 'opening' })
    setTime(0)
    setDuration(0)
    setArea(undefined)
    setDrawing(false)
    setRect(undefined)
    setDetected(undefined)
    const label = title.trim() || pages[0]?.scan?.title || (source === 'paper' ? '纸质试卷' : '平板录屏') +
      ' ' + new Date().toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    async function save(frame: ScanFrame) {
      const old = replacement.current
      const order = old?.scan?.order ?? serial.current + 1
      const scan: ScanInfo = { kind: source, order, title: label, expected: expected || undefined, weak: frame.weak }
      if (source === 'recording') {
        scan.seconds = frame.seconds
        scan.numbered = current.hasRegion || old?.scan?.numbered
        scan.number = frame.number ?? (current.hasRegion ? undefined : old?.scan?.number)
      }
      const name = label + ' · ' + (source === 'paper' ? `第 ${order} 页` : `画面 ${order} · ${scanTime(frame.seconds)}`)
      setWriting(true)
      try {
        const saved = await captureImage(frame.image, name, batch, old?.type ?? pages[0]?.type ?? type, old?.starred ?? pages[0]?.starred ?? starred, scan, old?.id)
        if (saved) {
          setAllowRegion(false)
          if (!old) serial.current = order
          else { replace(null); setReview(true) }
        }
        return saved
      } finally { setWriting(false) }
    }
    const current = new ScanSession(video.current, source, next => {
      if (session.current !== current) return
      setStatus(next)
      if (next.mode === 'complete' && !next.saving) setReview(true)
    }, save)
    session.current = current
    void current.open(recording)
  }

  function seek(t: number) {
    setReview(false)
    setTime(t)
    session.current?.seek(t)
  }

  function selectArea(e: React.PointerEvent, end: boolean) {
    if (!video.current || !origin.current) return
    const a = origin.current, b = pointer(e, video.current)
    const region = { x: Math.min(a.x,b.x), y: Math.min(a.y,b.y), width: Math.abs(a.x-b.x), height: Math.abs(a.y-b.y) }
    setRect({ left: a.left + region.x*a.w, top: a.top + region.y*a.h, width: region.width*a.w, height: region.height*a.h })
    if (end) {
      origin.current = null
      if (region.width*a.w < 5 || region.height*a.h < 5) { setRect(undefined); return }
      setArea(region)
      setDetected(session.current?.setRegion(region))
      setDrawing(false)
    }
  }

  const scrub = !paper && !running && !opening && !!duration && (status.mode === 'paused' || completed)
  function updateTime() {
    const v = video.current!
    setTime(v.currentTime || 0)
    setDuration(Number.isFinite(v.duration) ? v.duration : 0)
  }

  const prompt = saving ? '正在保存到本机…' : status.note || (opening ? '正在读取画面…' :
    drawing ? '拖动框住当前题号的数字，留出三位数宽度' :
    retake ? `准备替换 · ${retake.name}` :
    running ? (!paper && status.hint === 'same' ? '已提取，跳过相同画面' : hints[status.hint ?? 'moving']) :
    completed ? '提取结束，可拖动进度条补录' : status.mode === 'paused' ? '已暂停' :
    paper ? '固定设备，让整页清晰入镜' : '从当前画面开始，建议每题停留约 1 秒')

  return <dialog ref={dialog} aria-label="整卷自动扫描" className="scan-dialog" onCancel={e => { e.preventDefault(); finish() }}>
    <div className="scan-body">
      <header className="px-4 py-2 flex gap-3 items-center border-b border-rule">
        <h2 className="font-serif-cn font-semibold text-base">{review ? '核对整卷' : closed ? '整卷自动扫描' : paper ? '纸卷连扫' : '录屏提取'}</h2>
        <span className="ml-auto text-pine tabular" role="status">已存 {pages.length} 张</span>
        <button aria-label="关闭扫描并保留已存页面" className="p-2" disabled={!!saving} onClick={finish}><X size={19}/></button>
      </header>
      {closed && !review && <div className="p-5 space-y-4 overflow-auto">
        {status.note && <p role="alert" className="text-ochre">{status.note}</p>}
        {!pages.length && <div className="flex gap-2">
          <label className="flex-1 min-w-0">试卷名称
            <input className="intake-input w-full mt-1" placeholder="留空按时间命名" maxLength={50} value={title} onChange={e => setTitle(e.target.value)}/>
          </label>
          <label className="w-28">预计张数
            <input className="intake-input w-full mt-1" placeholder="选填" maxLength={4} inputMode="numeric" value={total} onChange={e => setTotal(e.target.value)}/>
          </label>
        </div>}
        {!valid && <p className="text-vermilion">预计张数请填 1 到 9999 的整数。</p>}
        {(!pages.length || paper) && <button className="scan-choice" disabled={!valid || !!saving} onClick={() => connect('paper')}>
          <Camera/><span><strong>{pages.length ? '重新打开相机' : '纸卷连扫'}</strong>固定手机或平板，翻一页、停一秒，自动拍下整页。</span><ChevronRight/>
        </button>}
        <input hidden ref={file} type="file" accept="video/*" onChange={e => {
          const source = e.target.files?.[0]
          if (source) connect('recording', source)
          e.target.value = ''
        }}/>
        {(!pages.length || !paper) && <button className="scan-choice" disabled={!valid || !!saving} onClick={() => file.current?.click()}>
          <Film/><span><strong>{pages.length ? '重新选择原录屏' : '导入录屏'}</strong>
            {pages.length ? '视频没有保存在应用中。请选同一段视频并定位至需补录的位置。' : '用系统录屏逐题翻阅，每屏停留约 1 秒。选择视频后可提取稳定画面。'}</span><ChevronRight/>
        </button>}
        <p className="text-ink-muted leading-relaxed">只在本机处理。仅保留选出的整张画面，请避开通知和私人信息。完成后自行选择是否发送识别。</p>
        {!!pages.length && <button className="intake-btn dark w-full" disabled={!!saving} onClick={() => setReview(true)}>核对已存页面</button>}
      </div>}
      <div className="scan-stage" hidden={closed || review}>
        <div className="scan-view">
          <video ref={video} playsInline muted disablePictureInPicture aria-label="预览画面"
            onTimeUpdate={updateTime} onDurationChange={updateTime} onLoadedMetadata={updateTime}
            onSeeked={() => { updateTime(); if (area) setDetected(session.current?.setRegion(area)) }}/>
          {drawing && <div className="absolute inset-0 touch-none cursor-crosshair" onPointerDown={e => {
            e.currentTarget.setPointerCapture(e.pointerId)
            origin.current = pointer(e, video.current!)
          }} onPointerMove={e => selectArea(e, false)} onPointerUp={e => selectArea(e, true)}
            onPointerCancel={() => { origin.current = null; setRect(undefined) }}/>}
          {rect && (drawing || (area && !running && allowRegion)) && <div className="absolute pointer-events-none border-2 border-emerald-400 bg-emerald-400/10" style={rect}/>}
          {paper && !opening && <div className="scan-guide" data-steady={status.hint === 'steady' || status.hint === 'same'}/>}
        </div>
        <div className="scan-controls">
          <p className="font-semibold text-sm break-words" role="status">{prompt}</p>
          {!paper && !opening && <>
            <div className="flex items-center gap-2 tabular">
              {scanTime(time)}
              <input aria-label="录屏位置" type="range" min="0" max={duration || 1} step="0.05" value={Math.min(time, duration || 1)}
                disabled={!duration || !!saving} className="flex-1 min-w-0 h-6" onChange={e => seek(Number(e.target.value))}/>
              {duration ? scanTime(duration) : '时长未知'}
              <select className="intake-input" aria-label="提取速度" value={speed} disabled={running} onChange={e => setSpeed(Number(e.target.value))}>
                <option value="1">1 倍</option><option value="2">2 倍</option><option value="3">3 倍</option>
              </select>
            </div>
            {scrub && !drawing && <div className="flex gap-2 justify-center items-center tabular">
              <button className="intake-btn" disabled={!!saving} onClick={() => seek(Math.max(0,time-.2))}>退 0.2 秒</button>
              <span>{time.toFixed(2)} 秒</span>
              <button className="intake-btn" disabled={!!saving} onClick={() => seek(Math.min(duration,time+.2))}>进 0.2 秒</button>
            </div>}
            {!running && allowRegion && <div className="flex gap-2 items-center flex-wrap">
              <button className="intake-chip" disabled={!!saving} onClick={() => {
                setDrawing(!drawing); setRect(undefined); setArea(undefined); setDetected(undefined); session.current?.setRegion()
              }}><Crop size={14}/>{drawing ? '取消框选' : area ? '重新框选' : '框选题号'}</button>
              {area ? <><span>{detected ? `读到 ${detected}` : '未读出，请重新框选'}</span>
                <button className="text-indigoSeal underline" onClick={() => { setArea(undefined); session.current?.setRegion() }}>清除</button></> :
                !drawing && <span className="text-ink-muted">可选 · 固定位置的数字可检查缺号</span>}
            </div>}
          </>}
          {!opening && <div className="flex flex-wrap items-center gap-2">
            {retake ? <button className="intake-btn" onClick={() => replace(null)} disabled={!!saving}>取消替换</button> :
              !completed && <button className="intake-btn dark flex-1" disabled={!!saving || drawing}
                onClick={() => running ? session.current?.pause() : session.current?.start(speed)}>
                {running ? <Pause size={15}/> : <Play size={15}/>}
                {running ? '暂停' : status.mode === 'paused' ? '继续扫描' : paper ? '开始连扫' : '开始提取'}
              </button>}
            <button className={retake ? 'intake-btn dark flex-1' : 'intake-btn'} disabled={!!saving || drawing}
              onClick={() => session.current?.capture()}>{retake ? '替换本页' : paper ? '手动拍摄' : '补入此帧'}</button>
            <button className="intake-btn" disabled={!!saving || drawing || !last || !!retake} onClick={() => {
              session.current?.pause()
              setReview(true)
            }}>{last && <img alt="" className="w-5 h-6 object-cover" src={last.thumb}/>}核对</button>
          </div>}
        </div>
      </div>
      {review && <ScanReview pages={pages} expected={expected} numbered={numbered} paper={paper} duration={closed ? 0 : duration}
        onBack={() => setReview(false)} onFinish={finish} onSeek={seek} onDelete={() => session.current?.forget()}
        onRetake={row => {
          replace(row)
          setReview(false)
          if (!paper) seek(row.scan?.seconds ?? 0)
          else if (closed) connect('paper')
        }}/>}
    </div>
  </dialog>
}
