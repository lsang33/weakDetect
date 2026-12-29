import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowLeft, BookOpen, ChevronRight, Trash2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { db } from '../db/database'
import type { BankQuestion, BankRef, TextBook } from '../models/bank'
import { MODULE_LABELS, type ExamModule } from '../models/exam'
import { BookEntry } from './BookEntry'
import { markMistake } from '../services/bookAttempts'
import { labelOf } from '../services/bookEntry'
import { deleteBook, findQuestions } from '../services/bank'
import { normalize, searchText } from '../services/bankCore'
import { SubjectPicker } from './BankReview'

type Hit={book:TextBook; q:BankQuestion; ref:BankRef; title:string; sourceCount:number}
const size=15
async function search(books:TextBook[],book?:TextBook,query='',module:ExamModule|''='',offset:number=0) {
  const hits:Hit[]=[]
  if (book) {
    // Keep original ordering even for questions reused by multiple papers.
    const term=normalize(query)
    let matched=0
    for (let i=(term||module)?0:offset;i<book.refs.length && hits.length<=size;i+=32) {
      const refs=book.refs.slice(i,i+32)
      const questions=await db.bankQuestions.bulkGet(refs.map(r=>r.qid))
      questions.forEach((q,j)=>{
        if (!q || (module && q.module!==module) || (term && !searchText(q).includes(term))) return
        if ((term || module) && matched++<offset) return
        hits.push({q,book,ref:refs[j],title:book.title,sourceCount:1})
      })
    }
  } else {
    const list=await findQuestions(query,module,offset,size)
    const ids=new Set(list.map(q=>q.id))
    const sources=new Map<string,{book:TextBook;title:string;ref:BankRef;sourceCount:number}>()
    for (const b of books) for (const ref of b.refs) if (ids.has(ref.qid)) {
      const prev=sources.get(ref.qid)
      if (prev) prev.sourceCount++
      else sources.set(ref.qid,{ref,book:b,title:b.title,sourceCount:1})
    }
    for (const q of list) {
      const source=sources.get(q.id)
      if (source) hits.push({q,...source})
    }
  }
  return hits
}

function Detail({hit}:{hit:Hit}) {
  const {q,book,ref}=hit
  const [unsure,flag]=useState(false)
  const navigate=useNavigate()
  const [subject,choose]=useState(q.module)
  const [mine,answer]=useState('')
  const [error,fail]=useState('')
  const link=useLiveQuery(()=>db.mistakes.where('bankId').equals(q.id).first(),[q.id])
  return <div className="bk-panel">
    {q.material && <div className="bk-material">{q.material}</div>}
    <p className="whitespace-pre-line text-[15px] leading-7">{q.stem}</p>
    {q.options.map((opt,i)=><div className="flex gap-2 text-sm" key={i}><b className="text-pine">{String.fromCharCode(65+i)}.</b><span>{opt}</span></div>)}
    {q.topic && <p>知识点 · {q.topic}</p>}
    {(ref.key || q.answer || q.analysis) && <details><summary>查看答案与解析</summary>
      <p className="whitespace-pre-line">{ref.key || q.answer || '未提供答案'}{q.analysis && '\n'+q.analysis}</p></details>}
    {link ? <button className="bk-action" onClick={()=>navigate('/mistakes/'+link.id)}>查看已收录的错题 <ChevronRight size={15}/></button> : null}
      <details>
        <summary>{link?'再记一次作答':'加入错题本'}</summary>
        <div className="mt-2 space-y-2">
          <SubjectPicker value={subject} label="错题科目" empty="请选择科目" change={choose}/>
          <div className="bk-row">
            <button className="bk-tab" aria-pressed={!unsure} onClick={()=>flag(false)}>错题</button>
            <button className="bk-tab" aria-pressed={unsure} onClick={()=>flag(true)}>存疑</button>
          </div>
          <input aria-label="我的答案"  placeholder="我的答案（可选）" value={mine} onChange={e=>answer(e.target.value)}/>
          <button className="bk-action main w-full" disabled={!subject} onClick={async()=>{
            if (!subject) return
            try { await markMistake(subject,ref,book,mine,unsure);answer('');fail('已记录本次作答。') } catch(e) { fail(e instanceof Error?e.message:'收录失败，请检查设备空间。') }
          }}>{link?'保存本次作答':'确认加入错题本'}</button>
          {error && <p role="alert">{error}</p>}
        </div>
      </details>
  </div>
}

export function TextLibrary({books,book,back}:{books:TextBook[];book?:TextBook;back:()=>void}) {
  const [value,setValue]=useState('')
  const [query,setQuery]=useState('')
  const [subject,choose]=useState<ExamModule>()
  const [offset,turn]=useState(0)
  const [error,fail]=useState('')
  const hits=useLiveQuery(()=>search(books,book,query,subject ?? '',offset),[books,book,query,subject,offset])
  const titles=query && !book ? books.filter(b=>normalize(b.title).includes(normalize(query))) : []
  const navigate=useNavigate()
  return <section>
    <div className="bk-row">
      <button className="bk-link" onClick={back}><ArrowLeft size={16}/> 返回题库</button>
      {book && <button className="bk-link ml-auto text-vermilion" onClick={async()=>{
        if (!confirm('删除本卷、本卷作答与复盘记录及仅属于本卷的题目？已加入错题本的记录和其他试卷保留。')) return
        try { await deleteBook(book.id);back() } catch { fail('删除失败，试卷未修改。') }
      }}><Trash2 size={14}/>删除本卷</button>}
    </div>
    <h2 className="bk-title">{book?.title || '全部题目'}</h2>
    {book && <p className="bk-hint">全卷 {book.refs.length} 题 · 按卷内顺序排列</p>}
    {book && <BookEntry book={book}/>}
    <form className="bk-row my-3" onSubmit={e=>{e.preventDefault(); setQuery(value.trim()); turn(0)}}>
      <input type="search" placeholder="题干、选项、知识点、解析" aria-label="搜索题目" value={value}
        onChange={e=>{setValue(e.target.value); if(!e.target.value){setQuery('');turn(0)}}}/>
      <button className="bk-action main" type="submit">搜索</button>
    </form>
    <SubjectPicker label="按科目筛选" value={subject} change={s=>{choose(s);turn(0)}} empty="全部科目"/>
    {error && <p role="alert">{error}</p>}
    {titles.map(b=><button key={b.id} className="bk-line" onClick={()=>navigate('/bank?book='+encodeURIComponent(b.id))}>
      <BookOpen size={16}/><span>{b.title}</span><ChevronRight size={15}/></button>)}
    {hits===undefined ? <p className="bk-hint my-6">正在查找…</p> : !hits.length && !titles.length ?
      <p className="bk-hint my-6">{query || subject ? '没有匹配的题目，试试其他关键词或科目。':'还没有已入库的题目。'}</p> :
      hits.slice(0,size).map(({q,ref,title,sourceCount},i)=>
        <details key={q.id+'-'+ref.number} className="bk-entry">
          <summary>
            <span className="bk-hint block mb-1">{title} · {ref.section?labelOf(ref):'第 '+ref.number+' 题'} {!ref.section && ref.printed && ref.printed!==ref.number && '（原题 '+ref.printed+'）'}
              {sourceCount>1 && ' · 共 '+sourceCount+' 处来源'}</span>
            <span className="bk-preview">{q.stem}</span>
            <span className="text-xs text-pine">{q.module?MODULE_LABELS[q.module]:'科目待定'} · {q.kind} · 第 {ref.page} 页</span>
          </summary>
          <Detail hit={hits[i]}/>
        </details>)}
    {(offset>0 || (hits && hits.length>size)) && <div className="bk-row justify-between mt-4">
      <button className="bk-action" disabled={!offset} onClick={()=>{turn(offset-size);window.scrollTo(0,0)}}>上一页</button>
      <span>第 {offset/size+1} 页</span>
      <button className="bk-action" disabled={!hits || hits.length<=size} onClick={()=>{turn(offset+size);window.scrollTo(0,0)}}>下一页</button>
    </div>}
  </section>
}
