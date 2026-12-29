import { db } from '../db/database'
import { mistakeRepository } from '../db/repositories/mistakeRepository'
import type { BankAttempt, BankRef, TextBook } from '../models/bank'
import { EntryType, ErrorType, QuestionType, type ExamModule } from '../models/exam'
import { planEntries, type EntryForm, type Entry } from './bookEntry'
import { renderQuestion } from './bankCore'

export function needSubject(r:Entry) {
  return r.record && (r.doubtful || r.outcome==='wrong') && !r.question.module
}

export async function previewEntries(book:TextBook,form:EntryForm) {
  const qs=await db.bankQuestions.bulkGet(book.refs.map(r=>r.qid))
  return planEntries(book.refs,new Map(qs.flatMap(q=>q?[[q.id,q] as const]:[])),form)
}

export async function recordEntries(book:TextBook,form:EntryForm,subject?:ExamModule,notes:Record<string,string>={}) {
  return db.transaction('rw',db.bankAttempts,db.bankQuestions,db.bankBooks,db.mistakes,async()=>{
    const current=await db.bankBooks.get(book.id)
    if (!current || JSON.stringify(current.refs)!==JSON.stringify(book.refs))
      throw new Error('试卷已变动，请重新核对。')
    const rows=await previewEntries(current,form)
    if (rows.some(needSubject) && !subject) throw new Error('请先为未分类的题目补科目。')
    const now=new Date(),batch=crypto.randomUUID()
    const attempts:BankAttempt[]=[]
    let added=0, reused=0, keys=0, promoted=0
    for(const row of rows) {
      const {ref,question:q,record,answer,mine,outcome,doubtful}=row
      if (row.newKey) { ref.key=answer; keys++ }
      const addToBook=record && (outcome==='wrong'||doubtful)
      if (record) attempts.push({id:crypto.randomUUID(),batch,bookId:current.id,createdAt:now,
        qid:ref.qid,number:ref.number,mine,answer,outcome,doubtful,note:notes[ref.number]?.trim() || ''})
      if (!row.newKey && !addToBook) continue
      const existing=await db.mistakes.where('bankId').equals(ref.qid).first()
      if (existing) {
        const same=existing.source===current.title && existing.questionNumber===ref.number
        const promote=outcome==='wrong' && existing.questionType===QuestionType.DOUBTFUL
        const fill=!!answer && !existing.correctAnswer && same
        const reopen=outcome==='wrong' && existing.mastered
        if (promote || fill || reopen) await mistakeRepository.update(existing.id,{
          ...(promote?{questionType:QuestionType.MISTAKE,myAnswer:mine||undefined}:{}),
          ...(fill?{correctAnswer:answer}:{}),...(reopen?{mastered:false,correctStreak:0}:{}),
        })
        if (promote) promoted++
        else if (addToBook) reused++
      } else if (addToBook) {
        await mistakeRepository.create({
          module:q.module || subject!,questionType:outcome==='wrong'?QuestionType.MISTAKE:QuestionType.DOUBTFUL,
          entryType:EntryType.MANUAL,errorType:ErrorType.UNCLASSIFIED,subCategory:'',knowledgePoint:q.topic,bankId:ref.qid,
          questionStem:renderQuestion(q),correctAnswer:answer||undefined,myAnswer:mine||undefined,
          notes:q.analysis||undefined,source:current.title,questionNumber:ref.number,
        })
        added++
      }
    }
    if (keys) await db.bankBooks.put(current)
    if (attempts.length) await db.bankAttempts.bulkAdd(attempts)
    return {keys,added,promoted,reused,attempts:attempts.length}
  })
}

// A single entry uses the same validation and append-only history as a whole paper.
export function markMistake(module:ExamModule,ref:BankRef,book:TextBook,myAnswer:string,doubtful=false,note='') {
  const index='全卷'+ref.number
  return recordEntries(book,{wrong:doubtful?'':index,unsure:doubtful?index:'',
    mine:myAnswer.trim()?index+myAnswer.trim():'',key:''},module,{[ref.number]:note})
}

export function saveNote(row:BankAttempt,note:string) {
  return db.transaction('rw',db.bankAttempts,async()=>{
    const saved=await db.bankAttempts.get(row.id)
    if(!saved || saved.note!==row.note) throw new Error('记录已变动，请重新打开。')
    await db.bankAttempts.update(row.id,{note:note.trim(),updatedAt:new Date()})
  })
}
