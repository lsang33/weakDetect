import { imageBlob } from '../db/originals'
import { formatDate } from '../lib/dateUtils'
import { db } from '../db/database'

export interface BackupPayload {
  blob: Blob
  fileName: string
  summary: string
  mistakeCount: number
}

function encode(image: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(image)
  })
}

/** 逐图编码，避免一次拼接全部原图字符串。恢复时不带入任务授权。 */
export async function buildFullBackup(filePrefix = '错题分析备份'): Promise<BackupPayload> {
  const [mistakesData, plansData, reportsData, moduleAnalysesData, sessionsData, recordsData, inbox, originals, papers] =
    await db.transaction('r', db.tables, () => Promise.all([
      db.mistakes.toArray(),
      db.reviewPlans.toArray(),
      db.analysisReports.toArray(),
      db.moduleAnalyses.toArray(),
      db.practiceSessions.toArray(),
      db.practiceRecords.toArray(),
      db.inbox.toArray(),
      // Convert each cursor value before reading the next to avoid retaining
      // an entire archive of ArrayBuffers in the JS heap on mobile devices.
      (async () => {
        const items: { id:string; image:Blob }[] = []
        await db.originals.each(row => { items.push({ id:row.id, image:imageBlob(row) }) })
        return items
      })(),
      db.papers.toArray(),
    ]))

  const json = JSON.stringify({
    version: 4,
    papers,
    inbox,
    exportedAt: new Date().toISOString(),
    mistakes: mistakesData,
    reviewPlans: plansData,
    analysisReports: reportsData,
    moduleAnalyses: moduleAnalysesData,
    practiceSessions: sessionsData,
    practiceRecords: recordsData,
  }, null, 2)

  const chunks: BlobPart[] = [json.slice(0, -1), ',"originals":[']
  for (const [i, original] of originals.entries()) {
    if (i) chunks.push(',')
    chunks.push(new Blob([JSON.stringify({ id: original.id, image: await encode(original.image) })]))
  }
  chunks.push(']}')
  const blob = new Blob(chunks, { type: 'application/json' })
  const today = formatDate(new Date())
  const fileName = `${filePrefix}_${today}.json`
  const parts = [`${mistakesData.length} 条错题`]
  if (papers.length) parts.push(`${papers.length} 套试卷`)
  if (originals.length) parts.push(`${originals.length} 份原件`)
  if (recordsData.length) parts.push(`${recordsData.length} 条练习记录`)
  if (moduleAnalysesData.length) parts.push(`${moduleAnalysesData.length} 条分析`)

  return {
    blob,
    fileName,
    summary: parts.join('，'),
    mistakeCount: mistakesData.length,
  }
}

/** 清空本地业务数据、任务和调用计数 */
export async function clearAllDatabaseData(): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear()
  })
}
