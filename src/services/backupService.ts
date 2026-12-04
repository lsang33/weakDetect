import { db } from '../db/database'

export interface BackupPayload {
  blob: Blob
  fileName: string
  summary: string
  mistakeCount: number
}

/** 构造全量备份 JSON（包含全部 6 张表） */
export async function buildFullBackup(filePrefix = '错题分析备份'): Promise<BackupPayload> {
  const [mistakesData, plansData, reportsData, moduleAnalysesData, sessionsData, recordsData] =
    await Promise.all([
      db.mistakes.toArray(),
      db.reviewPlans.toArray(),
      db.analysisReports.toArray(),
      db.moduleAnalyses.toArray(),
      db.practiceSessions.toArray(),
      db.practiceRecords.toArray(),
    ])

  const json = JSON.stringify({
    version: 2,
    exportedAt: new Date().toISOString(),
    mistakes: mistakesData,
    reviewPlans: plansData,
    analysisReports: reportsData,
    moduleAnalyses: moduleAnalysesData,
    practiceSessions: sessionsData,
    practiceRecords: recordsData,
  }, null, 2)

  const blob = new Blob([json], { type: 'application/json' })
  const today = new Date().toISOString().slice(0, 10)
  const fileName = `${filePrefix}_${today}.json`
  const parts = [`${mistakesData.length} 条错题`]
  if (recordsData.length) parts.push(`${recordsData.length} 条练习记录`)
  if (moduleAnalysesData.length) parts.push(`${moduleAnalysesData.length} 条分析`)

  return {
    blob,
    fileName,
    summary: parts.join('，'),
    mistakeCount: mistakesData.length,
  }
}

/** 清空本地全部 6 张 IndexedDB 数据表 */
export async function clearAllDatabaseData(): Promise<void> {
  await Promise.all([
    db.mistakes.clear(),
    db.reviewPlans.clear(),
    db.analysisReports.clear(),
    db.moduleAnalyses.clear(),
    db.practiceSessions.clear(),
    db.practiceRecords.clear(),
  ])
}
