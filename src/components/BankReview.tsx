import { VoiceButton } from './VoiceButton'
import { labelOf, readList, needsSection } from '../services/bookEntry'
import type { BookSection } from '../models/bank'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronDown, Plus, Trash2 } from 'lucide-react'
import { MODULE_LABELS, type ExamModule } from '../models/exam'
import type { BankRow, TextBook, TextDraft } from '../models/bank'
import { db } from '../db/database'
import { emptyRow, inspectDraft } from '../services/bankCore'
import { publishBook, saveDraft } from '../services/bank'

export function SubjectPicker({value,change,label,empty='自动建议科目'}:{
  value?:ExamModule; change:(m?:ExamModule)=>void; label:string; empty?:string
}) {
  return <select aria-label={label} value={value ?? ''} onChange={e=>change(e.target.value as ExamModule || undefined)}>
    <option value="">{empty}</option>
    {Object.entries(MODULE_LABELS).map(([k,v])=><option key={k} value={k}>{v}</option>)}
  </select>
}

function Preview({file}:{file:File}) {
  const img=useRef<HTMLImageElement>(null)
  useEffect(()=>{
    const url=URL.createObjectURL(file)
    if (img.current) img.current.src=url
    return ()=>URL.revokeObjectURL(url)
  },[file])
  return <img ref={img} className="w-full rounded-lg mb-2" alt="本次导入的临时照片"/>
}

export function BankReview({initial,photos,close,finish}:{
  initial:TextDraft; photos?:File[]; close:()=>void; finish:(b:TextBook,n:number)=>void
}) {
  const [draft,setDraft]=useState(initial)
  const [open,show]=useState(-1)
  const [only,filter]=useState(false)
  const [limit,setLimit]=useState(24)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const preset=(k:'wrong'|'unsure')=>initial.rows.filter(r=>r.register?.[k]&&!r.skip).map(labelOf).join(' ')
  const [wrong,reportWrong]=useState(()=>preset('wrong'))
  const [unsure,reportUnsure]=useState(()=>preset('unsure'))
  const [applied,remember]=useState(()=>JSON.stringify([wrong,unsure]))
  const unapplied=!!(wrong.trim()||unsure.trim()) && applied!==JSON.stringify([wrong,unsure])
  const [selectionError,warnSelection]=useState('')
  const [answers,enter]=useState('')
  const [notice,note]=useState('')
  const [dirty,setDirty]=useState(false)
  const chain=useRef(Promise.resolve())
  const latest=useRef(initial)
  const failure=useRef('')
  const inspected=useMemo(()=>inspectDraft(draft),[draft])
  const keep=inspected.filter(i=>!i.row.skip)
  const register=keep.filter(i=>i.row.register)
  const unassigned=register.filter(i=>!i.content.module).length
  const pending=keep.filter(i=>i.needsReview)
  const visible=inspected.map((item,index)=>({...item,index})).filter(i=>!only || i.index===open || (!i.row.skip && i.needsReview))
  function change(next:TextDraft) {
    const previous=latest.current.updatedAt.getTime()
    next={...next,updatedAt:new Date(Math.max(Date.now(),previous+1))}
    latest.current=next
    setDraft(next)
    setDirty(true)
    chain.current=chain.current.then(async()=>{
      if (failure.current) { setDirty(false); return }
      await saveDraft(next,previous)
      if (latest.current===next) setDirty(false)
    }).catch(e=>{
      failure.current=e instanceof Error ? e.message : '保存失败，请检查存储空间'
      setDirty(false)
      setError(failure.current)
    })
  }
  function patch(index:number,fields:Partial<BankRow>) {
    change({...draft,rows:draft.rows.map((r,i)=>i===index?{...r,...fields}:r)})
  }
  function selectMarked() {
    try {
      const bad=readList(draft.rows,wrong)
      const doubt=readList(draft.rows,unsure)
      const count=new Set([...bad.keys(),...doubt.keys()]).size
      if(!count)throw new Error('请输入要收录的题号。')
      if(!confirm('按本次报号重新选择 '+count+' 道题，其中错题 '+bad.size+' 道、存疑 '+doubt.size+' 道。未选中的题在最终入库时将被跳过。'))return
      change({...draft,rows:draft.rows.map(r=>{
        const mark={wrong:bad.has(r),unsure:doubt.has(r)}
        return mark.wrong||mark.unsure ? {...r,skip:false,register:mark} : {...r,skip:true,register:undefined}
      })})
      remember(JSON.stringify([wrong,unsure]));show(-1);filter(false);warnSelection('');setError('')
    }catch(e){warnSelection(e instanceof Error?e.message:'请核对题号。')}
  }
  function groupOf(i:number) {
    const material=inspected[i].content.material
    if(!material) return []
    return inspected.filter(x=>x.content.material===material && !x.row.skip && x.needsReview && !x.errors.length &&
      x.warnings.every(w=>w==='跨页或共用材料'||w.startsWith('共用材料过短')))
  }
  function groupAction(i:number,skip:boolean) {
    const group=groupOf(i)
    if(!confirm((skip?'跳过':'已检查共用材料及选项，确认收录')+group.map(x=>labelOf(x.row)).join('、')+'？'))return
    const selected=new Set(group.map(x=>x.row))
    change({...draft,rows:draft.rows.map(r=>selected.has(r)?{...r,skip,reviewed:!skip}:r)})
    show(-1)
  }
  function matchAnswers() {
    try {
      const parsed=readList(draft.rows.filter(r=>!r.skip),answers,true)
      if (!parsed.size) throw new Error('请输入题号与答案。')
      for (const [r,answer] of parsed) {
        if (r.answer && r.answer!==answer) throw new Error(labelOf(r)+' 已有不同答案，请展开核对。')
      }
      change({...draft,rows:draft.rows.map(r=>r.skip?r:{...r,answer:parsed.get(r) ?? r.answer})})
      enter('')
      note('已按题号填写 '+parsed.size+' 个答案。')
    } catch(e) {note(e instanceof Error ? e.message:'请核对答案格式。')}
  }
  async function save() {
    if (busy) return
    if(register.length && !confirm('本次入库 '+keep.length+' 题，同时登记 '+register.length+' 道作答。其余 '+(inspected.length-keep.length)+' 题不保存，确定继续？'))return
    setBusy(true)
    try {
      await chain.current
      if (failure.current) throw new Error(failure.current)
      const {book,added}=await publishBook(latest.current)
      finish(book,added)
    } catch(e) {
      setError(e instanceof Error?e.message:'保存失败，校对稿已保留。')
      setBusy(false)
    }
  }
  async function remove() {
    if (!confirm('删除这份文字草稿？已入库的试卷不受影响。')) return
    await chain.current
    await db.bankDrafts.delete(draft.id)
    close()
  }
  return <section>
    <div className="bk-row">
      <button className="bk-link" onClick={close} disabled={busy || dirty}><ArrowLeft size={15}/> 返回题库</button>
      <span className="bk-hint">{error ? '保存异常' : dirty ? '正在保存…' : '文字草稿已保存'}</span>
      <button aria-label="删除草稿" disabled={busy} className="bk-link text-vermilion" onClick={remove}><Trash2 size={16}/></button>
    </div>
    <fieldset disabled={busy}>
      <div className="bk-panel my-3">
        {draft.viaQwen && <p className="text-pine text-xs">使用了千问识别 · 请检查题数和标记项，确认后再入库。</p>}
        <label>试卷名称<input value={draft.title} placeholder="给这份试卷起个名字" onChange={e=>change({...draft,title:e.target.value})}/></label>
        <label>全卷科目<SubjectPicker label="全卷科目" value={draft.subject} change={subject=>change({...draft,subject})}/></label>
        <details>
          <summary>只收错题和存疑题 · 语音或输入</summary>
          <p className="bk-hint">适合已批改的卷子。{needsSection(draft.rows)?'分区卷请带上题型。':''}按号选择后，入库时同时登记作答。未选中的题不会入库。</p>
          <div className="bk-row justify-between"><b>错题号</b><VoiceButton label="语音报号" append={s=>reportWrong(v=>[v,s].filter(Boolean).join('。'))}/></div>
          <textarea rows={2} value={wrong} aria-label="只收错题号" placeholder={needsSection(draft.rows)?'判断1、3，单选5，多选6':'1、3、5 至 8'} onChange={e=>reportWrong(e.target.value)}/>
          <div className="bk-row justify-between"><b>存疑题号</b><VoiceButton label="报存疑题" append={s=>reportUnsure(v=>[v,s].filter(Boolean).join('。'))}/></div>
          <input aria-label="只收存疑题号" value={unsure} onChange={e=>reportUnsure(e.target.value)} placeholder="选填，可与错题重合"/>
          <button className="bk-action w-full mt-2" disabled={!wrong.trim() && !unsure.trim()} onClick={selectMarked}>按号选题</button>
          {selectionError && <p role="alert" className="text-vermilion">{selectionError}</p>}
        </details>
        {register.length>0 && <div className="bk-note">将登记 {register.length} 题 · 错 {register.filter(i=>i.row.register?.wrong).length} · 存疑 {register.filter(i=>i.row.register?.unsure).length}
          <button className="bk-link" onClick={()=>{
            change({...draft,rows:draft.rows.map(r=>({...r,skip:false,register:undefined}))})
            filter(false);reportWrong('');reportUnsure('');remember(JSON.stringify(['','']));setError('')
          }}>恢复整卷并取消登记</button>
        </div>}
        <details>
          <summary>批量填写标准答案（选填）</summary>
          <textarea rows={2} aria-label="标准答案串" value={answers} placeholder="如 1A 2B 或 判断1对 单选1A 多选1BC" onChange={e=>enter(e.target.value)}/>
          <button className="bk-action mt-2" onClick={matchAnswers}>按号填入</button>
          <p role="status">{notice}</p>
        </details>
        {!!draft.omitted?.length && <p className="text-ochre">第 {draft.omitted.join('、')} 页疑似封面或无文字尾页，未拆题。请对照原卷，有遗漏可补题。</p>}
        <p className="bk-hint">点每题左侧勾选要收录的题，默认全选。只保存文字，缺少图形或跨页内容的题请补全或跳过。{photos && '本次照片仅供临时对照，退出后不保存。'}</p>
      </div>
      {keep.some(i=>i.advisory) && <p className="bk-hint mb-2">含 {keep.filter(i=>i.advisory).length} 道结构完整的跨页题，可抽查后直接入库。</p>}
      <div className="bk-row">
        <button className="bk-tab" aria-pressed={!only} onClick={()=>filter(false)}>全部 {inspected.length}</button>
        <button className="bk-tab" aria-pressed={only} onClick={()=>{filter(true);show(-1)}}>待核对 {pending.length}</button>
        {!only && <button className="bk-link ml-auto" onClick={()=>{
          const skip=keep.length===draft.rows.length
          change({...draft,rows:draft.rows.map(r=>({...r,skip}))})
          show(-1)
        }}>{keep.length===draft.rows.length?'全不选':'全选'}</button>}
        <button className="bk-link" onClick={()=>{
          const i=draft.rows.length
          change({...draft,rows:[...draft.rows,emptyRow(i+1)]})
          setLimit(i+1);show(i);filter(false)
          requestAnimationFrame(()=>document.getElementById('bank-row-'+i)?.scrollIntoView())
        }}><Plus size={15}/>补题</button>
      </div>
      {only && !pending.length && open===-1 && <p className="py-6">没有待核对项。可回到全部题目抽查。</p>}
      {visible.slice(0,limit).map(({index:i,row:r,content:q,errors,warnings,needsReview,advisory})=>
        <article id={'bank-row-'+i} key={i} className="bk-entry">
          <div className="bk-row">
            <button className="bk-pick" aria-label={(r.skip?'恢复':'收录')+(r.number?labelOf(r):'此项')} aria-pressed={!r.skip}
              onClick={()=>{patch(i,{skip:!r.skip});show(-1)}}>{!r.skip && <Check size={15}/>}</button>
          <button className="w-full text-left" aria-expanded={open===i} onClick={()=>show(open===i?-1:i)}>
            <div className="bk-row">
              <strong>{r.number?r.section?labelOf(r):'第 '+r.number+' 题':'题号待补'}</strong>
              <span className="bk-hint">第 {r.page} 页 · {r.kind}</span>
              <span className={'ml-auto '+(needsReview && !r.skip?'text-ochre':'text-pine')}>{r.skip?'已跳过':needsReview?'待核对':r.reviewed?'已核对':advisory?'跨页 · 可抽查':'可入库'}</span>
              <ChevronDown size={15}/>
            </div>
            {r.register && !r.skip && <p className="text-xs text-pine">{r.register.wrong?'登记错题 ':''}{r.register.unsure?'标记存疑':''}</p>}
            <p className="bk-preview">{q.stem || r.raw || '未读到正文，请手动补题'}</p>
            {!r.skip && needsReview && <p className="text-ochre text-xs">{(!r.raw && warnings[0]) || errors[0] || warnings[0]}</p>}
          </button>
          </div>
          {i===open && <div className="bk-panel mt-2">
            {photos?.[r.page-1] && <details><summary>对照本页照片</summary><Preview file={photos[r.page-1]}/></details>}
            {r.marks && <div className="bk-note">手写候选 · 原选 {r.marks.original||'？'} · 订正 {r.marks.correction||'？'} {r.marks.unsure?'· 存疑':''}
              <p className="bk-hint">入库后可在补答案处核对。不会自动判分。</p>
              <button className="bk-link" onClick={()=>patch(i,{marks:undefined})}>丢弃手写标记</button></div>}
            <div className="bk-row">
              <label className="w-20">全卷号<input inputMode="numeric" value={r.number} onChange={e=>patch(i,{number:e.target.value.trim(),reviewed:false})}/></label>
              <label className="flex-1">题型<select value={r.section || r.kind} onChange={e=>{
                const v=e.target.value
                patch(i,{kind:v==='判断'?'判断':v==='其他'?'其他':'选择',section:v==='选择'||v==='其他'?undefined:v as BookSection,reviewed:false})
              }}>
                <option>选择</option><option>单选</option><option>多选</option><option>判断</option><option>其他</option>
              </select></label>
              <label className="flex-1">答案<input value={r.answer} placeholder="可空" onChange={e=>patch(i,{answer:e.target.value})}/></label>
            </div>
            <label>原卷题号<input inputMode="numeric" value={r.printed} placeholder="同全卷号可留空" onChange={e=>patch(i,{printed:e.target.value.trim(),reviewed:false})}/></label>
            <label>题干与选项 · 每个选项另起一行，如 A. 内容
              <textarea rows={8} value={r.raw} onChange={e=>patch(i,{raw:e.target.value,reviewed:false})}/>
            </label>
            {!draft.subject && <SubjectPicker label="本题科目" value={r.module} empty="科目待定" change={module=>patch(i,{module})}/>}
            <input aria-label="知识点" placeholder="知识点（可选）" value={r.topic} onChange={e=>patch(i,{topic:e.target.value})}/>
            <textarea aria-label="解析" placeholder="解析（可选）" value={r.analysis} rows={2} onChange={e=>patch(i,{analysis:e.target.value})}/>
            {warnings.length>0 && <p className="text-ochre">{warnings.join(' · ')}</p>}
            {groupOf(i).length>1 && <details>
              <summary>一起核对同材料的 {groupOf(i).length} 题</summary>
              <p className="bk-material">{q.material}</p>
              {groupOf(i).map(x=><div className="my-3" key={x.row.number}>
                <b>{labelOf(x.row)}</b> {x.content.stem}
                {x.content.options.map((s,j)=><p key={j}>{String.fromCharCode(65+j)}. {s}</p>)}
              </div>)}
              <div className="bk-row">
                <button className="bk-action" onClick={()=>groupAction(i,true)}>整组跳过</button>
                <button className="bk-action main flex-1" onClick={()=>groupAction(i,false)}>整组已核对</button>
              </div>
            </details>}
            {!!errors.length && <p className="text-vermilion">{errors.join(' · ')}</p>}
            <div className="bk-row">
              <button className="bk-action" onClick={()=>{patch(i,{skip:!r.skip});show(-1)}}>{r.skip?'恢复此题':'跳过此题'}</button>
              <button className="bk-action main flex-1" disabled={!!errors.length} onClick={()=>{patch(i,{reviewed:true,skip:false});show(-1)}}><Check size={16}/>核对完成</button>
            </div>
          </div>}
        </article>)}
      {visible.length>limit && <button className="bk-action w-full" onClick={()=>setLimit(limit+24)}>显示更多</button>}
    </fieldset>
    <div className="bk-save">
      {error && <p role="alert" className="text-vermilion mb-2">{error}</p>}
      {keep.length!==inspected.length && <p className="mb-2">已跳过 {inspected.length-keep.length} 项，入库后不再保留这些草稿。</p>}
      {!keep.length && <p className="bk-hint mb-1">已全不选，请点击题目左侧方框选择要收录的题。</p>}
      {!!unassigned && <p className="text-ochre">有 {unassigned} 题缺少科目，请在上方选择全卷科目或补充单题科目。</p>}
      {unapplied ? <button className="bk-action main w-full" disabled={busy} onClick={selectMarked}>应用报号后继续</button> : pending.length ? <button className="bk-action main w-full" onClick={()=>{
        const i=inspected.indexOf(pending[0])
        filter(true);show(i)
        requestAnimationFrame(()=>document.getElementById('bank-row-'+i)?.scrollIntoView())
      }}>核对剩余 {pending.length} 项</button> :
        <button className="bk-action main w-full" disabled={!draft.title.trim() || !keep.length || !!unassigned || busy} onClick={save}>
          {busy?'正在保存…':register.length?'入库 '+keep.length+' 题并登记 '+register.length+' 题':'确认入库 · '+keep.length+' 题'}</button>}
    </div>
  </section>
}
