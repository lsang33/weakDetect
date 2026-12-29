import type { ExamModule } from '../models/exam'
import { recordEntries } from './bookAttempts'
import { db } from '../db/database'
import type { BankQuestion, BankRef, TextBook, TextDraft } from '../models/bank'
import { fileId } from './intake'
import { indexTerms, inspectDraft, normalize, searchText } from './bankCore'

export async function saveDraft(draft:TextDraft,previous:number) {
  await db.transaction('rw',db.bankDrafts,async()=>{
    const before=await db.bankDrafts.get(draft.id)
    if (before?.updatedAt.getTime()!==previous) throw new Error('草稿已变动，请重新打开。')
    await db.bankDrafts.put(draft)
  })
}

export async function publishBook(draft:TextDraft) {
  const items=inspectDraft(draft).filter(i=>!i.row.skip)
  if (!draft.title.trim() || !items.length || items.some(i=>i.needsReview))
    throw new Error('请填写卷名，处理待核对的题目。')
  const registrations=items.filter(x=>x.row.register)
  if(registrations.some(x=>!x.content.module)) throw new Error('有待登记的题目缺少科目，请在上方选择全卷科目或补充本题科目。')
  const now=new Date()
  const unique=new Map<string,BankQuestion>()
  const refs:BankRef[]=[]
  // Hash before starting the IndexedDB transaction. Identical content can
  // belong to different papers with different page and question numbers.
  for (const {row,content} of items) {
    const id=await fileId(new Blob([JSON.stringify(content)]))
    unique.set(id,{...content,id,createdAt:now,terms:indexTerms(content)})
    refs.push({qid:id,number:row.number,printed:row.printed,page:row.page,section:row.section,marks:row.marks})
  }
  const book:TextBook={id:crypto.randomUUID(),title:draft.title.trim(),createdAt:now,refs}
  return db.transaction('rw',db.bankBooks,db.bankQuestions,db.bankDrafts,db.bankAttempts,db.mistakes,async()=>{
    const current=await db.bankDrafts.get(draft.id)
    if (current?.updatedAt.getTime()!==draft.updatedAt.getTime()) throw new Error('草稿已更新，请重新打开。')
    const keys=await db.bankQuestions.where('id').anyOf([...unique.keys()]).primaryKeys()
    keys.forEach(id=>unique.delete(id))
    await db.bankQuestions.bulkAdd([...unique.values()])
    await db.bankBooks.add(book)
    if (registrations.length) {
      const numbers=(k:'wrong'|'unsure')=>registrations.filter(x=>x.row.register?.[k]).map(x=>'全卷'+x.row.number).join(' ')
      await recordEntries(book,{wrong:numbers('wrong'),unsure:numbers('unsure'),mine:'',key:''})
    }
    await db.bankDrafts.delete(draft.id)
    return {book,added:unique.size}
  })
}

export async function deleteBook(id:string) {
  await db.transaction('rw',db.bankBooks,db.bankQuestions,db.bankAttempts,async()=>{
    const current=await db.bankBooks.get(id)
    if (!current) return
    const remove=new Set(current.refs.map(r=>r.qid))
    await db.bankAttempts.where('bookId').equals(id).delete()
    await db.bankBooks.delete(id)
    await db.bankBooks.each(b=>b.refs.forEach(r=>remove.delete(r.qid)))
    await db.bankQuestions.bulkDelete([...remove])
  })
}

export async function findQuestions(input:string,subject:ExamModule|'',offset:number,limit:number) {
  const query=normalize(input)
  const source=query.length>=2 ? db.bankQuestions.where('terms').equals(query.slice(0,2)) :
    subject ? db.bankQuestions.where('module').equals(subject) : db.bankQuestions.orderBy('createdAt').reverse()
  if (query) source.filter(q=>(!subject || q.module===subject) && searchText(q).includes(query))
  return source.offset(offset).limit(limit+1).toArray()
}
