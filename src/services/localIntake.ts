import { imageBlob } from '../db/originals'
import { db } from '../db/database'
import type { ExamModule } from '../models/exam'
import type { Capture, Draft, Paper, PaperPage } from '../models/work'
import { compareChoices } from './intake'
import { aborted, withDeviceReader } from './deviceOcr'
import { extractQuestions, type TextPage } from './localText'
import { scanOrder } from './scanNumbers'

type Source = PaperPage & { batch: string }
export interface LocalInput {
  paper?: Paper
  rows?: Capture[]
  ids: string[]
  targets?: number[]
  module?: ExamModule
  forceImage?: boolean
}

function sources(input: LocalInput): Source[] {
  if (input.paper) {
    const paper = input.paper
    return paper.pages.map((p,i) => ({ ...p, batch:paper.id, name:`${paper.title} · 第 ${i+1} 页` }))
      .filter(p => p.role==='exam')
  }
  return [...(input.rows ?? [])].sort((a,b) =>
    a.scan && b.scan ? scanOrder(a,b) : a.pdf && a.pdf.id===b.pdf?.id ? a.pdf.page-b.pdf.page : a.createdAt.getTime()-b.createdAt.getTime())
    .map(row => ({ ...row, role:'exam', numbers: row.scan?.number?.toString() ?? row.suggestedNumbers ?? '' }))
}

async function blob(id: string) {
  const row = await db.originals.get(id)
  if (!row) throw new Error('原件缺失，请检查备份')
  return imageBlob(row)
}

function readable(text?: string) {
  if (!text || text.includes('\uFFFD')) return false
  return (text.match(/[\u3400-\u9fffA-Za-z0-9]/g)?.length ?? 0) >= 6
}

async function loadLegacy(pages: Source[], signal: AbortSignal) {
  const ids = new Set(pages.flatMap(p => p.pdf && p.textLayer === undefined ? [p.pdf.id] : []))
  for (const id of ids) {
    aborted(signal)
    const refs = pages.filter(p => p.pdf?.id===id)
    const { readPdfLayers } = await import('./pdfIntake')
    const texts = await readPdfLayers(await blob(id), refs.map(p => p.pdf!.page))
    refs.forEach((p,i) => { p.textLayer = texts[i].text })
  }
}

export async function singleText(page: Pick<PaperPage,'id'|'textLayer'|'pdf'>, signal: AbortSignal,
  report: (message: string) => void) {
  if (readable(page.textLayer)) return page.textLayer!
  if (page.pdf && page.textLayer===undefined) {
    const { readPdfLayers } = await import('./pdfIntake')
    const [result] = await readPdfLayers(await blob(page.pdf.id),[page.pdf.page])
    if (readable(result.text)) return result.text
  }
  return withDeviceReader(signal,report,async read => read(await blob(page.id)))
}

function parseLayers(pages: Source[]) {
  const byPage = new Map<string,Draft[]>()
  const groups = new Map<string,TextPage[]>()
  for (const [index,p] of pages.entries()) {
    if (!readable(p.textLayer)) continue
    const file = p.pdf?.id ?? p.batch
    const group = groups.get(file) ?? []
    const last = pages[index-1]
    const continuous = !!last && group.at(-1)?.id===last.id && (!p.pdf || p.pdf.page===Number(last.pdf?.page)+1)
    group.push({ id:p.id, text:p.textLayer!, continuous, number:/^\d+$/.test(p.numbers) ? p.numbers : undefined })
    groups.set(file,group)
  }
  for (const group of groups.values()) {
    const {questions} = extractQuestions(group)
    for (const {id,draft} of questions) {
      const list = byPage.get(id) ?? []
      list.push(draft)
      byPage.set(id,list)
    }
  }
  // If some pages have left the inbox, retain the original full-paper index.
  for (const p of pages) {
    const drafts = byPage.get(p.id)
    if (!drafts || !p.renumbered || !/^\d+(,\d+)*$/.test(p.numbers)) continue
    const numbers = p.numbers.split(',')
    if (numbers.length===drafts.length) drafts.forEach((draft,i) => { draft.number=numbers[i] })
  }
  return byPage
}

async function storePage(page: Source, drafts: Draft[], input: LocalInput) {
  return db.transaction('rw',db.papers,db.originals,db.inbox,db.jobs,async () => {
    if (input.paper) {
      const latest = await db.papers.get(input.paper.id)
      if (!latest || latest.updatedAt.getTime()!==input.paper.updatedAt.getTime()) throw new Error('试卷已修改，请重新打开')
    }
    const current = await db.inbox.get(page.id)
    if ((!current && !input.paper) || (current && (current.batch !== page.batch || current.answerText || current.drafts.length))
      || await db.jobs.get('ocr:'+page.id)) return false
    const refs = new Set([page.id,...drafts.flatMap(d => d.local?.related ?? [])])
    if (await db.originals.where('id').anyOf([...refs]).count() !== refs.size) return false
    const now = new Date()
    const targets = input.targets ?? current?.archiveTargets ?? []
    for (const draft of drafts) {
      if (input.module) draft.module = input.module
      draft.selected = targets.length ? targets.includes(Number(draft.number)) :
        compareChoices(draft.correctAnswer,draft.myAnswer)===false
    }
    await db.inbox.put({
      ...(current ?? { id:page.id, batch:page.batch, type:page.type, name:page.name, thumb:page.thumb, starred:page.starred,
        pdf:page.pdf, suggestedNumbers:page.numbers, textLayer:page.textLayer, renumbered:page.renumbered, createdAt:now }),
      updatedAt:now, drafts,
    })
    return true
  })
}

export async function localIntake(input: LocalInput, signal: AbortSignal, report: (text: string) => void) {
  const pages = sources(input)
  const picked = pages.filter(p => input.ids.includes(p.id))
  if (!picked.length || picked.length!==input.ids.length) throw new Error('请选择可提取的试题页')
  const issues: number[] = []
  let count = 0, skipped = 0, images = 0, textOnly = 0, missingModule = 0, detail = ''
  try {
    report('读取本机原件')
    if (!input.forceImage) await loadLegacy(pages,signal)
    const byPage = input.forceImage ? new Map<string,Draft[]>() : parseLayers(pages)
    // A text paper may include ads, diagrams and a closing QR code. Avoid inventing
    // questions by automatically running OCR on those non-text pages.
    const textPaper = pages.length > 1 && byPage.size >= pages.length/2
    let progress = ''
    await withDeviceReader(signal, msg => report(progress + msg), async read => {
      for (const [i,page] of picked.entries()) {
        aborted(signal)
        const n = input.paper ? input.paper.pages.findIndex(p=>p.id===page.id)+1 : pages.indexOf(page)+1
        progress = `${i+1} / ${picked.length} 页 · ${count} 题已存 · `
        report(progress + '正在拆题')
        const old = await db.inbox.get(page.id)
        if (old?.drafts.length || old?.answerText || await db.jobs.get('ocr:'+page.id)) { skipped++; continue }
        let drafts = byPage.get(page.id)
        if (!input.forceImage && !readable(page.textLayer) && page.pdf && textPaper && picked.length > 1) {
          issues.push(n)
          continue
        }
        if (input.forceImage || !readable(page.textLayer)) {
          const text = await read(await blob(page.id))
          aborted(signal)
          drafts = extractQuestions([{ id:page.id,text,image:true,number:/^\d+$/.test(page.numbers)?page.numbers:undefined }])
            .questions.map(q=>q.draft)
          images++
        } else textOnly++
        if (!drafts?.length) { issues.push(n); continue }
        if (await storePage(page,drafts,input)) {
          count+=drafts.length
          missingModule+=drafts.filter(d=>!d.module).length
        } else skipped++
      }
    })
  } catch (e) {
    detail = signal.aborted ? '已停止，先前保存的草稿继续保留。' :
      e instanceof Error && e.name==='QuotaExceededError' ? '存储空间不足，请先备份。' :
      e instanceof Error ? e.message : '本机识别失败，请分批重试。'
  }
  const note = [
    `本机提取 ${count} 题 · 文本 ${textOnly} 页 · 图片 ${images} 页。`,
    skipped ? `已有草稿、任务或状态变化，跳过 ${skipped} 页。` : '',
    issues.length ? `第 ${issues.slice(0,12).join('、')}${issues.length>12?' 等':''} 页未拆出独立题目，可能是封面、图片或续页。需要时可单独选页按图片提取。` : '',
    detail,
    missingModule ? `${missingModule} 题需补科目。` : '',
    count ? '请核对题号、科目和选项后收录。' : '',
  ].join('')
  return {count,note}
}
