import type { Capture, Paper, PaperPage, PaperStats } from '../models/work'
import { parseNumbers } from './intake'
import { scanOrder } from './scanNumbers'

export interface ResultFields {
  total: string
  wrong: string
  blank: string
  wrongNumbers: string
  blankNumbers: string
}

export function resultFields(stats?: PaperStats): ResultFields {
  return {
    total: stats?.total?.toString() ?? '', wrong: stats?.wrong?.toString() ?? '', blank: stats?.blank?.toString() ?? '',
    wrongNumbers: stats?.wrongNumbers.join(',') ?? '', blankNumbers: stats?.blankNumbers.join(',') ?? '',
  }
}

function count(value: string, label: string) {
  if (!value.trim()) return undefined
  if (!/^\d{1,4}$/.test(value.trim())) throw new Error(`${label}应是 0 到 9999 的整数`)
  return Number(value)
}

export function parseResults(fields: ResultFields): PaperStats {
  const total = count(fields.total, '总题数')
  if (total === 0) throw new Error('总题数至少为 1')
  const wrongNumbers = parseNumbers(fields.wrongNumbers, total)
  const blankNumbers = parseNumbers(fields.blankNumbers, total)
  const blanks = new Set(blankNumbers)
  if (wrongNumbers.some(n => blanks.has(n))) throw new Error('同一题不能同时标为答错和未答')
  const wrong = count(fields.wrong, '答错数') ?? (wrongNumbers.length || undefined)
  const blank = count(fields.blank, '未答数') ?? (blankNumbers.length || undefined)
  if (wrongNumbers.length > (wrong ?? 0) || blankNumbers.length > (blank ?? 0)) {
    throw new Error('题号数量超过对应的题数，请核对')
  }
  if ((wrong ?? 0) + (blank ?? 0) > (total ?? 9999)) throw new Error('答错和未答之和超过总题数')
  return { total, wrong, blank, wrongNumbers, blankNumbers }
}

export function correctCount({ total, wrong, blank }: PaperStats) {
  if (total === undefined || wrong === undefined || blank === undefined) return undefined
  return total - wrong - blank
}

export function paperTotals(papers: Paper[]) {
  let total = 0, correct = 0, complete = 0
  for (const paper of papers) {
    const result = correctCount(paper.stats)
    if (result === undefined) continue
    total += paper.stats.total!
    correct += result
    complete++
  }
  return { total, correct, complete }
}

export function sourceIds(pages: PaperPage[]) {
  return [...new Set(pages.flatMap(p => p.pdf ? [p.id, p.pdf.id] : [p.id]))]
}

export function draftPaper(rows: Capture[]): Paper {
  if (!rows.length || rows.some(r => r.batch !== rows[0].batch)) throw new Error('请先选择一个批次')
  const ordered = [...rows].sort((a,b) =>
    a.scan && b.scan ? scanOrder(a,b) : a.pdf && a.pdf.id === b.pdf?.id ? a.pdf.page-b.pdf.page :
      a.createdAt.getTime() - b.createdAt.getTime())
  const first = ordered[0]
  const pages: PaperPage[] = ordered.map(row => ({
    id: row.id, name: row.name, thumb: row.thumb, type: row.type, starred: row.starred, pdf: row.pdf, textLayer: row.textLayer, renumbered: row.renumbered,
    role: row.answerText ? row.personalSheet ? 'personal' : 'answers' : 'exam',
    numbers: row.scan?.number?.toString() ?? row.suggestedNumbers ??
      row.drafts.map(d => d.number).filter(n => /^[1-9]\d{0,3}$/.test(n)).join(','),
  }))
  return {
    id: first.batch, title: first.scan?.title || (first.pdf?.name ?? first.name).replace(/\.[^.]+$/, '').slice(0,80) || '未命名试卷',
    createdAt: first.createdAt, updatedAt: first.updatedAt, originalIds: sourceIds(pages),
    stats: { wrongNumbers: [], blankNumbers: [] }, pages,
  }
}

export function pagesForNumbers(pages: PaperPage[], wanted: number[]) {
  const match = new Map<number, string[]>()
  for (const p of pages) {
    if (p.role !== 'exam') continue
    for (const n of parseNumbers(p.numbers)) {
      if (!match.has(n)) match.set(n, [])
      match.get(n)!.push(p.id)
    }
  }
  const ids = new Set<string>(), missing: number[] = [], repeated: number[] = []
  for (const n of wanted) {
    const found = match.get(n)
    if (!found) missing.push(n)
    else if (found.length !== 1) repeated.push(n)
    else ids.add(found[0])
  }
  return { ids: [...ids], missing, repeated }
}

// One start number per exam page. Same-page shared material or split questions
// must be marked manually instead of guessing an overlapping range.
export function mapPageStarts(pages: PaperPage[], input: string, total?: number) {
  if (!total) throw new Error('请先在编辑成绩中保存总题数')
  const values = input.trim().split(/[,，、;；\s]+/).filter(Boolean)
  const size = pages.filter(p => p.role === 'exam').length
  if (!size || values.length !== size) throw new Error(`请按顺序填写 ${size} 个首题号，仅计试题页`)
  const starts = values.map(Number)
  if (values.some((v,i) => !/^[1-9]\d{0,3}$/.test(v) || starts[i] > total || (i && starts[i-1] >= starts[i]))) {
    throw new Error('首题号应为严格递增的正整数，且不得超过总题数')
  }
  let i = 0
  return pages.map(page => {
    if (page.role !== 'exam') return page
    const start = starts[i++], end = i < starts.length ? starts[i]-1 : total
    return { ...page, numbers: start === end ? String(start) : `${start}-${end}` }
  })
}
