import { photoTypes, photoFile } from '../services/heif'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { Archive, ArrowRight, Camera, ChevronDown, ChevronUp, FileText, Images, PenLine, Plus, ScanLine, ScanText, Star, Trash2 } from 'lucide-react'
import { db } from '../db'
import { MODULE_LABELS, QuestionType, type ExamModule } from '../models/exam'
import type { Capture, Draft, Job } from '../models/work'
import { acceptCaptures, applyNumbers, captureImage, compareChoices, pickScanPages, discardCapture, draftFrom, parseKey, stemKey } from '../services/intake'
import { enqueueImages, retryJobs } from '../services/batchDiagnosisQueue'
import { OriginalImage } from '../components/OriginalImage'
import { ExamScanner } from '../components/ExamScanner'
import { scanOrder } from '../services/scanNumbers'
import { LocalAction, LocalExtract, OfflineStatus } from '../components/LocalExtract'
import { localIntake, singleText } from '../services/localIntake'
import { localAnswers } from '../services/localText'
import { PaperShelf } from '../components/PaperShelf'
import { TaskPanel } from '../components/TaskPanel'

function message(e: unknown) {
  return e instanceof Error && e.name === 'QuotaExceededError'
    ? '本机存储不足，请先备份并释放空间。' : e instanceof Error ? e.message : '操作失败，请重试'
}

function changePage(id: string, edit: (row: Capture) => void) {
  return db.inbox.where('id').equals(id).modify(row => {
    edit(row)
    row.updatedAt = new Date()
  }).catch(e => window.alert(message(e)))
}

function Editor({ row, draft, index, duplicate }: { row: Capture; draft: Draft; index: number; duplicate: boolean }) {
  function set(patch: Partial<Draft>) {
    void changePage(row.id, m => { Object.assign(m.drafts[index], patch) })
  }
  return <div className="py-3 space-y-2 text-xs border-t border-rule">
    <div className="flex items-center gap-2">
      <label className="inline-flex items-center gap-1 shrink-0">
        <input type="checkbox" checked={draft.selected} onChange={e => set({ selected: e.target.checked })} />收录
      </label>
      <input aria-label="试卷题号" inputMode="numeric" className="intake-input w-16" placeholder="题号"
        defaultValue={draft.number} onChange={e => set({ number: e.target.value.trim() })} />
      <select aria-label="题目科目" className="intake-input flex-1 min-w-0" value={draft.module ?? ''}
        onChange={e => set({ module: e.target.value as ExamModule || undefined })}>
        <option value="">请选择科目</option>
        {Object.entries(MODULE_LABELS).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
      </select>
    </div>
    {draft.local && <div className="text-ink-muted space-y-1 leading-relaxed">
      <p>{draft.local.kind === 'pdf' ? 'PDF 文字' : '本机 OCR'} · {draft.local.section || '题目'} {draft.local.printed || '题号待核对'}
        {draft.local.printed && draft.local.printed !== draft.number && ` · 全卷第 ${draft.number} 题`}</p>
      {draft.local.note && <p className="text-ochre">{draft.local.note}</p>}
      {!!draft.local.related.length && <OriginalImage id={row.id} more={draft.local.related}/>}
    </div>}
    {duplicate && <p className="text-ochre">题库或本批已有相同题干，默认跳过。</p>}
    <textarea aria-label="题干与选项" rows={5} placeholder="输入或粘贴题干与选项" className="intake-input w-full leading-relaxed"
      defaultValue={draft.questionStem} onChange={e => set({ questionStem: e.target.value })} />
    <div className="grid grid-cols-2 gap-2">
      <label>正确答案<input className="intake-input w-full mt-1" placeholder="可稍后补" defaultValue={draft.correctAnswer}
        onChange={e => set({ correctAnswer: e.target.value })}/></label>
      <label>我的答案<input className="intake-input w-full mt-1" placeholder="选填" defaultValue={draft.myAnswer}
        onChange={e => set({ myAnswer: e.target.value })}/></label>
    </div>
    <input aria-label="考点" placeholder="考点（选填）" className="intake-input w-full"
      defaultValue={draft.knowledgePoint} onChange={e => set({ knowledgePoint: e.target.value })}/>
  </div>
}

function CaptureRow({ row, job, duplicates, onScan, onSave, onAnswers }: {
  row: Capture; job?: Job; duplicates: Set<string>; onScan: (answers?: boolean, personal?: boolean) => void; onAnswers: (text: string, personal?: boolean) => void; onSave: (allow: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const [localNote, setLocalNote] = useState('')
  async function answers(personal: boolean, signal: AbortSignal, notify: (text: string) => void) {
    const answerText = localAnswers(await singleText(row,signal,notify))
    if (signal.aborted) return
    await db.transaction('rw', db.inbox, db.jobs, async () => {
      const current = await db.inbox.get(row.id)
      if (!current || current.answerText || current.drafts.length || await db.jobs.get('ocr:'+row.id)) {
        throw new Error('页面已有草稿或识别任务，请核对')
      }
      await db.inbox.update(row.id, { answerText, personalSheet: personal, updatedAt: new Date() })
    })
    setLocalNote('已在本机读取，请核对题号和答案。')
  }
  const busy = job?.status === 'running' || job?.status === 'waiting'
  const ready = row.drafts.length > 0 || !!row.answerText
  const state = row.answerText ? row.personalSheet ? '答题卡 · 已识别' : '答案页 · 已识别' : ready ? `待确认 · ${row.drafts.length} 题` : busy ? job.status === 'waiting' ? '排队中' : '识别中' : job?.status === 'failed' ? '识别失败' : '待识别'
  const hasDuplicate = row.drafts.some(d => duplicates.has(stemKey(d.questionStem)))
  const selected = row.drafts.filter(d => d.selected).length
  return <article className="py-3">
    <div className="flex items-center gap-3">
      <button className="flex flex-1 items-center gap-3 text-left min-w-0" onClick={() => setOpen(!open)} aria-expanded={open}>
        <img className="w-12 h-16 object-cover object-top rounded border border-rule bg-white shrink-0" src={row.thumb} alt="试题缩略图"/>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1">
            <span className={ready ? 'text-pine' : job?.status === 'failed' ? 'text-vermilion' : 'text-indigoSeal'}>{state}</span>
            {row.scan?.number && <span className="text-pine"> · 题 {row.scan.number}</span>}
            {row.scan?.weak && !ready && <span className="text-ochre"> · 待查</span>}
            {row.type === QuestionType.DOUBTFUL && <span> · 存疑</span>}
            {row.starred && <Star size={12} fill="currentColor" className="text-ochre"/>}
          </div>
          <p className="text-sm font-semibold truncate my-1">{row.drafts[0]?.questionStem || row.name}</p>
          <p className="truncate text-[11px] text-ink-muted">{ready ? row.name : row.createdAt.toLocaleString('zh-CN')}{hasDuplicate ? ' · 疑似重复' : ''}</p>
        </div>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {!ready && !busy && <button className="intake-btn" onClick={() => onScan(!!job?.answerSheet, job?.personalSheet)}>{job?.status === 'failed' ? '云端重试' : '云端识别'}</button>}
    </div>
    {localNote && <p role="status" className="text-indigoSeal py-2">{localNote}</p>}
    {job?.error && !ready && <p className="text-vermilion mt-2">{job.error}</p>}
    {open && <div className="pt-2">
      <OriginalImage id={row.id} />
      <div className="flex flex-wrap items-center gap-1 mb-2">
        <button className="intake-chip" aria-pressed={row.type === QuestionType.DOUBTFUL}
          onClick={() => changePage(row.id, m => { m.type = m.type === QuestionType.MISTAKE ? QuestionType.DOUBTFUL : QuestionType.MISTAKE })}>存疑</button>
        <button className="intake-chip" aria-pressed={row.starred}
          onClick={() => changePage(row.id, m => { m.starred = !m.starred })}>收藏</button>
        <button className="intake-btn ml-auto" onClick={() => {
          if (confirm('删除本页和未收录的草稿？已入库的题目不会删除。')) void discardCapture(row.id).catch(e => alert(message(e)))
        }}><Trash2 size={13}/>删除本页</button>
      </div>
      {row.answerText && <div className="space-y-2">
        <p className="leading-relaxed">{row.answerText}</p>
        <button className="intake-btn" onClick={() => onAnswers(row.answerText!, row.personalSheet)}>{row.personalSheet ? '提取个人作答' : '提取匹配答案'}</button>
      </div>}
      {row.drafts.map((d, i) => <Editor key={i} row={row} draft={d} index={i} duplicate={duplicates.has(stemKey(d.questionStem))}/>)}
      {!busy && !row.answerText && <div className="flex flex-wrap gap-2 items-center">
        {!ready && <>
          {!job && <>
            <LocalAction label="本机提取本页" run={async (signal, notify) => {
              const result = await localIntake({rows:[row],ids:[row.id]},signal,notify)
              setLocalNote(result.note)
            }} onError={setLocalNote}/>
            <LocalAction label="本机读答案" run={(signal,notify)=>answers(false,signal,notify)} onError={setLocalNote}/>
            <LocalAction label="本机读作答" run={(signal,notify)=>answers(true,signal,notify)} onError={setLocalNote}/>
            <p className="w-full text-ink-muted">本机只匹配印刷的题号和答案，如 1A 2B。填涂卡请人工核对。</p>
          </>}
          <button className="intake-btn" onClick={() => onScan(true)}>云端 · <span>识别为答案页</span></button>
          <button className="intake-btn" onClick={() => onScan(true, true)}>云端 · <span>识别我的答题卡</span></button>
        </>}
        <button className="intake-btn" onClick={() => changePage(row.id, m => { m.drafts.push(draftFrom()) })}>
          <Plus size={13}/>{ready ? '补一题' : '手动整理'}</button>
        {ready && <button disabled={!selected} className="intake-btn dark flex-1" onClick={() => onSave(false)}>收录本页所选 {selected} 题</button>}
        {hasDuplicate && <button className="text-ochre underline" onClick={() => { if (confirm('允许收录本页勾选的重复题？')) onSave(true) }}>允许重复收录</button>}
      </div>}
    </div>}
  </article>
}

const emptyRows: Capture[] = []
const tabs = ['全部', '待识别', '待确认', '失败']
export function InboxPage() {
  const navigate = useNavigate()
  const [params, change] = useSearchParams()
  const tasks = params.get('tab') === 'tasks'
  const shelf = params.get('tab') === 'papers'
  const papers = useLiveQuery(() => db.papers.orderBy('createdAt').reverse().toArray(), []) ?? []
  const shared = params.get('shared')
  const handoff = useRef('')
  const [progress, setProgress] = useState('')
  const [notice, setNotice] = useState('')
  const [range, setRange] = useState('')
  const [numbers, setNumbers] = useState('')
  const matchPanel = useRef<HTMLDetailsElement>(null)
  const [personal, setPersonal] = useState('')
  const [answerKey, setAnswerKey] = useState('')
  const [starred, setStarred] = useState(false)
  const [type, setType] = useState(QuestionType.MISTAKE)
  const [tab, setTab] = useState(0)
  const [scanner, setScanner] = useState('')
  const [targets, setTargets] = useState('')
  const [batch, setBatch] = useState('')
  const [pageSize, setPageSize] = useState(20)
  const [revision, setRevision] = useState(0)
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)
  const rows = useLiveQuery(() => db.inbox.orderBy('createdAt').reverse().toArray(), []) ?? emptyRows
  const jobs = useLiveQuery(() => db.jobs.orderBy('createdAt').reverse().toArray(), []) ?? []
  const known = useLiveQuery(async () => new Set((await db.mistakes.toArray()).map(m => stemKey(m.questionStem)).filter(Boolean)), [])
  const duplicates = useMemo(() => {
    const seen = new Set(known), result = new Set<string>()
    for (const row of rows) for (const d of row.drafts) {
      const key = stemKey(d.questionStem)
      if (key && seen.has(key)) result.add(key)
      seen.add(key)
    }
    return result
  }, [known, rows])
  const jobMap = new Map(jobs.map(job => [job.id, job]))
  const groups = new Map<string, string>()
  for (const row of rows) groups.set(row.batch, row.scan?.title ?? row.name)
  const scope = rows.filter(r => !groups.has(batch) || r.batch === batch)
  const singleBatch = !!scope.length && scope.every(row => row.batch === scope[0].batch)
  const currentPaper = singleBatch ? papers.find(p => p.id === scope[0].batch) : undefined
  const singleScan = singleBatch && scope.every(row => row.scan)
  if (singleScan) scope.sort(scanOrder)
  const ready = scope.filter(r => r.drafts.length)
  const pending = scope.filter(r => !r.drafts.length && !r.answerText && !jobMap.has('ocr:' + r.id))
  const failed = scope.filter(r => jobMap.get('ocr:' + r.id)?.status === 'failed')
  const lists = [scope, pending, ready, failed]
  const selection = ready.flatMap(r => r.drafts).filter(d => d.selected)
  const running = jobs.filter(j => j.status === 'running' || j.status === 'waiting').length
  const camera = useRef<HTMLInputElement>(null), gallery = useRef<HTMLInputElement>(null), pdf = useRef<HTMLInputElement>(null)
  const capture = useCallback(async (files: File[]) => {
    if (busy.current || !files.length) return
    busy.current = true
    setProgress('正在保存到本机…')
    setNotice('')
    const group = crypto.randomUUID()
    let added = 0, skipped = 0, errors = 0, lastError = ''
    try {
      for (const [i, file] of files.entries()) {
        setProgress(`正在保存 ${i + 1} / ${files.length}`)
        try {
          if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
            const { importPdf } = await import('../services/pdfIntake')
            await importPdf(file, range, group, type, starred, (n, total, saved) => {
              if (saved) added++
              else skipped++
              setProgress(`正在保存试卷 ${n} / ${total} 页`)
            })
          } else {
            if (!file.type.startsWith('image/') && !/\.hei[cf]$/i.test(file.name)) throw new Error('请选择图片或 PDF')
            if (await captureImage(await photoFile(file,undefined,setProgress), file.name || '粘贴的截图', group, type, starred)) added++
            else skipped++
          }
        } catch (e) { errors++; lastError = message(e) }
      }
      setTab(0)
      setNumbers('')
      setAnswerKey('')
      setPersonal('')
      setTargets('')
      setBatch(added ? group : '')
      setNotice(`已存入 ${added} 页${skipped ? `，跳过 ${skipped} 张重复图片` : ''}${errors ? `，${errors} 个文件未完成 · ${lastError}` : ''}`)
    } finally {
      setProgress('')
      busy.current = false
    }
  }, [type, starred, range])
  useEffect(() => {
    if (tasks || scanner || shelf) return
    function paste(e: ClipboardEvent) {
      const files = Array.from(e.clipboardData?.files ?? [])
      if (files.length) { e.preventDefault(); void capture(files) }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  }, [capture, tasks, scanner, shelf])

  useEffect(() => {
    if (!shared || handoff.current === shared) return
    handoff.current = shared
    void (async () => {
      try {
        if (!/^[0-9a-f-]{36}$/i.test(shared)) throw new Error()
        const store = await caches.open('weakdetect-share-v1')
        const url = new URL(import.meta.env.BASE_URL + 'handoff/' + shared, location.origin)
        const response = await store.match(url)
        if (!response) throw new Error()
        const data = await response.formData()
        const files = data.getAll('images').filter((f): f is File => f instanceof File)
        await capture(files)
        await store.delete(url)
      } catch {
        setNotice('接收分享失败，请尝试从相册导入。')
      }
      change({}, { replace: true })
    })()
  }, [capture, shared, change])

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    void capture(Array.from(e.target.files ?? []))
    e.target.value = ''
  }

  async function scan(targets: Capture[], answerSheet = false, personalSheet = false) {
    if (!localStorage.getItem('dashscope_key')) { setNotice('原图已保存在本机。请先到设置填写通义千问 Key，或展开页面手动整理。'); return }
    try {
      const count = await enqueueImages(targets, answerSheet, personalSheet)
      setNotice(personalSheet ? '答题卡已加入队列，请核对识别的个人作答。' : answerSheet ? '答案页已加入队列，完成后展开该页提取答案' : `已加入 ${count} 页，识别结果请在「待确认」核对`)
      setTab(0)
    } catch (e) { setNotice(message(e)) }
  }

  async function save(ids: string[], allow = false) {
    setSaving(true)
    try {
      const { count, duplicates, incomplete } = await acceptCaptures(ids, allow)
      setNotice(`已收录 ${count} 题${duplicates ? `，${duplicates} 道重复题留在收件箱` : ''}${incomplete ? `，${incomplete} 道请补全科目与题干` : ''}`)
      setRevision(r => r + 1)
      if (batch && !await db.inbox.where('batch').equals(batch).count()) setBatch('')
    } catch (e) { setNotice(message(e)) } finally { setSaving(false) }
  }

  function fillAnswers(text: string, mine = false) {
    if (!batch && groups.size > 1) { setNotice('请先选定一个批次，避免不同试卷的题号混在一起。'); return }
    if (tab === 1 || tab === 3) { setTab(0); setNotice('已切换到全部，请再次提取。'); return }
    const visible = new Set(ready.flatMap(r => r.drafts.map(d => Number(d.number))))
    let matched: [number, string][]
    try { matched = [...parseKey(text)].filter(([n]) => visible.has(n)) }
    catch { setNotice('请核对答案页内容'); return }
    if (!matched.length || !matchPanel.current) {
      setNotice('当前范围没有对应题号，请先识别题目并核对批次')
      return
    }
    const fill = mine ? setPersonal : setAnswerKey
    fill(matched.map(([n, a]) => n + a).join(' '))
    matchPanel.current.open = true
    matchPanel.current.scrollIntoView({ block: 'center' })
    setNotice(`已提取 ${matched.length} 个可匹配答案，请核对后应用`)
  }

  async function fillMissingSubjects(subject: ExamModule) {
    try {
      let changed = 0
      await db.inbox.where('id').anyOf(ready.map(r=>r.id)).modify(row => {
        for (const draft of row.drafts) {
          if (!draft.local || draft.module || !draft.selected) continue
          draft.module = subject
          changed++
          row.updatedAt = new Date()
        }
      })
      setNotice(`已补全 ${changed} 道已勾选题的科目，原有科目未改动。`)
    } catch (e) { setNotice(message(e)) }
  }

  async function selectNumbers(compare = false) {
    if (!batch && groups.size > 1) { setNotice('请先选定一个批次。'); return }
    let note = '已按题号更新勾选和答案，请核对后收录。'
    try {
      await db.transaction('rw', db.inbox, async () => {
        const fresh = await db.inbox.bulkGet(ready.map(r => r.id))
        const updated = applyNumbers(fresh.filter((r): r is Capture => !!r), compare ? '' : numbers, answerKey, personal, compare)
        if (compare) {
          const all = updated.flatMap(r => r.drafts)
          const unknown = all.filter(d => compareChoices(d.correctAnswer, d.myAnswer) === undefined).length
          note = `已勾选 ${all.filter(d => d.selected).length} 道答案不一致的题，${unknown} 道无法比对的题保留待查。请核对后收录。`
        }
        await db.inbox.bulkPut(updated)
      })
      setRevision(r => r + 1)
      setTab(2)
      setNotice(note)
    } catch (e) { setNotice(message(e)) }
  }

  return <div className="intake animate-fade-in text-xs pb-6" onDragOver={e => e.preventDefault()}
    onDrop={e => { e.preventDefault(); if (!tasks && !scanner && !shelf) void capture(Array.from(e.dataTransfer.files)) }}>
    <button className="text-pine mb-3" onClick={()=>navigate('/bank')}>返回文本题库 · 此处为保留原件的旧版收件箱</button>
    <div className="flex items-center flex-wrap gap-x-3 sm:gap-x-5 border-b border-rule mb-4">
      <button className="intake-tab" aria-pressed={!tasks && !shelf} onClick={() => change({})}>收件箱 {rows.length || ''}</button>
      <button className="intake-tab" aria-pressed={shelf} onClick={() => change({ tab: 'papers' })}>试卷库 {papers.length || ''}</button>
      <button className="intake-tab" aria-pressed={tasks} onClick={() => change({ tab: 'tasks' })}>任务中心 {running || ''}</button>
      <button className="ml-auto flex items-center gap-1 text-ink-muted pb-3" onClick={() => navigate('/log')}><PenLine size={13}/>单题录入</button>
    </div>
    {tasks ? <TaskPanel jobs={jobs}/> : shelf ? <PaperShelf papers={papers} rows={rows} onInbox={(id, text) => {
      setBatch(id)
      setTab(0)
      setPageSize(20)
      setNotice(text)
      setNumbers('')
      setAnswerKey('')
      setPersonal('')
      setTargets('')
      change({})
    }}/> : <>
      {scanner && <ExamScanner batch={scanner} rows={rows} starred={starred} type={type} onFinish={async () => {
        setScanner('')
        const count = await db.inbox.where('batch').equals(scanner).count()
        if (!count) return
        setTab(0)
        setBatch(scanner)
        setPageSize(20)
        setNumbers('')
        setTargets('')
        setAnswerKey('')
        setPersonal('')
        setNotice(`本卷已存 ${count} 张，暂未发送识别。可先核对原图，再选择要识别的页面。`)
      }}/>}
      <section className="space-y-3 pb-5 border-b border-rule">
        <div className="flex items-baseline justify-between">
          <h2 className="font-serif-cn text-lg font-semibold">收下截图与试卷</h2>
          <OfflineStatus/>
        </div>
        <input ref={camera} hidden type="file" accept="image/*" capture="environment" onChange={pick}/>
        <input ref={gallery} hidden type="file" accept={photoTypes} multiple onChange={pick}/>
        <input ref={pdf} hidden type="file" accept="application/pdf" onChange={pick}/>
        <button className="scan-entry" disabled={!!progress || saving} onClick={() => setScanner(crypto.randomUUID())}>
          <ScanLine size={25}/><span><strong>整卷自动扫描</strong>纸卷连续拍摄 · 平板录屏提取</span><ArrowRight size={18}/>
        </button>
        <div className="grid grid-cols-3 gap-2">
          <button className="intake-source" disabled={!!progress} onClick={() => gallery.current?.click()}><Images/>批量截图</button>
          <button className="intake-source" disabled={!!progress} onClick={() => camera.current?.click()}><Camera/>拍摄试卷</button>
          <button className="intake-source" disabled={!!progress} onClick={() => pdf.current?.click()}><FileText/>导入 PDF</button>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-ink-muted mr-1">标记为</span>
          {[QuestionType.MISTAKE, QuestionType.DOUBTFUL].map(t => <button key={t} className="intake-chip" aria-pressed={type === t} onClick={() => setType(t)}>{t === QuestionType.MISTAKE ? '错题' : '存疑'}</button>)}
          <button className="intake-chip" aria-pressed={starred} onClick={() => setStarred(!starred)}><Star size={12}/>收藏</button>
        </div>
        <label className="flex items-center gap-3">PDF 页码
          <input className="intake-input flex-1 min-w-0" placeholder="默认全部，可填 1,3,5-8" value={range} onChange={e => setRange(e.target.value)}/>
        </label>
        <p className="text-ink-muted leading-relaxed">可粘贴或拖入图片。页码留空会保留原始 PDF，指定页码只存所选页图片。本机提取无需密钥。选择云端识别会将整页图发送给通义千问。</p>
        {progress && <p role="status" className="text-indigoSeal">{progress}，保存期间请保持页面打开</p>}
      </section>
      {notice && <p role="status" className="my-3 px-3 py-2 rounded-md bg-indigoSeal/5 text-indigoSeal leading-relaxed break-words">{notice}</p>}
      {rows.length === 0 ? <div className="text-center py-12 text-ink-muted">
        <ScanText className="mx-auto mb-3 text-ink-faint" size={32} strokeWidth={1.3}/>
        <p className="font-serif-cn text-base text-ink mb-2">还没有待整理的题目</p>
        <p>导入后可在本机拆题，再按题号挑出错题。</p>
      </div> : <section className="pt-4">
        {groups.size > 1 && <select className="intake-input mb-3 w-full" value={batch} aria-label="导入批次" onChange={e => { setBatch(e.target.value); setTargets(''); setPageSize(20); setTab(0); setAnswerKey(''); setPersonal(''); setNumbers('') }}>
          <option value="">所有批次</option>
          {[...groups].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>}
        {singleBatch && <div className="mb-4">
          {currentPaper ? <button className="intake-btn w-full" onClick={() => change({tab:'papers',paper:currentPaper.id})}>
            <Archive size={15}/>查看完整原卷 · {currentPaper.title}
          </button> : <button className="paper-save" disabled={!!progress || saving} onClick={() => change({ tab:'papers',archive:scope[0].batch })}>
            <Archive size={20}/><span><strong className="block text-sm">整卷归档</strong>保存本批 {scope.length} 页，可补成绩、只整理错题</span><ArrowRight size={16}/>
          </button>}
        </div>}
        {scope.some(r => r.renumbered) && <p className="text-ochre leading-relaxed mb-3">各题型独立编号，已按全卷次序从 1 连续编号。请用全卷题号填写错题和答案。</p>}
        {!singleBatch && <p className="text-ink-muted mb-3">选定一个批次，即可保存整套原卷。</p>}
        {singleScan && <div className="flex items-center gap-2 mb-3">
          <span className="font-semibold truncate flex-1">{scope[0].scan?.title}</span>
          {pending.length === scope.length && <button className="intake-btn" disabled={!!progress} onClick={() => setScanner(scope[0].batch)}>继续核对本卷</button>}
        </div>}
        <div className="flex flex-wrap gap-1 mb-3">
          {tabs.map((text, i) => <button key={text} className="intake-chip" aria-pressed={tab === i} onClick={() => setTab(i)}>{text} {lists[i].length}</button>)}
        </div>
        {!!pending.length && (tab === 0 || tab === 1) && <>
          {singleBatch && <LocalExtract input={{rows:scope, ids:pending.map(r=>r.id)}} disabled={!!progress || saving}
            onNote={setNotice} onDone={text => { setNotice(text); setTab(2); setRevision(n=>n+1) }}/>}
          {singleScan &&
            <details className="mb-3 border-b border-rule pb-3">
              <summary className="cursor-pointer font-semibold">只识别指定的{scope.some(r => r.scan?.numbered) ? '题号' : '画面序号'}</summary>
              <div className="pt-2 space-y-2">
                <p className="text-ink-muted">核对后填写编号，例如 2,8,12-15。其余图片保留在本机。</p>
                <div className="flex gap-2">
                  <input aria-label="指定识别编号" className="intake-input min-w-0 flex-1" value={targets} onChange={e => setTargets(e.target.value)}/>
                  <button className="intake-btn" disabled={!targets.trim()} onClick={() => {
                    try {
                      const chosen = pickScanPages(scope, pending, targets)
                      if (confirm(`将所选的 ${chosen.length} 张图片发送给通义千问识别？`)) void scan(chosen)
                    } catch (error) { setNotice(message(error)) }
                  }}>云端 · <span>识别指定图片</span></button>
                </div>
              </div>
            </details>}
          <button className="intake-btn w-full" onClick={() => {
            if (pending.some(r => r.scan) && pending.length > 5 &&
              !confirm(`将全部 ${pending.length} 张待处理图片发送给通义千问，预计至少 ${pending.length} 次识别。只需要部分图片时请取消，按编号选择。`)) return
            void scan(pending)
          }}><ScanText size={15}/>云端 · <span>识别待处理的 {pending.length} 页</span></button>
          <p className="text-ink-muted mt-2 leading-relaxed">含答案页或答题卡时，请先展开对应页，单独识别。</p>
        </>}
        {!!failed.length && tab === 3 && <button className="intake-btn" onClick={() => retryJobs(failed.map(r => 'ocr:' + r.id))}>重试失败图片</button>}
        {!!ready.length && (tab === 0 || tab === 2) && <>
          <details ref={matchPanel} className="my-3 border-y border-rule py-3">
            <summary className="cursor-pointer font-semibold">试卷选题与答案匹配</summary>
            <div className="space-y-2 pt-3">
              <label className="block">只勾选这些题号<input className="intake-input w-full mt-1" value={numbers} placeholder="例如 3,7,12-16" onChange={e => setNumbers(e.target.value)}/></label>
              <label className="block">按题号填入答案<input className="intake-input w-full mt-1" value={answerKey} placeholder="例如 3B 7A 12对" onChange={e => setAnswerKey(e.target.value)}/></label>
              <label className="block">我的作答<input className="intake-input w-full mt-1" value={personal} placeholder="例如 3A 7A 12错" onChange={e => setPersonal(e.target.value)}/></label>
              <p className="text-ink-muted leading-relaxed">应用到当前批次所有待确认页。比对时忽略上方勾选范围，只勾选标准答案与作答明确不一致的客观题。缺少答案的题留待核对。</p>
              <div className="flex flex-wrap gap-2">
                <button className="intake-btn" onClick={() => selectNumbers()}>应用题号与答案</button>
                <button className="intake-btn" onClick={() => selectNumbers(true)}>比对并只勾错题</button>
              </div>
            </div>
          </details>
          {currentPaper && <p className="text-ink-muted mb-2">按题号定位时只勾选识别到的目标题。请核对题号和选项后再收录。</p>}
          {ready.some(r=>r.drafts.some(d=>d.local)) && <p className="text-ink-muted mb-2">本机草稿先核对科目和题号。可展开单页修改，或在「试卷选题与答案匹配」按号勾选。</p>}
          {singleScan && <p className="text-ink-muted mb-2">整卷默认只勾选可比对且答案不一致的题。可按题号选择，也可展开逐题勾选。</p>}
          {selection.some(d=>d.local && !d.module) && <label className="flex gap-2 mb-2 items-center">
            补全所选缺失科目
            <select value="" className="intake-input flex-1 min-w-0" onChange={e=>{
              if (e.target.value) void fillMissingSubjects(e.target.value as ExamModule)
            }}>
              <option value="">请选择</option>
              {Object.entries(MODULE_LABELS).map(([k,v])=><option key={k} value={k}>{v}</option>)}
            </select>
          </label>}
          <button className="intake-btn dark w-full" disabled={!selection.length || saving} onClick={() => save(ready.map(r => r.id))}>
            收录所选 {selection.length} 题 <ArrowRight size={14}/>
          </button>
          <p className="text-ink-muted my-2">展开核对科目、题干与答案。未勾选的题保留在本机，缺答案可先收录。</p>
        </>}
        <div className="divide-y divide-rule">
          {lists[tab].slice(0, pageSize).map(row => <CaptureRow key={row.id + revision} row={row} duplicates={duplicates} job={jobMap.get('ocr:' + row.id)}
            onAnswers={fillAnswers} onScan={(answer, mine) => scan([row], answer, mine)} onSave={allow => save([row.id], allow)}/>)}
        </div>
        {pageSize < lists[tab].length && <button className="intake-btn w-full" onClick={() => setPageSize(pageSize + 20)}>显示更多</button>}
      </section>}
    </>}
  </div>
}
