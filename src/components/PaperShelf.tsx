import { imageBlob } from '../db/originals'
import { useState } from 'react'
import { Archive, ArrowLeft, ArrowRight, Check, ChevronRight, Download, FileText, Pencil, Plus, ScanText, Trash2 } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import type { Capture, Paper, PaperPage, PaperStats } from '../models/work'
import { db } from '../db'
import { correctCount, draftPaper, mapPageStarts, pagesForNumbers, paperTotals, parseResults, resultFields, type ResultFields } from '../services/paperCore'
import { deletePaper, openPages, savePaper } from '../services/papers'
import { parseNumbers } from '../services/intake'
import { readPaperReport } from '../services/ocrService'
import { LocalAction, LocalExtract } from './LocalExtract'
import { singleText } from '../services/localIntake'
import { localAnswers, localScore } from '../services/localText'
import { Photo } from './OriginalImage'

const roles = { exam: '试题页', report: '成绩单', answers: '答案页', personal: '答题卡', other: '其他页' }
const rate = (correct: number, total: number) => `${Math.round(correct * 1000 / total) / 10}%`

function errorText(e: unknown) {
  return e instanceof Error ? e.message : '操作失败，请重试'
}

function summary(stats: PaperStats) {
  const correct = correctCount(stats)
  if (correct !== undefined) return `答对 ${correct} / ${stats.total} · ${rate(correct, stats.total!)}`
  return [stats.total && `共 ${stats.total} 题`, stats.wrong !== undefined && `答错 ${stats.wrong}`,
    stats.blank !== undefined && `未答 ${stats.blank}`].filter(Boolean).join(' · ') || '成绩待补'
}

function ResultEditor({ paper, create, onSave, onCancel }: {
  paper: Paper; create: boolean; onSave: (paper: Paper) => void; onCancel: () => void
}) {
  const [title, setTitle] = useState(paper.title)
  const [pages, setPages] = useState(paper.pages)
  const [fields, setFields] = useState(() => resultFields(paper.stats))
  const [report, setReport] = useState(pages.find(p => p.role === 'report')?.id ?? '')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const projection = (() => {
    try { return summary(parseResults(fields)) } catch { return '请核对题数与题号' }
  })()
  function field(key: keyof ResultFields, label: string, placeholder: string, numeric = false) {
    return <label className="block min-w-0">{label}
      <input className="intake-input block mt-1 w-full" value={fields[key]} inputMode={numeric ? 'numeric' : 'text'}
        maxLength={numeric ? 4 : undefined} disabled={busy} placeholder={placeholder}
        onChange={e => setFields({ ...fields, [key]: e.target.value })}/>
    </label>
  }

  async function read() {
    const key = localStorage.getItem('dashscope_key')
    if (!key) { setError('请先配置通义千问 Key，或手动填写成绩。'); return }
    if (!confirm('只将选中的一张成绩单发送给通义千问。结果会预填到表单，核对后再保存。')) return
    setBusy(true)
    setError('')
    try {
      const row = await db.originals.get(report)
      if (!row) throw new Error('成绩单原件缺失')
      const result = await readPaperReport(imageBlob(row), key)
      setFields({ ...fields, ...Object.fromEntries(Object.entries(result).filter(([,v]) => v !== '')) })
      setNotice('已预填能读到的成绩，请对照原图核对。未读到的字段保持原值。')
    } catch (e) { setError(errorText(e)) }
    finally { setBusy(false) }
  }

  async function save() {
    setBusy(true)
    try {
      const saved = await savePaper({ ...paper, title, stats: parseResults(fields), pages }, create)
      onSave(saved)
    } catch (e) { setError(errorText(e)) }
    finally { setBusy(false) }
  }
  return <section className="space-y-4">
    <div className="flex justify-between gap-2 items-center">
      <h2 className="font-serif-cn text-lg font-bold">{create ? '整卷归档' : '编辑试卷'}</h2>
      <button className="intake-btn" disabled={busy} onClick={onCancel}>取消</button>
    </div>
    <div className="flex items-center gap-3">
      <img className="w-12 h-16 border border-rule object-contain bg-white" alt="试卷首页" src={pages[0].thumb}/>
      <label className="flex-1 min-w-0">试卷名称<input className="intake-input w-full mt-1" value={title}
        maxLength={80} disabled={busy} onChange={e => setTitle(e.target.value)}/></label>
    </div>
    <p className="leading-relaxed text-ink-muted">共 {pages.length} 张图片{pages.some(p => p.pdf) ? '，保留完整 PDF 文件' : ''}。可直接归档，稍后补成绩。未处理原图移入试卷库，现有草稿和任务保留。</p>
    {pages.some(p=>p.renumbered) && <p className="text-ochre">试卷分题型重编号，错题号请按全卷连续序号填写。</p>}
    <div className="border-y border-rule py-4 space-y-3">
      <h3 className="font-semibold text-sm">成绩与错题号 <span className="text-ink-muted font-normal text-xs">选填</span></h3>
      <details>
        <summary className="cursor-pointer text-indigoSeal py-1">从本卷选一张成绩单</summary>
        <div className="mt-2 flex gap-2">
          <select className="intake-input flex-1 min-w-0" aria-label="成绩单所在页" value={report} disabled={busy}
            onChange={e => {
              const id = e.target.value
              setPages(pages.map((p, i) => {
                if (p.id === id) return { ...p, role: 'report' }
                if (p.id !== report) return p
                return { ...p, role: paper.pages[i].role === 'report' ? 'exam' : paper.pages[i].role }
              }))
              setReport(id)
            }}>
            <option value="">没有成绩单</option>
            {pages.map((p,i) => <option key={p.id} value={p.id}>第 {i+1} 页 · {p.name}</option>)}
          </select>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <LocalAction label="本机读取成绩" disabled={busy || !report} onError={setError} run={async (signal, notify) => {
            const page = pages.find(p=>p.id===report)!
            const result = localScore(await singleText(page,signal,notify))
            if (signal.aborted) return
            setError('')
            setFields({ ...fields, ...Object.fromEntries(Object.entries(result).filter(([,v]) => v !== '')) })
            setNotice('已在本机预填可识别的数字，请对照原件核对。')
          }}/>
          <button className="intake-btn" disabled={busy || !report} onClick={read}>云端 · <span>只识别成绩单</span></button>
        </div>
        <p className="mt-2 text-ink-muted leading-relaxed">保存后标为成绩单，排除在试题识别之外。本机读取只匹配带文字标签的数字。选择云端会单独请求通义千问。</p>
        {report && <div className="mt-2"><Photo key={report} id={report}/></div>}
      </details>
      {notice && <p role="status" className="text-indigoSeal">{notice}</p>}
      <div className="grid grid-cols-3 gap-2">
        {field('total','总题数','如 130',true)}{field('wrong','答错数','不含未答',true)}{field('blank','未答数','全答填 0',true)}
      </div>
      {field('wrongNumbers','答错题号','例如 3,9,17-21')}{field('blankNumbers','未答题号','例如 125-130')}
      <p className="text-ink-muted leading-relaxed">题数留空时按已填题号计数。只记部分题号时请填实际题数。未答计入总题数。</p>
      <p className="text-pine font-semibold text-sm tabular">{projection}</p>
    </div>
    {error && <p role="alert" className="text-vermilion">{error}</p>}
    <button className="intake-btn dark w-full" disabled={busy || !title.trim()} onClick={save}>
      <Archive size={16}/>{busy ? '处理中…' : create ? '保存到试卷库' : '保存修改'}
    </button>
  </section>
}

function PaperReader({ paper, onEdit, onBack, onOpen }: {
  paper: Paper; onEdit: () => void; onBack: () => void; onOpen: (message: string) => void
}) {
  const [selection, setSelection] = useState<string[]>([])
  const [wanted, setWanted] = useState<number[]>([])
  const [query, setQuery] = useState('')
  const [starts, setStarts] = useState('')
  const [focus, setFocus] = useState(0)
  const [numbers, setNumbers] = useState(paper.pages[0].numbers)
  const [role, setRole] = useState(paper.pages[0].role)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const page = paper.pages[focus]
  const stats = paper.stats
  const pdfs = new Map(paper.pages.flatMap(p => p.pdf ? [[p.pdf.id, p.pdf.name] as const] : []))
  const selected = paper.pages.flatMap((p,i) => selection.includes(p.id) ? [i+1] : [])
  const examCount = paper.pages.filter(p => p.role === 'exam').length
  const mapped = paper.pages.filter(p => p.role === 'exam' && p.numbers).length

  function show(index: number) {
    setFocus(index)
    setNumbers(paper.pages[index].numbers)
    setRole(paper.pages[index].role)
  }
  function toggle(id: string) {
    setWanted([])
    setNote('')
    setSelection(selection.includes(id) ? selection.filter(i => i !== id) : [...selection,id])
  }
  function locate(input: string) {
    setSelection([])
    setWanted([])
    try {
      const list = parseNumbers(input, stats.total)
      if (!list.length) throw new Error('请先填写题号')
      const { ids, missing, repeated } = pagesForNumbers(paper.pages, list)
      setSelection(ids)
      setWanted(list)
      const messages = [missing.length && `未定位 ${missing.join('、')}`, repeated.length && `重复 ${repeated.join('、')}`].filter(Boolean)
      setNote(messages.length ? messages.join(' · ') + '。请核对页面题号，或手动勾选。' : `已匹配 ${list.length} 题，请核对页码。`)
      if (ids.length) show(paper.pages.findIndex(p => p.id === ids[0]))
    } catch (e) { setNote(errorText(e)) }
  }

  async function mapAll() {
    try {
      const pages = mapPageStarts(paper.pages, starts, stats.total)
      if (!confirm(`将替换 ${examCount} 页的题号标注。请确认每页首题号与最后一页的结束题号正确。`)) return
      await savePaper({ ...paper, pages })
      setSelection([])
      setWanted([])
      setNumbers(pages[focus].numbers)
      setRole(pages[focus].role)
      setStarts('')
      setNote('已按首题号标注试题页，请核对后定位错题。')
    } catch (e) { setNote(errorText(e)) }
  }

  async function mapPage() {
    try {
      const value = role === 'exam' ? parseNumbers(numbers).join(',') : ''
      const pages = paper.pages.map(p => p.id === page.id ? { ...page, role, numbers: value } : p)
      await savePaper({ ...paper, pages })
      setNumbers(value)
      setSelection([])
      setWanted([])
      setNote('页码标注已保存，可重新定位题目。')
    } catch(e) { setNote(errorText(e)) }
  }
  async function open(send: boolean) {
    if (send && !confirm(`将本卷第 ${selected.join('、')} 页整页图片发送给通义千问，共 ${selected.length} 页。其余原件留在本机。`)) return
    setBusy(true)
    try {
      const n = await openPages(paper, selection, send, wanted.length ? wanted : stats.wrongNumbers)
      onOpen(`本次${send ? '加入识别队列' : '放入收件箱'} ${n} 页，已有草稿或任务的页面保持不变。整卷仍在试卷库。`)
    } catch(e) { setNote(errorText(e)) }
    finally { setBusy(false) }
  }

  async function download(id: string, name: string) {
    const row = await db.originals.get(id)
    if (!row) { setNote('原件缺失，请检查备份'); return }
    const image = imageBlob(row)
    const url = URL.createObjectURL(image)
    const a = document.createElement('a')
    const ext = image.type.split('/')[1]
    a.download = /\.[a-z0-9]{2,5}$/i.test(name) ? name : `${name}.${ext}`
    a.href = url
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }

  return <article className="space-y-4 pb-4">
    <div className="flex justify-between items-center">
      <button className="flex gap-2 items-center py-2" onClick={onBack}><ArrowLeft size={15}/>试卷库</button>
      <button className="intake-btn" onClick={onEdit}><Pencil size={14}/>编辑成绩</button>
    </div>
    <h2 className="font-serif-cn text-xl font-semibold break-words">{paper.title}</h2>
    <section className="paper-result">
      <h3 className="font-semibold text-base text-indigoSeal">{summary(stats)}</h3>
      <div className="flex flex-wrap gap-x-6 gap-y-1 mt-2 text-ink-muted">
        <span>原图 {paper.pages.length} 张</span><span>答错 {stats.wrong ?? '—'} 题</span><span>未答 {stats.blank ?? '—'} 题</span>
      </div>
      {!!stats.wrongNumbers.length && <p className="text-vermilion mt-2 break-words">错题号 {stats.wrongNumbers.join('、')}</p>}
      {!!stats.blankNumbers.length && <p className="mt-1 break-words">未答号 {stats.blankNumbers.join('、')}</p>}
    </section>
    {!!pdfs.size && <div className="space-y-1">{[...pdfs].map(([id,name]) => <button key={id}
      className="flex gap-2 items-center text-indigoSeal py-1 max-w-full" onClick={() => download(id,name)}>
      <Download size={16}/><span className="truncate">下载原始 PDF · {name}</span>
    </button>)}</div>}
    <div className="space-y-2 border-y py-4 border-rule">
      <div className="flex items-baseline flex-wrap gap-2">
        <h3 className="font-serif-cn text-base font-semibold">按需整理</h3>
        <span className="text-ink-muted">{mapped} 页有题号标注</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <input aria-label="按题号查找" className="intake-input min-w-0 flex-1" placeholder="如 3,9,17-21" value={query} onChange={e => {
          setQuery(e.target.value)
          if (wanted.length) { setSelection([]); setWanted([]); setNote('') }
        }}/>
        <button className="intake-btn" onClick={() => locate(query)}>定位题号</button>
        {!!stats.wrongNumbers.length && <button className="intake-btn" onClick={() => {
          const text = stats.wrongNumbers.join(',')
          setQuery(text)
          locate(text)
        }}>定位错题页</button>}
      </div>
      <p className="text-ink-muted leading-relaxed">题号来自录屏、PDF 文本或手工标注，请先核对。点缩略图查看原件，勾选需要整理的页。</p>
      {examCount > 1 && <details>
        <summary className="cursor-pointer text-indigoSeal py-1">按每页首题号批量标注</summary>
        <p className="text-ink-muted pt-1 pb-2 leading-relaxed">仅适用于题号连续的整卷。先在下方标出答案页、成绩单等非试题页。按试题页顺序填 {examCount} 个首题号，最后一页自动延伸到总题数。跨页题请单独标注。</p>
        <div className="flex gap-2">
          <input className="intake-input flex-1 min-w-0" value={starts} onChange={e => setStarts(e.target.value)}
            aria-label="每页首题号" placeholder="例如 1,6,12,18"/>
          <button className="intake-btn" onClick={mapAll}>批量标注</button>
        </div>
      </details>}
      {note && <p className="text-ochre leading-relaxed break-words" role="status">{note}</p>}
      <div className="paper-grid">
        {paper.pages.map((p,i) => <div key={p.id} className="relative">
          <button aria-label={`查看原卷第 ${i+1} 页`} className="paper-tile" aria-pressed={focus === i} onClick={() => show(i)}>
            <img src={p.thumb} alt=""/><span>第 {i+1} 页</span>
            <span className="truncate block">{p.role === 'exam' && p.numbers ? `题 ${p.numbers}` : roles[p.role]}</span>
          </button>
          {p.role === 'exam' && <label className="paper-check">
            <input type="checkbox" aria-label={`选择第 ${i+1} 页`} checked={selection.includes(p.id)} onChange={() => toggle(p.id)}/>
          </label>}
        </div>)}
      </div>
      {paper.pages.some(p=>p.renumbered) && <p className="text-ochre">已按全卷连续编号，原题型和印刷号保留在草稿中。</p>}
      <p className="break-words">{selected.length ? `已选第 ${selected.join('、')} 页` : '未选页面时可在本机提取全部试题页'}</p>
      {!!selected.length && <p className="text-ink-muted">{wanted.length ? '按定位的题号勾选草稿。' : stats.wrongNumbers.length ? '按已录错题号勾选草稿。' : '有明确标准答案和作答时才会自动勾选错题。'}</p>}
      <LocalExtract disabled={busy} input={{ paper, ids:selection.length ? selection : paper.pages.filter(p=>p.role==='exam').map(p=>p.id),
        targets: wanted.length ? wanted : stats.wrongNumbers }} onNote={setNote} onDone={onOpen}/>
      <div className="flex gap-2">
        <button className="intake-btn" disabled={!selected.length || busy} onClick={() => open(false)}>手动整理</button>
        <button className="intake-btn flex-1" disabled={!selected.length || busy} onClick={() => open(true)}>
          <ScanText size={15}/>云端 · <span>识别所选 {selected.length} 页</span>
        </button>
      </div>
    </div>
    <section className="space-y-2">
      <h3 className="font-semibold text-sm">第 {focus+1} 页 · {roles[page.role]}</h3>
      <Photo key={page.id} id={page.id}/>
      {(page.role==='answers'||page.role==='personal') && <LocalAction label={page.role==='answers'?'本机读取答案页':'本机读取作答页'}
        onError={setNote} run={async (signal,notify) => {
          const answerText=localAnswers(await singleText(page,signal,notify))
          if (signal.aborted) return
          await db.transaction('rw',db.papers,db.inbox,db.jobs, async () => {
            if (!await db.papers.get(paper.id) || await db.inbox.get(page.id) || await db.jobs.get('ocr:'+page.id)) throw new Error('页面不在卷中或已在收件箱，请核对')
            const now = new Date()
            await db.inbox.add({id:page.id,name:page.name,thumb:page.thumb,starred:page.starred,type:page.type,
              batch:paper.id,pdf:page.pdf,textLayer:page.textLayer,drafts:[],answerText,personalSheet:page.role==='personal',createdAt:now,updatedAt:now})
          })
          onOpen('已在本机提取印刷答案，展开该页核对后再匹配。')
        }}/>}
      <div className="flex gap-2 items-center flex-wrap">
        <select className="intake-input" aria-label="本页用途" value={role} onChange={e => setRole(e.target.value as PaperPage['role'])}>
          {Object.entries(roles).map(([value,label]) => <option value={value} key={value}>{label}</option>)}
        </select>
        {role === 'exam' && <input className="intake-input min-w-0 flex-1" aria-label="本页题号" placeholder="题号，如 1-5" value={numbers} onChange={e => setNumbers(e.target.value)}/>}
        <button className="intake-btn" onClick={mapPage}><Check size={14}/>保存标注</button>
      </div>
      <div className="flex items-center justify-between">
        <button className="intake-btn" disabled={!focus} onClick={() => show(focus-1)}>上一页</button>
        <button className="intake-btn" onClick={() => download(page.id, page.name)}>下载本页原图</button>
        <button className="intake-btn" disabled={focus === paper.pages.length-1} onClick={() => show(focus+1)}>下一页</button>
      </div>
    </section>
    <button className="text-vermilion flex gap-2 py-3 items-center" onClick={async () => {
      if (!confirm('删除整套试卷及未被引用的原件？已有错题和收件箱草稿会保留。')) return
      try { await deletePaper(paper); onBack() } catch (e) { setNote(errorText(e)) }
    }}><Trash2 size={14}/>删除试卷</button>
  </article>
}

export function PaperShelf({ papers, rows, onInbox }: {
  papers: Paper[]; rows: Capture[]; onInbox: (batch: string, note: string) => void
}) {
  const [params, change] = useSearchParams()
  const draft = params.get('archive')
  const found = papers.find(p => p.id === params.get('paper'))
  const [search, setSearch] = useState('')
  const [attach, setAttach] = useState('')
  const home = () => change({ tab: 'papers' })
  const show = (id: string) => change({ tab: 'papers', paper: id }, { replace: true })
  const batch = draft ? rows.filter(row => row.batch === draft) : []
  if (draft && batch.length) {
    const newPaper = draftPaper(batch)
    const existing = papers.find(p => p.id === attach)
    return <>
      {!!papers.length && <label className="block pb-3 mb-3 border-b border-rule">归档位置
        <select className="intake-input w-full mt-1" value={attach} onChange={e => setAttach(e.target.value)}>
          <option value="">新建一套试卷</option>
          {papers.map(p => <option key={p.id} value={p.id}>追加到 · {p.title}</option>)}
        </select>
      </label>}
      <ResultEditor key={attach || draft} paper={existing ? { ...existing, pages: [...existing.pages,...newPaper.pages] } : newPaper}
        create={!existing} onCancel={() => change({})} onSave={p => show(p.id)}/>
    </>
  }
  if (found) {
    if (params.has('edit')) return <ResultEditor key={found.id} paper={found} create={false}
      onSave={p => show(p.id)} onCancel={() => show(found.id)}/>
    return <PaperReader key={found.id} paper={found} onBack={home}
      onEdit={() => change({ tab:'papers', paper: found.id, edit:'1' })}
      onOpen={note => onInbox(found.id,note)}/>
  }
  const totals = paperTotals(papers)
  const filtered = papers.filter(p => p.title.toLowerCase().includes(search.trim().toLowerCase()))
  return <section className="space-y-4">
    <div className="flex justify-between items-center gap-2">
      <h2 className="font-serif-cn text-lg font-semibold">我的试卷</h2>
      <button className="intake-btn dark" onClick={() => change({})}><Plus size={14}/>导入原卷</button>
    </div>
    {!papers.length ? <div className="text-center py-10 space-y-3">
      <FileText className="mx-auto text-ink-muted" size={34} strokeWidth={1.3}/>
      <p className="text-base font-serif-cn">把整卷留在本机</p>
      <p className="text-ink-muted">导入图片、PDF 或完成扫描后，选择「整卷归档」。</p>
      <button className="intake-btn" onClick={() => change({})}>前往收件箱<ArrowRight size={14}/></button>
    </div> : <>
      <div className="paper-result">
        <p className="text-base font-semibold text-indigoSeal tabular">{papers.length} 套试卷{totals.complete ? ` · 整卷正确率 ${rate(totals.correct,totals.total)}` : ''}</p>
        <p className="text-ink-muted mt-1">{totals.complete ? `${totals.complete} 套成绩完整，答对 ${totals.correct} / ${totals.total} 题，未答计入总数。` : '补齐成绩后统计整卷正确率。'}与重练分开计算。</p>
      </div>
      <input className="intake-input w-full" placeholder="按卷名查找" aria-label="按卷名查找" value={search} onChange={e => setSearch(e.target.value)}/>
      <div className="divide-y divide-rule">
        {filtered.map(p => <button key={p.id} className="w-full flex items-center text-left gap-3 py-3" onClick={() => show(p.id)}>
          <img alt="" src={p.pages[0].thumb} className="w-12 h-16 border border-rule bg-white object-contain"/>
          <span className="flex-1 min-w-0">
            <strong className="text-sm truncate block">{p.title}</strong>
            <span className="block my-1 text-indigoSeal">{summary(p.stats)}</span>
            <span className="text-ink-muted">{p.createdAt.toLocaleDateString('zh-CN')} · {p.pages.length} 张原图</span>
          </span><ChevronRight size={15}/>
        </button>)}
        {!filtered.length && <p>没有匹配的试卷。</p>}
      </div>
    </>}
  </section>
}
