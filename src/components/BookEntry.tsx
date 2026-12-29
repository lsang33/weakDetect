import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Check, ChevronDown, FileText, History, ImagePlus } from 'lucide-react'
import { db } from '../db/database'
import type { BankAttempt, TextBook } from '../models/bank'
import type { ExamModule } from '../models/exam'
import { answerLines, blankForm, differences, labelOf, needsSection, readList, type Entry, type EntryForm, type Outcome } from '../services/bookEntry'
import { needSubject, previewEntries, recordEntries, saveNote } from '../services/bookAttempts'
import { photoTypes, readablePhoto } from '../services/heif'
import { VoiceButton } from './VoiceButton'
import { SubjectPicker } from './BankReview'

function message(e:unknown) {
  return e instanceof Error ? e.message : '未完成，请重试。'
}
function result(r:Outcome) {
  return [r.outcome==='wrong'?'错题':r.outcome==='correct'?'正确':!r.doubtful?'待判定':'',r.doubtful?'存疑':'',
    r.mine && '选 '+r.mine, r.answer && '答案 '+r.answer,differences(r)].filter(Boolean).join(' · ')
}
function Note({item}:{item:BankAttempt}) {
  const [note,set]=useState(item.note)
  const [err,warn]=useState('')
  return <div>
    <div className="bk-row justify-between"><span className="bk-hint">当时怎么想的？</span>
      <VoiceButton label="说错因" append={v=>set(s=>[s,v].filter(Boolean).join('\n'))}/></div>
    <textarea aria-label="本次复盘" rows={2} value={note} onChange={e=>set(e.target.value)} placeholder="例如，把题干里的“不正确”看成了“正确”"/>
    {item.note!==note && <button className="bk-link" onClick={async()=>{
      try { await saveNote(item,note);set(note.trim());warn('') } catch(e){warn(message(e))}
    }}><Check size={16}/>保存复盘</button>}
    {err && <p role="alert">{err}</p>}
  </div>
}

export function AttemptHistory({book,qid}:{book?:TextBook;qid?:string}) {
  const [limit,more]=useState(20)
  const history=useLiveQuery(async()=>{
    if(!book && !qid)return []
    const rows=await db.bankAttempts.where(book?'bookId':'qid').equals(book?.id||qid!).toArray()
    const papers=new Map<string,TextBook|undefined>()
    if(book) papers.set(book.id,book)
    rows.sort((a,b)=>b.createdAt.getTime()-a.createdAt.getTime() || a.batch.localeCompare(b.batch) || +a.number-+b.number)
    const slice=rows.slice(0,limit)
    const qs=await db.bankQuestions.bulkGet(slice.map(r=>r.qid))
    for(const r of slice) if(!papers.has(r.bookId)) papers.set(r.bookId,await db.bankBooks.get(r.bookId))
    return {total:rows.length,rows:slice.map((r,i)=>({r,paper:papers.get(r.bookId),q:qs[i]}))}
  },[book,qid,limit])
  if(!history || Array.isArray(history) || !history.total)return null
  return <details className="bk-panel mt-3 bk-history">
    <summary><History size={16} className="inline mr-2"/>作答与复盘 · {history.total} 条</summary>
    {history.rows.map(({r,paper,q})=>{
      const ref=paper?.refs.find(x=>x.number===r.number)
      return <details className="bk-entry" key={r.id}>
        <summary><span>{ref?labelOf(ref):r.number} · {result(r)}</span>
          <span className="bk-hint block">{!book && paper?.title} {r.createdAt.toLocaleString('zh-CN')}</span>
          {!!r.note && <span className="bk-preview text-ink font-normal">{r.note}</span>}
        </summary>
        <p className="whitespace-pre-wrap">{q?.stem}</p>
        {q?.options.map((s,i)=><p key={i}>{String.fromCharCode(65+i)}. {s}</p>)}
        <Note item={r} key={r.updatedAt?.getTime()}/>
      </details>
    })}
    {history.total>limit && <button className="bk-link" onClick={()=>more(limit+20)}>显示更多记录</button>}
  </details>
}

function Supplements({append}:{append:(name:'mine'|'key',s:string)=>void}) {
  const [status,report]=useState('')
  const [busy,set]=useState(false)
  const pending=useRef<AbortController|null>(null)
  useEffect(()=>()=>pending.current?.abort(),[])
  async function load(file:File,slot:'mine'|'key') {
    if (pending.current) return
    const ctrl=new AbortController()
    pending.current=ctrl
    set(true)
    try {
      report('正在读取…')
      let text=''
      if (/\.pdf$/i.test(file.name) || file.type==='application/pdf') {
        const {readBankPdf}=await import('../services/pdfIntake')
        text=await readBankPdf(file,ctrl.signal,async pages=>{
          if(pages.some(p=>p.load))throw new Error('含扫描页，请将答案表作为图片单独导入。')
          return answerLines(pages.map(p=>p.text).join('\n'))
        },report)
      } else {
        const key=localStorage.getItem('dashscope_key')?.trim()
        if (!key) throw new Error('识别图片需要先在设置中填写千问密钥。')
        if (!confirm('发送这张完整图片给千问识别'+(slot==='mine'?'个人作答':'标准答案')+'？图片可能包含个人信息，可能计费。')) {report('图片未发送。');return}
        const {readAnswerSheet}=await import('../services/ocrService')
        text=await readAnswerSheet(await readablePhoto(file,ctrl.signal),key,slot==='mine',ctrl.signal)
      }
      ctrl.signal.throwIfAborted()
      append(slot,text)
      report('已填入能读取的题号和答案。请核对题型、题数和遗漏后再保存。')
    } catch(e){report(message(e))}
    finally {pending.current=null;set(false)}
  }
  return <fieldset disabled={busy} className="bk-files">
    {(['key','mine'] as const).map(slot=><label key={slot} className="bk-action">
      {slot==='key'?<FileText size={15}/>:<ImagePlus size={15}/>}
      {slot==='key'?'答案表 PDF / 图片':'作答卡图片'}
      <input type="file" className="sr-only" aria-label={slot==='key'?'选择答案表':'选择作答卡'} accept={(slot==='key'?'.pdf,application/pdf,':'')+photoTypes}
        onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void load(f,slot)}}/>
    </label>)}
    <p role="status" className="bk-hint">{status || '文字答案表在本机读取。图片需确认发送千问。'}</p>
  </fieldset>
}

function NumberGrid({book,form,change}:{book:TextBook;form:EntryForm;change:(field:'wrong'|'unsure',s:string)=>void}) {
  const [mode,pick]=useState<'wrong'|'unsure'>('wrong')
  const groups=useMemo(()=>[...new Set(book.refs.map(r=>r.section))].map(section=>({
    section,items:book.refs.filter(r=>r.section===section),
  })),[book])
  const picks=useMemo(()=>{
    try {return {wrong:readList(book.refs,form.wrong),unsure:readList(book.refs,form.unsure)}}
    catch(e){return message(e)}
  },[book,form.wrong,form.unsure])
  if(typeof picks==='string')return <p role="alert">{picks}</p>
  const {wrong,unsure}=picks
  const selected=picks[mode]
  return <div className="bk-grid">
      <div className="bk-row">
        <button className="bk-tab" aria-pressed={mode==='wrong'} onClick={()=>pick('wrong')}>标错题 · {wrong.size}</button>
        <button className="bk-tab" aria-pressed={mode==='unsure'} onClick={()=>pick('unsure')}>标存疑 · {unsure.size}</button>
      </div>
      <p className="bk-hint mt-2">再点一次取消。红色表示错题，问号表示存疑。</p>
      {groups.map(g=><div key={g.section || 'full'}>
        <h4>{g.section || '全卷编号'}</h4>
        <div className="bk-tiles">{g.items.map(r=><button key={r.number}
          aria-label={labelOf(r)} aria-pressed={selected.has(r)} data-wrong={wrong.has(r)} data-unsure={unsure.has(r)}
          onClick={()=>{
            const next=new Set(selected.keys())
            if(!next.delete(r)) next.add(r)
            change(mode,book.refs.filter(x=>next.has(x)).map(labelOf).join(' '))
          }}>{g.section?r.printed||r.number:r.number}{unsure.has(r) && <sup>?</sup>}</button>)}</div>
      </div>)}
    </div>
}

export function BookEntry({book}:{book:TextBook}) {
  const [form,set]=useState<EntryForm>(blankForm)
  const [subject,choose]=useState<ExamModule>()
  const [notice,say]=useState('')
  const [error,fail]=useState('')
  const [busy,lock]=useState(false)
  const [expanded,expand]=useState(false)
  const [grid,toggle]=useState(false)
  const [preview,show]=useState<{book:TextBook;form:EntryForm;rows:Entry[]}>()
  const split=needsSection(book.refs)
  const hasInput=Object.values(form).some(x=>x.trim())
  const rows=preview?.form===form && preview.book===book ? preview.rows : []
  const marked=book.refs.filter(x=>x.marks)
  const sections=useMemo(()=>[...new Set(book.refs.map(r=>r.section).filter(Boolean))],[book])
  function field(name:keyof EntryForm,s:string,append=false){
    set(f=>({...f,[name]:append?[f[name],s].filter(Boolean).join('\n'):s}))
    fail('');say('')
  }
  useEffect(()=>{
    if(!hasInput)return
    let active=true
    const timer=window.setTimeout(()=>void previewEntries(book,form).then(rows=>{
      if(active){show({book,form,rows});fail('')}
    },e=>{if(active)fail(message(e))}),240)
    return ()=>{active=false;window.clearTimeout(timer)}
  },[book,form,hasInput])
  async function save(){
    if (busy)return
    lock(true)
    try {
      const items=await previewEntries(book,form)
      show({book,form,rows:items})
      if(items.some(needSubject) && !subject) throw new Error('请先为未分类的题目补科目。')
      const log=items.filter(r=>r.record)
      const keys=items.filter(r=>r.newKey)
      const overview=log.length?'记录 '+log.length+' 次作答，错题 '+log.filter(r=>r.outcome==='wrong').length+' 道，存疑 '+log.filter(r=>r.doubtful).length+' 道。':''
      if (!confirm(book.title+'\n'+overview+(keys.length?'补充 '+keys.length+' 道标准答案。':'')+'\n'+
        items.slice(0,15).map(r=>labelOf(r.ref)+(r.mine?' 选'+r.mine:'')+(r.newKey?' 答案'+r.answer:'')).join('、')+
        (items.length>15?'…':'')+'\n确认保存？已收录的题也会新增本次作答。')) return
      const done=await recordEntries(book,form,subject)
      say([done.attempts && '已记录 '+done.attempts+' 次作答',done.added && '新增 '+done.added+' 道错题或存疑题',
        done.reused && '跳过 '+done.reused+' 道已收录题的重复建档',done.promoted && done.promoted+' 道存疑转错题',
        done.keys && '已补 '+done.keys+' 道标准答案'].filter(Boolean).join('，')+'。')
      fail('');set(blankForm);expand(false);toggle(false)
    }catch(e){fail(message(e))}
    finally{lock(false)}
  }
  return <>
    <details className="bk-panel mt-3 bk-register">
      <summary>按题号批量加入错题本<ChevronDown className="float-right" size={17}/></summary>
      <fieldset className="space-y-2 pt-1" disabled={busy}>
        <p className="bk-hint">{split?'照原卷报题型和题号，连续编号请加“全卷”。':'可以直接用键盘听写，或点击语音报号。'}未提到的题不计对错。</p>
        {sections.length>0 && <div className="bk-counts">{sections.map(s=><span key={s}>{s} {book.refs.filter(r=>r.section===s).length} 题</span>)}</div>}
        <button className="bk-action w-full" aria-expanded={grid} onClick={()=>toggle(!grid)}>
          {grid?'收起题号面板':'点选题号'}<ChevronDown size={16}/></button>
        {grid && <NumberGrid book={book} form={form} change={field}/>}
        <div className="bk-row justify-between"><b>错题号</b><VoiceButton label="语音报号" append={s=>field('wrong',s,true)}/></div>
        <textarea rows={2} aria-label="错题号" placeholder={split?'判断题错了一、七，单选三，多选六':'例如 3、7、12 至 15'} value={form.wrong} onChange={e=>field('wrong',e.target.value)}/>
        <div className="bk-row justify-between"><b>存疑题号</b><VoiceButton label="报存疑题" append={s=>field('unsure',s,true)}/></div>
        <input aria-label="存疑题号" placeholder="没把握的题，可与错题重合" value={form.unsure} onChange={e=>field('unsure',e.target.value)}/>
        <details open={expanded} onToggle={e=>expand(e.currentTarget.open)}>
          <summary>补标准答案 / 我的作答{marked.length?' · 有手写标记':''}</summary>
          <div className="space-y-2">
            <Supplements append={(n,s)=>field(n,s,true)}/>
            <label>标准答案（可单独补）<textarea rows={2} placeholder={split?'判断1对 单选1A 多选1BC':'1A 2B 3AC'} value={form.key} onChange={e=>field('key',e.target.value)}/></label>
            <label>我的作答（有标准答案时自动比对）<textarea rows={2} placeholder={split?'单选1B 多选1C':'1B 2B 3C'} value={form.mine} onChange={e=>field('mine',e.target.value)}/></label>
            <VoiceButton label="报我的作答" append={s=>field('mine',s,true)}/>
            {!!marked.length && <details><summary>核对 {marked.length} 道手写标记</summary>
              <p className="bk-hint">仅为转录候选。订正不作标准答案，核实后再填入。</p>
              {marked.map(r=><p key={r.number}>{labelOf(r)} · 原选 {r.marks?.original||'？'} · 订正 {r.marks?.correction||'？'} {r.marks?.unsure?'· 存疑':''}</p>)}
              <button className="bk-link" onClick={()=>{
                field('mine',marked.filter(r=>r.marks?.original).map(r=>labelOf(r)+r.marks!.original).join(' '),true)
                field('unsure',marked.filter(r=>r.marks?.unsure).map(r=>labelOf(r)).join(' '),true)
              }}>填入原选和存疑</button>
            </details>}
          </div>
        </details>
        <SubjectPicker label="缺失科目" empty="为未分类的题目补科目" value={subject} change={choose}/>
        {rows.length>0 && <details className="bk-overview">
          <summary>核对 {rows.length} 题 · 错 {rows.filter(r=>r.outcome==='wrong').length} · 存疑 {rows.filter(r=>r.doubtful).length}</summary>
          {rows.map(r=><div key={r.ref.number}><b>{labelOf(r.ref)}</b> · {r.record?result(r):'标准答案 '+r.answer}
            <p className="bk-preview">{r.question.stem}</p></div>)}
        </details>}
        {error && <p role="alert" className="text-vermilion">{error}</p>}
        <div className="bk-entry-save"><button className="bk-action main w-full" disabled={!hasInput || busy} onClick={save}>{busy?'核对中…':form.key && !(form.mine||form.wrong||form.unsure)?'核对并补答案':'核对并加入'}</button></div>
        {notice && <p role="status" className="bk-note">{notice}</p>}
      </fieldset>
    </details>
    <AttemptHistory book={book}/>
  </>
}
