import { BankScanner } from '../components/BankScanner'
import { photoTypes } from '../services/heif'
import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { BookOpen, Camera, ChevronRight, FileText, Images, PencilLine, Search } from 'lucide-react'
import { db } from '../db/database'
import { BankReview } from '../components/BankReview'
import { TextLibrary } from '../components/TextLibrary'
import { readSource, textDraft, type CloudChoice, type Decision } from '../services/bankImport'
import type { TextBook, TextDraft } from '../models/bank'
import type { Paper } from '../models/work'
import './bank.css'

const explain=(e:unknown)=>e instanceof Error && e.name==='QuotaExceededError'?'空间不足，请先备份并释放空间。':
  e instanceof Error ? e.message : '未完成，请重试。'

type Question={title:string;request:CloudChoice;answer:(choice:Decision)=>void}

function SendDialog({question}:{question:Question}) {
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const dialog=ref.current!
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  const {request,answer}=question
  const pages='pages' in request ? request.pages : []
  return <dialog ref={ref} className="bk-cloud" aria-label="千问识别确认"
      onCancel={e=>{e.preventDefault();answer('stop')}}>
    <h2 className="bk-title">{'failed' in request ? '第 '+request.failed+' 页未完成' : '使用通义千问识别？'}</h2>
    <p className="bk-hint mb-3">{question.title}</p>
    {'failed' in request ? <>
      <p role="alert">{request.message}</p>
      <p className="bk-hint mt-2">重试只发送本页，可能再次计费。停止时保留已完成的文字。</p>
      <button className="bk-action main w-full mt-4" onClick={()=>answer('send')}>重试本页</button>
      <button className="bk-action w-full mt-2" onClick={()=>answer('skip')}>留待补录，继续下一页</button>
      <button className="bk-link mx-auto" onClick={()=>answer('stop')}>停止处理</button>
    </> : <>
      <p>将发送 {pages.length} 张压缩页图，预计调用 {pages.length} 次，可能产生费用。</p>
      <p className="bk-hint my-2">第 {pages.slice(0,12).join('、')}{pages.length>12?'…':''} 页。整页图可能包含手写批注，请先确认没有隐私信息。PDF 文件和可直接读取的文字页不发送。</p>
      <div className="bk-row mt-4">
        <button className="bk-action" onClick={()=>answer('stop')}>取消</button>
        <button className="bk-action main flex-1" onClick={()=>answer('send')}>发送并识别 {pages.length} 页</button>
      </div>
    </>}
  </dialog>
}

function Home({books,open,readPhotos}:{books:TextBook[];open:(id:string)=>void;readPhotos:(files:File[])=>void}) {
  const navigate=useNavigate()
  const [progress,report]=useState('')
  const [question,promptUser]=useState<Question>()
  const [qwen,setQwen]=useState(()=>localStorage.getItem('bank_ocr')!=='local')
  const hasKey=!!localStorage.getItem('dashscope_key')?.trim()
  const [notice,note]=useState('')
  const [failed,warn]=useState<string[]>([])
  function selectMode(cloud:boolean) {
    setQwen(cloud)
    localStorage.setItem('bank_ocr',cloud?'qwen':'local')
    warn([])
  }
  function settings() {navigate('/settings?section=qwen')}
  const [scanning,scan]=useState(false)
  const [paste,setPaste]=useState(false)
  const [text,input]=useState('')
  const [title,rename]=useState('')
  const pdf=useRef<HTMLInputElement>(null)
  const photos=useRef<HTMLInputElement>(null)
  const camera=useRef<HTMLInputElement>(null)
  const active=useRef<AbortController|null>(null)
  useEffect(()=>()=>active.current?.abort(),[])
  const count=useLiveQuery(()=>db.bankQuestions.count(),[]) ?? 0
  const drafts=useLiveQuery(async()=>{
    const list:{id:string;title:string;count:number}[]=[]
    await db.bankDrafts.orderBy('createdAt').reverse().each(d=>{list.push({id:d.id,title:d.title,count:d.rows.length})})
    return list
  },[]) ?? []
  const previous=useLiveQuery(async()=>{
    const list:{id:string;title:string}[]=[]
    await db.papers.orderBy('createdAt').reverse().each(p=>{list.push({id:p.id,title:p.title})})
    return list
  },[]) ?? []
  async function run(jobs:(File[]|Paper)[],keepPhotos=false) {
    if (!jobs.length || active.current) return
    const ctrl=new AbortController()
    active.current=ctrl
    const saved:string[]=[]
    const errors:string[]=[]
    note('');warn([])
    try {
      for (const [i,source] of jobs.entries()) {
        if (ctrl.signal.aborted) break
        const name=Array.isArray(source)?source[0].name:source.title
        const update=(s:string)=>report((i+1)+' / '+jobs.length+' · '+name+' · '+s)
        update('准备提取')
        try {
          const ask=(request:CloudChoice)=>new Promise<Decision>(resolve=>{
            const stop=()=>resolve('stop')
            if (ctrl.signal.aborted) return stop()
            ctrl.signal.addEventListener('abort',stop,{once:true})
            promptUser({title:name,request,answer:choice=>{
              ctrl.signal.removeEventListener('abort',stop)
              promptUser(undefined)
              if (choice==='stop') ctrl.abort()
              resolve(choice)
            }})
          })
          const d=await readSource(source,ctrl.signal,update,qwen ? ask : undefined)
          if (ctrl.signal.aborted && !d.viaQwen) break
          await db.bankDrafts.add(d)
          saved.push(d.id)
          if (keepPhotos && Array.isArray(source)) readPhotos(source)
        } catch(e) {
          if (!ctrl.signal.aborted) errors.push(name+' · '+explain(e))
        }
      }
      note((ctrl.signal.aborted?'已停止。':'')+'已保存 '+saved.length+' 份文字草稿。')
      warn(errors)
      if (!ctrl.signal.aborted && jobs.length===1 && saved.length) open(saved[0])
    } finally { active.current=null; report('') }
  }
  function pick(el:HTMLInputElement,documents=false) {
    const files=Array.from(el.files ?? [])
    el.value=''
    if (files.length && !documents && qwen && !hasKey) {
      warn(['请先设置千问密钥，或切换至本机识别。图片未发送。'])
      return
    }
    if (files.length) void run(documents ? files.map(f=>[f]) : [files],!documents)
  }
  async function fromText() {
    if (!text.trim()) return
    try {
      const numbered=/(?:^|\n)\s*(?:第\s*)?[1-9]\d{0,3}\s*(?:题|[.．、](?!\d))/.test(text)
      const d=textDraft(title.trim() || '粘贴的题目',[{id:'1',text,number:numbered ? undefined : '1'}])
      await db.bankDrafts.add(d)
      open(d.id)
    } catch(e) { note(explain(e)) }
  }
  return <>
    <button disabled={!!progress} className="bk-search" onClick={()=>navigate('/bank?search=1')}>
      <Search size={19}/><span className="flex-1 text-left">搜索题干、选项和知识点</span><strong>{count} 题</strong>
    </button>
    <section className="bk-intro">
      <h2>把试题存成文字</h2>
      <p>校对后只存文字。文字型 PDF 直接在本机读取。</p>
      <div className="bk-modes" role="group" aria-label="图片识别方式">
        <button disabled={!!progress} aria-pressed={qwen} onClick={()=>selectMode(true)}>千问识别</button>
        <button disabled={!!progress} aria-pressed={!qwen} onClick={()=>selectMode(false)}>本机识别</button>
      </div>
      {qwen ? hasKey ? <p>照片与扫描页经你确认后逐页发送给千问，可能计费。</p> :
        <p className="bk-key">图片识别需要千问密钥 <button disabled={!!progress} onClick={settings}>去设置 →</button></p> :
        <p>图片只在设备上识别，不上传。请对照原文检查圈画处。</p>}
      <fieldset className="bk-actions" disabled={!!progress}>
        <input type="file" ref={pdf} accept="application/pdf,.pdf" aria-label="选择多份 PDF" multiple hidden onChange={e=>pick(e.currentTarget,true)}/>
        <input type="file" ref={photos} accept={photoTypes} aria-label="选择相册图片" multiple hidden onChange={e=>pick(e.currentTarget)}/>
        <input type="file" ref={camera} accept="image/*" aria-label="拍摄题目" capture="environment" hidden onChange={e=>pick(e.currentTarget)}/>
        <button onClick={()=>pdf.current?.click()}><FileText/>导入 PDF</button>
        <button onClick={()=>qwen && !hasKey ? settings() : camera.current?.click()}><Camera/>拍照</button>
        <button onClick={()=>qwen && !hasKey ? settings() : photos.current?.click()}><Images/>相册</button>
        <button onClick={()=>setPaste(!paste)}><PencilLine/>粘贴文字</button>
      </fieldset>
      <button className="bk-scan" disabled={!!progress} onClick={()=>qwen && !hasKey?settings():scan(true)}>
        <Camera size={17}/>纸卷连拍 <span>停稳自动拍，翻页继续</span><ChevronRight size={16}/>
      </button>
      <p>PDF 可多选，每份独立成卷。多张照片按顺序合为一卷。</p>
    </section>
    {scanning && <BankScanner finish={files=>{scan(false);if(files.length)void run([files],true)}}/>}
    {paste && !progress && <div className="bk-panel mt-3">
      <input aria-label="粘贴卷名" placeholder="试卷名称（选填）" value={title} onChange={e=>rename(e.target.value)}/>
      <textarea aria-label="粘贴题目" rows={7} value={text} placeholder={'1. 题干\nA. 第一项\nB. 第二项\nC. 第三项\nD. 第四项\n正确答案：A'} onChange={e=>input(e.target.value)}/>
      <button className="bk-action main" disabled={!text.trim()} onClick={fromText}>拆分并校对</button>
    </div>}
    {question && <SendDialog question={question}/>}
    {progress && <div className="bk-panel mt-3">
      <p role="status">{progress}</p>
      <p className="bk-hint">请保持此页打开。{qwen?'停止后保留已识别文字，已发送的请求仍可能计费。':'停止后保留已完成的试卷。'}</p>
      <button className="bk-action" onClick={()=>active.current?.abort()}>停止处理</button>
    </div>}
    {notice && <p role="status" className="bk-note">{notice}</p>}
    {failed.map((s,i)=><p role="alert" key={i} className="text-vermilion mt-2">{s}</p>)}
    <fieldset disabled={!!progress}>
      {!!drafts.length && <><h2 className="bk-title">待校对 <small>{drafts.length}</small></h2>
        {drafts.map(d=><button key={d.id} className="bk-line" onClick={()=>open(d.id)}>
          <PencilLine size={17}/><span>{d.title || '未命名试卷'}</span><em>{d.count} 项</em><ChevronRight size={15}/></button>)}
      </>}
      <h2 className="bk-title">文本试卷 <small>{books.length}</small></h2>
      {!!books.length && <p className="bk-hint">打开试卷即可语音报错题号、补答案和复盘。</p>}
      {!books.length && <p className="bk-hint">入库后可以按卷查看、跨卷搜索。只有主动加入错题本的题才参与错题统计。</p>}
      {books.map(b=><button className="bk-line" key={b.id} onClick={()=>navigate('/bank?book='+encodeURIComponent(b.id))}>
        <BookOpen size={17}/><span>{b.title}</span><em>{b.refs.length} 题</em><ChevronRight size={15}/></button>)}
      <button className="bk-link mt-4" onClick={()=>navigate('/log')}>单题录入 · 直接记错题 <ChevronRight size={14}/></button>
      <details className="bk-legacy">
        <summary>以前保存的原卷与收件箱</summary>
        <p className="bk-hint my-2">转换只新增文字草稿，旧卷和原图继续保留。旧版收件箱仍按原方式保存文件。</p>
        {previous.map(b=><button key={b.id} className="bk-line" onClick={async()=>{
          const paper=await db.papers.get(b.id)
          if (paper) void run([paper])
        }}><span>{b.title}</span><em>转成文字</em></button>)}
        <button className="bk-link py-2" onClick={()=>navigate('/inbox')}>打开旧版收件箱 <ChevronRight size={14}/></button>
      </details>
    </fieldset>
  </>
}

function Review({id,photos,back,finish}:{id:string;photos?:File[];back:()=>void;finish:(b:TextBook,n:number)=>void}) {
  const [initial,set]=useState<TextDraft|null>()
  useEffect(()=>{let live=true;void db.bankDrafts.get(id).then(d=>{if(live)set(d ?? null)});return()=>{live=false}},[id])
  if (initial===undefined) return <p>读取草稿…</p>
  return initial ? <BankReview initial={initial} photos={photos} close={back} finish={finish}/> :
    <button className="bk-link" onClick={back}>草稿已移除，返回题库</button>
}

export function BankPage() {
  const [params,change]=useSearchParams()
  const [photos,setPhotos]=useState<{id:string;files:File[]}>()
  const [done,setDone]=useState<{id:string;added:number}>()
  const draft=params.get('draft'), book=params.get('book')
  const books=useLiveQuery(()=>db.bankBooks.orderBy('createdAt').reverse().toArray(),[])
  const selected=books?.find(b=>b.id===book)
  const back=()=>{setPhotos(undefined);change({},{replace:true})}
  useEffect(()=>{window.scrollTo(0,0)},[params])
  if (!books) return <p>读取题库…</p>
  return <div className="bk">
    {draft ? <Review key={draft} id={draft} photos={photos?.id===draft?photos.files:undefined} back={back}
      finish={(b,added)=>{setPhotos(undefined);setDone({id:b.id,added});change({book:b.id},{replace:true})}}/> :
      book || params.has('search') ? <>
        {selected && done?.id===selected.id && <p className="bk-note" role="status">已入库 {selected.refs.length} 题，新增 {done.added} 题，复用 {selected.refs.length-done.added} 题。</p>}
        {book && !selected ? <button className="bk-link" onClick={back}>返回题库</button> :
          <TextLibrary key={book} books={books} book={selected} back={back}/>}
      </> :
      <Home books={books} readPhotos={files=>setPhotos({id:'',files})}
        open={id=>{setPhotos(p=>p && !p.id ? {...p,id} : undefined);change({draft:id})}}/>}
  </div>
}
