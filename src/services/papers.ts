import { db } from '../db/database'
import { releaseOriginal } from '../db/originals'
import type { Capture, Paper } from '../models/work'
import { parseResults, resultFields, sourceIds } from './paperCore'
import { enqueueImages } from './batchDiagnosisQueue'

// Saving a paper never schedules OCR. Only untouched pages leave the inbox.
export async function savePaper(paper: Paper, create = false) {
  if (!paper.title.trim() || !paper.pages.length) throw new Error('请填写卷名并至少保留一页')
  const stats = parseResults(resultFields(paper.stats))
  const originalIds = sourceIds(paper.pages)
  const now = new Date()
  return db.transaction('rw', db.papers, db.inbox, db.originals, db.jobs, async () => {
    const previous = await db.papers.get(paper.id)
    if (create ? !!previous : !previous || previous.updatedAt.getTime() !== paper.updatedAt.getTime()) {
      throw new Error('这套试卷已在其他页面更新，请重新打开')
    }
    if (previous?.originalIds.some(id => !originalIds.includes(id))) throw new Error('原件已变动，请重新打开试卷')
    const existing = new Set(previous?.originalIds)
    const newPages = paper.pages.filter(p => !existing.has(p.id))
    if (new Set(paper.pages.map(p => p.id)).size !== paper.pages.length) throw new Error('存在重复页面，请重新打开试卷')
    const refs = await db.originals.where('id').anyOf(originalIds).primaryKeys()
    if (refs.length !== originalIds.length) throw new Error('部分原件缺失，请核对后再保存')
    for (const p of newPages) {
      const row = await db.inbox.get(p.id)
      if (!row || (create && row.batch !== paper.id)) throw new Error('收件箱页面已变动，请重新选择')
      if (!row.drafts.length && !row.answerText && !await db.jobs.get('ocr:' + p.id)) {
        await db.inbox.delete(row.id)
      } else if (row.batch !== paper.id) {
        await db.inbox.update(row.id, { batch: paper.id, updatedAt: now })
      }
    }
    const saved = { ...paper, originalIds, title: paper.title.trim(), stats, updatedAt: now }
    await db.papers.put(saved)
    return saved
  })
}

export async function deletePaper(paper: Paper) {
  await db.transaction('rw', db.papers, db.inbox, db.originals, db.mistakes, async () => {
    const fresh = await db.papers.get(paper.id)
    if (!fresh || fresh.updatedAt.getTime() !== paper.updatedAt.getTime()) throw new Error('试卷已更新，请重新打开')
    await db.papers.delete(paper.id)
    for (const id of fresh.originalIds) await releaseOriginal(id)
  })
}

// Pages are restored only on request. Never overwrite edits, an answer card or a task in progress.
export async function openPages(paper: Paper, ids: string[], send: boolean, targets: number[] = []) {
  if (send && !localStorage.getItem('dashscope_key')) throw new Error('请先在设置填写通义千问 Key，或选择手动整理')
  const pages = paper.pages.filter(p => ids.includes(p.id) && p.role === 'exam')
  if (!ids.length || pages.length !== ids.length) throw new Error('请选择需要整理的试题页')
  return db.transaction('rw', db.papers, db.inbox, db.originals, db.jobs, async () => {
    const fresh = await db.papers.get(paper.id)
    if (!fresh || fresh.updatedAt.getTime() !== paper.updatedAt.getTime()) throw new Error('试卷已变动，请重新选择页面')
    const chosen: Capture[] = []
    for (const page of pages) {
      if (!await db.originals.where('id').equals(page.id).count()) throw new Error('原图缺失，请从备份恢复')
      const existing = await db.inbox.get(page.id)
      if (existing && existing.batch !== paper.id) throw new Error('该页仍在原收件批次中，请先处理已有草稿')
      if (existing?.answerText || existing?.drafts.length || await db.jobs.get('ocr:' + page.id)) continue
      const now = new Date()
      const position = paper.pages.indexOf(page) + 1
      const row: Capture = {
        ...existing, id: page.id, name: `${paper.title} · 第 ${position} 页`, type: page.type, starred: page.starred,
        thumb: page.thumb, pdf: page.pdf, textLayer: page.textLayer, renumbered: page.renumbered, suggestedNumbers: page.numbers, batch: paper.id, drafts: [],
        createdAt: existing?.createdAt ?? now, updatedAt: now, archiveTargets: targets,
      }
      await db.inbox.put(row)
      chosen.push(row)
    }
    return send && chosen.length ? await enqueueImages(chosen) : chosen.length
  })
}
