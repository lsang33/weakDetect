import { db, mistakeRepository } from '../db'
import { EntryType, ErrorType, mapModule, QuestionType } from '../models/exam'
import { releaseOriginal } from '../db/originals'
import type { Capture, Draft, ScanInfo, PdfSource } from '../models/work'
import type { OcrResult } from './ocrService'

export function parseNumbers(input: string, max = 9999) {
  const values = new Set<number>()
  for (const part of input.trim().split(/[,，、;；\s]+/).filter(Boolean)) {
    const match = /^(\d+)(?:[-–—~至](\d+))?$/.exec(part)
    if (!match) throw new Error('请用逗号和短横线填写，例如 1,3,5-8')
    const start = Number(match[1]), end = Number(match[2] ?? start)
    if (start < 1 || end < start || end > max) throw new Error(`编号应在 1 至 ${max} 之间，并按从小到大填写范围`)
    for (let i = start; i <= end; i++) values.add(i)
  }
  return [...values]
}

export function parseKey(input: string) {
  const answers = new Map<number, string>()
  for (const token of input.toUpperCase().replace(/(\d+)\s*[:：.、]?\s*([A-E对错]+)/g, '$1$2 ')
    .split(/[,，;；、\s]+/).filter(Boolean)) {
    const match = /^([1-9]\d*)([A-E]+|对|错)$/.exec(token)
    if (!match || answers.has(Number(match[1]))) throw new Error('请核对答案格式和重复题号，例如 3B 7A 12对')
    answers.set(Number(match[1]), match[2])
  }
  return answers
}

export function draftFrom(result?: OcrResult): Draft {
  return {
    number: result?.number ?? '', questionStem: result?.questionStem ?? '',
    module: mapModule(result?.module), knowledgePoint: result?.knowledgePoint ?? '',
    subCategory: result?.subCategory ?? '', correctAnswer: result?.correctAnswer ?? '',
    selected: true, myAnswer: result?.myAnswer ?? '',
  }
}

export function stemKey(value = '') {
  return value.normalize('NFKC').trim().replace(/\s+/g, '').replace(/^\d+[.、]/, '')
}

export async function fileId(file: Blob) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function captureImage(image: Blob, name: string, batch: string, type: QuestionType, starred: boolean,
  scan?: ScanInfo, replace?: string, source?: { pdf?: PdfSource; file?: Blob; suggestedNumbers?: string; textLayer?: string; renumbered?: boolean }) {
  if (!/^image\/(jpeg|jpg|png|webp|gif|avif|bmp|heic|heif)$/i.test(image.type)) {
    throw new Error('请使用常见位图格式，例如 JPEG 或 PNG')
  }
  const id = source?.pdf ? `${source.pdf.id}/${source.pdf.page}` : await fileId(image)
  if (await db.inbox.get(id) || await db.originals.where('id').equals(id).count()) return false
  const bytes = await image.arrayBuffer()
  const pdfId = source?.pdf?.id
  const pdf = pdfId && source?.file && !await db.originals.where('id').equals(pdfId).count()
    ? await source.file.arrayBuffer() : undefined
  const url = URL.createObjectURL(image)
  const img = new Image()
  img.src = url
  try {
    await img.decode()
    const scale = Math.min(1, 180 / Math.max(img.width, img.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.width * scale))
    canvas.height = Math.max(1, Math.round(img.height * scale))
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    const thumb = canvas.toDataURL('image/jpeg', 0.7)
    return await db.transaction('rw', [db.inbox, db.originals, ...(replace ? [db.jobs, db.mistakes, db.papers] : [])], async () => {
      if (await db.originals.where('id').equals(id).count()) return false
      const now = new Date()
      if (replace) {
        // 原图和顺序一并替换。其他窗口已整理过的页禁止覆盖。
        const old = await db.inbox.get(replace)
        if (!old?.scan || old.batch !== batch || old.drafts.length || old.answerText ||
          await db.jobs.get('ocr:' + replace)) throw new Error('页面状态已变，请回收件箱核对')
        await db.inbox.delete(replace)
        await releaseOriginal(replace)
      }
      if (pdfId && !await db.originals.where('id').equals(pdfId).count()) {
        if (!pdf) throw new Error('PDF 文件状态已更改，请重新导入')
        await db.originals.add({ id: pdfId, image: pdf, mime: 'application/pdf' })
      }
      await db.originals.add({ id, image: bytes, mime:image.type })
      await db.inbox.add({ id, name, thumb, type, starred, batch, scan, pdf: source?.pdf, textLayer: source?.textLayer, renumbered: source?.renumbered, suggestedNumbers: source?.suggestedNumbers, drafts: [], createdAt: now, updatedAt: now })
      return true
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function discardCapture(id: string) {
  await db.transaction('rw', db.inbox, db.originals, db.jobs, db.mistakes, db.papers, async () => {
    const row = await db.inbox.get(id)
    const pdf = row?.pdf
    await db.inbox.delete(id)
    await db.jobs.delete('ocr:' + id)
    await releaseOriginal(id)
    if (pdf) await releaseOriginal(pdf.id)
    for (const extra of row?.drafts.flatMap(d => d.local?.related ?? []) ?? []) await releaseOriginal(extra)
  })
}

export function pickScanPages(scope: Capture[], pending: Capture[], input: string) {
  const numbered = scope.some(r => r.scan?.numbered)
  const requested = parseNumbers(input)
  if (!requested.length) throw new Error('请填写指定编号')
  return requested.map(n => {
    const found = scope.filter(r => (numbered ? r.scan?.number : r.scan?.order) === n)
    if (found.length !== 1 || !pending.some(row => row.id === found[0].id)) {
      throw new Error(`编号 ${n} 缺失、重复或已处理，请核对后重试。`)
    }
    return found[0]
  })
}

function canonicalChoice(value: string) {
  const choice = value.toUpperCase().trim()
  if (!/^([A-E]+|对|错)$/.test(choice) || new Set(choice).size !== choice.length) return ''
  return [...choice].sort().join('')
}

export function compareChoices(standard: string, mine: string) {
  const a = canonicalChoice(standard), b = canonicalChoice(mine)
  if (!a || !b || /^[对错]$/.test(a) !== /^[对错]$/.test(b)) return undefined
  return a === b
}

export function applyNumbers(rows: Capture[], numbers: string, key: string, personal = '', compare = false) {
  const wanted = parseNumbers(numbers)
  const answers = parseKey(key)
  const mine = parseKey(personal)
  if (!compare && !wanted.length && !answers.size && !mine.size) throw new Error('请填写题号、参考答案或个人作答')
  const counts = new Map<number, number>()
  for (const row of rows) for (const d of row.drafts) {
    const n = Number(d.number)
    if (n > 0) counts.set(n, (counts.get(n) ?? 0) + 1)
  }
  const requests = [...new Set([...wanted, ...answers.keys(), ...mine.keys()])]
  const ambiguous = requests.filter(n => counts.get(n) !== 1)
  if (ambiguous.length) throw new Error(`以下题号缺失或重复，请先核对：${ambiguous.join('、')}`)
  let compared = 0
  const updated = rows.map(row => ({ ...row, updatedAt: new Date(), drafts: row.drafts.map(d => {
    const n = Number(d.number)
    const correctAnswer = answers.get(n) ?? d.correctAnswer
    const myAnswer = mine.get(n) ?? d.myAnswer
    const match = compareChoices(correctAnswer, myAnswer)
    if (match !== undefined) compared++
    const selected = compare ? match === false : wanted.length ? wanted.includes(n) : d.selected
    return { ...d, selected, correctAnswer, myAnswer }
  }) }))
  if (compare && !compared) throw new Error('没有能比对的客观题，请先核对标准答案和个人作答。')
  return updated
}

// 所选页面共用事务，失败保留所有草稿。原图只存一份，多题按 ID 引用。
export async function acceptCaptures(ids: string[], allowDuplicate = false) {
  return db.transaction('rw', db.inbox, db.mistakes, db.jobs, db.papers, db.originals, async () => {
    const rows = await db.inbox.bulkGet(ids)
    const seen = new Set((await db.mistakes.toArray()).map(m => stemKey(m.questionStem)).filter(Boolean))
    let count = 0, duplicates = 0, incomplete = 0
    for (const row of rows) {
      if (!row) continue
      const keep: Draft[] = []
      for (const draft of row.drafts) {
        if (!draft.selected) { keep.push(draft); continue }
        const key = stemKey(draft.questionStem)
        if (!key || !draft.module) { keep.push(draft); incomplete++; continue }
        if (!allowDuplicate && seen.has(key)) { keep.push(draft); duplicates++; continue }
        seen.add(key)
        await mistakeRepository.create({
          module: draft.module, questionType: row.type, errorType: ErrorType.UNCLASSIFIED,
          entryType: EntryType.PHOTO, originalId: row.id, extraOriginalIds: draft.local?.related,
          source: draft.local?.section ? `${row.name} · ${draft.local.section} ${draft.local.printed}${draft.local.printed !== draft.number ? '（全卷 ' + draft.number + '）' : ''}` : row.name,
          questionNumber: draft.number, questionStem: draft.questionStem.trim(),
          correctAnswer: draft.correctAnswer.trim() || undefined, myAnswer: draft.myAnswer.trim() || undefined,
          knowledgePoint: draft.knowledgePoint.trim(), subCategory: draft.subCategory.trim(), starred: row.starred,
        })
        count++
      }
      if (row.drafts.length === keep.length) continue
      if (keep.length) await db.inbox.update(row.id, { drafts: keep, updatedAt: new Date() })
      else {
        await db.inbox.delete(row.id)
        if (row.pdf) await releaseOriginal(row.pdf.id)
      }
      await db.jobs.delete('ocr:' + row.id)
    }
    return { count, duplicates, incomplete }
  })
}
