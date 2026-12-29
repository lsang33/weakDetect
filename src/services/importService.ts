import { indexTerms } from './bankCore'
import type { BankAttempt, TextBook, BankContent } from '../models/bank'
import { db } from '../db/database'
import { EntryType, ErrorType, ExamModule, QuestionType } from '../models/exam'
import type { MistakeRecord } from '../models/mistake'
import type { PracticeRecord } from '../models/analytics'
import type { PaperPage, PaperStats } from '../models/work'
import { parseNumbers } from './intake'
import { parseResults, resultFields, sourceIds } from './paperCore'
import { isAligned } from './practice'

export const tableNames = {
  bankAttempts: '作答与复盘', bankQuestions: '文本题目', bankBooks: '文本试卷', bankDrafts: '文本草稿',
  mistakes: '错题', practiceRecords: '练习记录', moduleAnalyses: '模块分析',
  inbox: '收件箱', originals: '原件', papers: '试卷库',
  reviewPlans: '复习计划', analysisReports: '分析报告', practiceSessions: '练习会话',
}
type Name = keyof typeof tableNames
type Row = { id: string }
export type Backup = { exportedAt?: Date } & Record<Name, Row[]>
const names = Object.keys(tableNames) as Name[]
const dates = new Set(['createdAt', 'reviewedAt', 'analyzedAt', 'attemptedAt',
  'completedAt', 'lastMistakeDate', 'weekStart', 'updatedAt', 'exportedAt', 'answeredAt'])

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
const validId = (value: unknown) => typeof value === 'string' && Boolean(value.trim())
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const strings = (row: Record<string, unknown>, keys: string[]) =>
  keys.every(k => row[k] === undefined || typeof row[k] === 'string')

function validPdf(value: unknown) {
  if (value === undefined) return true
  return isObject(value) && typeof value.id === 'string' && /^pdf-[a-f0-9]{64}$/.test(value.id) &&
    typeof value.name === 'string' && count(value.page) && count(value.total) &&
    Number(value.page) > 0 && Number(value.page) <= Number(value.total)
}

function numberList(value: unknown) {
  return Array.isArray(value) && value.length <= 9999 && new Set(value).size === value.length &&
    value.every(n => count(n) && n > 0 && n <= 9999)
}

function localFields(value: Record<string,unknown>) {
  return strings(value, ['textLayer']) && (value.renumbered === undefined || typeof value.renumbered === 'boolean')
}

function validPaper(row: Record<string, unknown>) {
  if (!validId(row.title) || !(row.updatedAt instanceof Date) || !Array.isArray(row.pages) || !row.pages.length ||
    !Array.isArray(row.originalIds) || !isObject(row.stats)) return false
  const stats = row.stats
  if (![stats.total, stats.wrong, stats.blank].every(n => n === undefined || count(n)) ||
    !numberList(stats.wrongNumbers) || !numberList(stats.blankNumbers)) return false
  try {
    parseResults(resultFields(stats as unknown as PaperStats))
    for (const page of row.pages) {
      if (!isObject(page) || !localFields(page) || !validId(page.id) || typeof page.name !== 'string' || !validPdf(page.pdf) ||
        !Object.values(QuestionType).includes(page.type as QuestionType) || typeof page.starred !== 'boolean' ||
        typeof page.thumb !== 'string' || !page.thumb.startsWith('data:image/jpeg;base64,') ||
        typeof page.role !== 'string' || !['exam','answers','personal','report','other'].includes(page.role) ||
        typeof page.numbers !== 'string') return false
      parseNumbers(page.numbers)
    }
    const pages = row.pages as PaperPage[]
    return new Set(pages.map(p => p.id)).size === pages.length &&
      JSON.stringify(sourceIds(pages)) === JSON.stringify(row.originalIds)
  } catch { return false }
}

function validRow(name: Name, row: unknown): row is Row {
  if (!isObject(row) || !validId(row.id)) return false
  if (name === 'originals') {
    if (typeof row.image !== 'string') return false
    const match = /^data:(application\/pdf|image\/(?:jpeg|png|webp|gif|bmp|avif|heic|heif|jpg));base64,/i.exec(row.image)
    if (!match || (match[1] === 'application/pdf') !== /^pdf-[a-f0-9]{64}$/.test(String(row.id))) return false
    const bytes = atob(row.image.slice(match[0].length))
    row.image = Uint8Array.from(bytes, c => c.charCodeAt(0)).buffer
    row.mime = match[1]
    return bytes.length > 0
  }
  if (name === 'reviewPlans') return typeof row.date === 'string' && Array.isArray(row.items)
  if (!(row.createdAt instanceof Date)) return false
  const kind = (k:unknown) => k==='选择' || k==='判断' || k==='其他'
  const subject = (m:unknown) => m===undefined || Object.values(ExamModule).includes(m as ExamModule)
  const text = (v:unknown) => typeof v==='string'
  const position = (r:Record<string,unknown>) => count(r.page) && Number(r.page)>0 && text(r.number) && text(r.printed) &&
    (r.section===undefined || ['判断','单选','多选'].includes(String(r.section)) && text(r.section)) &&
    (r.key===undefined || typeof r.key==='string' && /^(?:[A-H]{1,8}|对|错)$/.test(r.key)) &&
    (r.marks===undefined || isObject(r.marks) && strings(r.marks,['original','correction']) &&
      (r.marks.unsure===undefined || typeof r.marks.unsure==='boolean'))
  switch (name) {
    case 'bankAttempts':
      return [row.batch,row.bookId,row.qid,row.number].every(validId) &&
        (row.updatedAt===undefined || row.updatedAt instanceof Date) &&
        [row.mine,row.answer,row.note].every(text) && typeof row.doubtful==='boolean' &&
        (row.outcome==='unknown'||row.outcome==='wrong'||row.outcome==='correct')
    case 'bankBooks':
      return validId(row.title) && Array.isArray(row.refs) && row.refs.length>0 &&
        row.refs.every(r=>isObject(r) && position(r) && validId(r.number) && validId(r.qid))
    case 'bankDrafts':
      return (row.viaQwen===undefined || typeof row.viaQwen==='boolean') && (row.omitted===undefined || numberList(row.omitted)) && row.updatedAt instanceof Date && text(row.title) && subject(row.subject) &&
        Array.isArray(row.rows) && row.rows.length>0 && row.rows.every(r=>isObject(r) && position(r) &&
          (r.register===undefined || (isObject(r.register) && typeof r.register.wrong==='boolean' &&
            typeof r.register.unsure==='boolean' && (r.register.wrong || r.register.unsure))) &&
          subject(r.module) && kind(r.kind) && [r.raw,r.answer,r.topic,r.analysis].every(text) &&
          typeof r.skip==='boolean' && typeof r.reviewed==='boolean' && Array.isArray(r.warnings) && r.warnings.every(text))
    case 'bankQuestions':
      if (!validId(row.stem) || !subject(row.module) || !kind(row.kind) ||
        ![row.answer,row.material,row.analysis,row.topic].every(text) || !Array.isArray(row.options) ||
        !row.options.every(validId) || (row.kind==='选择' ? row.options.length<4 || row.options.length>8 : row.options.length>0)) return false
      row.terms=indexTerms(row as unknown as BankContent)
      return true
    case 'papers': return validPaper(row)
    case 'inbox':
      if (!localFields(row) || !validPdf(row.pdf) || !strings(row, ['suggestedNumbers']) ||
          (row.archiveTargets !== undefined && !numberList(row.archiveTargets))) return false
      if (row.suggestedNumbers) {
        try { parseNumbers(String(row.suggestedNumbers)) } catch { return false }
      }
      if (row.scan !== undefined) {
        const s = row.scan
        if (!isObject(s) || (s.kind !== 'paper' && s.kind !== 'recording') || typeof s.title !== 'string' ||
          !count(s.order) || !s.order || [s.number, s.expected].some(n => n !== undefined && (!count(n) || !n || Number(n) > 9999)) ||
          (s.seconds !== undefined && (typeof s.seconds !== 'number' || !Number.isFinite(s.seconds) || s.seconds < 0)) ||
          [s.weak, s.numbered].some(v => v !== undefined && typeof v !== 'boolean')) return false
      }
      return (row.personalSheet === undefined || typeof row.personalSheet === 'boolean') && strings(row, ['answerText']) && row.updatedAt instanceof Date && typeof row.name === 'string' && validId(row.batch) &&
        typeof row.thumb === 'string' && row.thumb.startsWith('data:image/jpeg;base64,') &&
        Object.values(QuestionType).includes(row.type as QuestionType) &&
        typeof row.starred === 'boolean' && Array.isArray(row.drafts) && row.drafts.every(d =>
          isObject(d) && typeof d.selected === 'boolean' &&
          (d.local === undefined || (isObject(d.local) && (d.local.kind === 'pdf' || d.local.kind === 'image') &&
            typeof d.local.printed === 'string' && typeof d.local.section === 'string' && typeof d.local.note === 'string' &&
            Array.isArray(d.local.related) && d.local.related.every(validId))) &&
          (d.module === undefined || Object.values(ExamModule).includes(d.module as ExamModule)) &&
          ['number','questionStem','knowledgePoint','subCategory','correctAnswer','myAnswer'].every(k => typeof d[k] === 'string'))
    case 'mistakes': {
      if (row.insight !== undefined && (!isObject(row.insight) ||
        !['signature','tag','cause','action'].every(k => typeof (row.insight as Record<string, unknown>)[k] === 'string'))) return false
      if (row.extraOriginalIds !== undefined && (!Array.isArray(row.extraOriginalIds) || !row.extraOriginalIds.every(validId))) return false
      if (!strings(row, ['originalId', 'questionNumber', 'bankId'])) return false
      row.knowledgePoint ??= ''
      row.subCategory ??= ''
      row.questionType ??= QuestionType.MISTAKE
      row.entryType ??= EntryType.MANUAL
      row.reviewCount ??= 0
      row.mastered ??= false
      row.updatedAt ??= row.reviewedAt ?? row.createdAt
      const diag = row.quickDiagnosis
      if (diag != null && (!isObject(diag) || !strings(diag, ['solution', 'aiAnswer', 'traps',
        'rootCause', 'fix', 'examPoint', 'keyDifferentiator', 'difficulty', 'userErrorStep',
        'step1Solution', 'step1RootCause', 'step1AiAnswer']))) return false
      const attempts = row.improvementAttempts
      if (attempts != null && (!Array.isArray(attempts) || !attempts.every(a =>
        isObject(a) && a.attemptedAt instanceof Date && typeof a.method === 'string' &&
        typeof a.result === 'string' && strings(a, ['notes'])))) return false
      return Object.values(ExamModule).includes(row.module as ExamModule) &&
        Object.values(ErrorType).includes(row.errorType as ErrorType) &&
        Object.values(EntryType).includes(row.entryType as EntryType) &&
        Object.values(QuestionType).includes(row.questionType as QuestionType) &&
        typeof row.mastered === 'boolean' && count(row.reviewCount) &&
        count(row.practiceWrongCount ?? 0) && count(row.correctStreak ?? 0) &&
        (row.starred === undefined || typeof row.starred === 'boolean') &&
        (row.difficulty == null || (typeof row.difficulty === 'number' && [1, 2, 3, 4, 5].includes(row.difficulty))) &&
        strings(row, ['knowledgePoint', 'subCategory', 'questionStem', 'correctAnswer',
          'myAnswer', 'notes', 'source', 'judgmentSubType'])
    }
    case 'practiceRecords':
      // 允许旧版不等长记录原样恢复。回顾页隔离无法对应的答案。
      return ['practice', 'exam'].includes(String(row.mode)) &&
        Array.isArray(row.questionIds) && row.questionIds.every(validId) &&
        Array.isArray(row.results) && row.results.length > 0 && row.results.every(r =>
          isObject(r) && typeof r.userAnswer === 'string' && typeof r.correct === 'boolean' &&
          count(r.timeMs) && strings(r, ['questionId', 'correctAnswer']))
    case 'moduleAnalyses':
      row.perQuestionAnalysis ??= {}
      return (row.population === undefined || count(row.population)) && strings(row, ['signature']) &&
        typeof row.module === 'string' && typeof row.summary === 'string' &&
        (row.questionIds === undefined || (Array.isArray(row.questionIds) && row.questionIds.every(validId))) &&
        Array.isArray(row.patterns) && row.patterns.every(p => isObject(p) && typeof p.pattern === 'string'
          && strings(p, ['cause', 'suggestion']) && Array.isArray(p.relatedMistakeIds) && p.relatedMistakeIds.every(validId)) &&
        isObject(row.perQuestionAnalysis) && Object.values(row.perQuestionAnalysis).every(v => typeof v === 'string')
    case 'analysisReports': return Array.isArray(row.mistakeIds)
    case 'practiceSessions': return Array.isArray(row.questions)
  }
}

export function parseBackup(text: string): Backup {
  const raw = JSON.parse(text, (key, value) => {
    if (value == null || !dates.has(key)) return value
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('日期格式无效')
    return new Date(value)
  })
  if (!isObject(raw) || !names.some(name => name in raw)) throw new Error('没有可识别的业务表')
  if (raw.version !== undefined && raw.version !== 1 && raw.version !== 2 && raw.version !== 3 && raw.version !== 4 && raw.version !== 5 && raw.version !== 6) throw new Error('不支持此备份版本')
  for (const name of names) {
    if (raw[name] === undefined) raw[name] = []
    const rows = raw[name]
    if (!Array.isArray(rows)) throw new Error(`${tableNames[name]}应为数组`)
    const ids = new Set<string>()
    rows.forEach((row, i) => {
      if (!validRow(name, row) || ids.has(row.id)) {
        throw new Error(`${tableNames[name]}第 ${i + 1} 条格式异常或 ID 重复`)
      }
      ids.add(row.id)
    })
  }
  const questionIds = new Set((raw.bankQuestions as Row[]).map(q=>q.id))
  for (const book of raw.bankBooks as TextBook[]) {
    if (book.refs.some(ref=>!questionIds.has(ref.qid))) throw new Error('文本试卷缺少关联题目，未导入')
  }
  const books = new Map((raw.bankBooks as TextBook[]).map(b=>[b.id,new Map(b.refs.map(r=>[r.number,r.qid]))]))
  for(const a of raw.bankAttempts as BankAttempt[]) {
    if(books.get(a.bookId)?.get(a.number)!==a.qid) throw new Error('作答记录缺少关联试卷或题目，未导入')
  }
  const published = new Set((raw.bankBooks as Row[]).map(b=>b.id))
  if ((raw.bankDrafts as Row[]).some(d=>published.has(d.id))) throw new Error('同一份试卷不能同时是草稿和已发布试卷')
  const originals = new Map((raw.originals as {id: string; mime: string}[]).map(row => [row.id, row.mime]))
  for (const paper of raw.papers as {pages: PaperPage[]}[]) for (const page of paper.pages) {
    if (!originals.get(page.id)?.startsWith('image/') || (page.pdf && originals.get(page.pdf.id) !== 'application/pdf')) {
      throw new Error('试卷缺少原图或 PDF，未导入')
    }
  }
  return raw as Backup
}

function shouldUpdate(name: Name, local: Row, incoming: Row) {
  if (name==='bankBooks') {
    const a=local as TextBook,b=incoming as TextBook
    if (a.refs.length!==b.refs.length || a.refs.some((r,i)=>r.number!==b.refs[i].number || r.qid!==b.refs[i].qid))
      throw new Error('同名试卷 ID 对应不同题目，已停止合并')
    let changed=false
    b.refs=b.refs.map((r,i)=>{
      const old=a.refs[i]
      if (old.key && r.key && old.key!==r.key) throw new Error('试卷标准答案冲突，请先核对备份')
      if (r.key && !old.key) {changed=true;return {...old,key:r.key}}
      return old
    })
    return changed
  }
  if (name === 'bankAttempts' || name === 'mistakes' || name === 'inbox' || name === 'papers' || name === 'bankDrafts') {
    const stamp = (r: MistakeRecord) => new Date(r.updatedAt ?? r.createdAt).getTime()
    return stamp(incoming as MistakeRecord) > stamp(local as MistakeRecord)
  }
  if (name !== 'practiceRecords') return false
  const a = local as PracticeRecord, b = incoming as PracticeRecord
  // 仅允许同一轮未完成的刷题由相同前缀续写。
  return a.mode === 'practice' && b.mode === a.mode && a.plannedCount !== undefined &&
    a.plannedCount === b.plannedCount && a.results.length < b.results.length &&
    isAligned(a) && isAligned(b) && a.questionIds.every((id, i) =>
      id === b.questionIds[i] && JSON.stringify(a.results[i]) === JSON.stringify(b.results[i]))
}

export function mergeBackup(data: Backup, apply = false) {
  return db.transaction(apply ? 'rw' : 'r', db.tables, async () => {
    const summary = []
    for (const name of names) {
      const table = db.table<Row, string>(name)
      const rows = data[name]
      // Immutable text items and originals only need an existence check. Avoid
      // loading every question (and its posting list) twice on a large restore.
      const immutable = name==='originals' || name==='bankQuestions'
      const known = immutable && rows.length ? new Set(await table.toCollection().primaryKeys()) : null
      const existing = known ? rows.map(r => known.has(r.id) ? r : undefined) : await table.bulkGet(rows.map(row => row.id))
      let added = 0, updated = 0
      const published = name==='bankDrafts' && rows.length ? new Set(await db.bankBooks.toCollection().primaryKeys()) : null
      const changes = rows.filter((row, i) => {
        if (published?.has(row.id)) return false
        const local = existing[i]
        if (!local) added++
        else if (shouldUpdate(name, local, row)) updated++
        else return false
        return true
      })
      const before = await table.count()
      summary.push({ name, added, updated, skipped: rows.length - changes.length, before, total: rows.length })
      if (apply && changes.length) await table.bulkPut(changes)
    }
    return summary
  })
}
