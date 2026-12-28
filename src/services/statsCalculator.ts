import { differenceInCalendarWeeks } from 'date-fns'
import { isAligned } from './practice'
import type { PracticeRecord } from '../models/analytics'
import type { MistakeRecord } from '../models/mistake'
import type { WeeklyTrendPoint } from '../models/analytics'
import type { ExamModule, ErrorType } from '../models/exam'
import { ALL_MODULES, ALL_ERROR_TYPES } from '../lib/constants'
import { getWeekRange } from '../lib/dateUtils'

/** 统计每个模块的错误数量 */
export function countByModule(mistakes: MistakeRecord[]): Record<ExamModule, number> {
  const counts: Record<string, number> = {}
  for (const m of ALL_MODULES) {
    counts[m] = 0
  }
  for (const m of mistakes) {
    counts[m.module] = (counts[m.module] || 0) + 1
  }
  return counts as Record<ExamModule, number>
}

/** 统计每个错误类型的数量 */
export function countByErrorType(mistakes: MistakeRecord[]): Record<ErrorType, number> {
  const counts: Record<string, number> = {}
  for (const e of ALL_ERROR_TYPES) {
    counts[e] = 0
  }
  for (const m of mistakes) {
    counts[m.errorType] = (counts[m.errorType] || 0) + 1
  }
  return counts as Record<ErrorType, number>
}

/** 计算总体正确率，需要传入总答题数 */
export function calculateAccuracy(mistakes: MistakeRecord[], totalAnswered: number): number {
  if (totalAnswered === 0) return 100
  const errorCount = mistakes.length
  return Math.round(((totalAnswered - errorCount) / totalAnswered) * 100)
}

/** 计算各模块正确率 */
export function moduleAccuracyRates(
  mistakes: MistakeRecord[],
  totalAnsweredPerModule: Partial<Record<ExamModule, number>>
): Record<ExamModule, number> {
  const moduleCounts = countByModule(mistakes)
  const rates: Record<string, number> = {}

  for (const module of ALL_MODULES) {
    const total = totalAnsweredPerModule[module] || 0
    const errors = moduleCounts[module] || 0
    rates[module] = total === 0 ? 100 : Math.round(((total - errors) / total) * 100)
  }
  return rates as Record<ExamModule, number>
}

export function generateWeeklyTrend(mistakes: MistakeRecord[], weeks = 8, records: PracticeRecord[] = []): WeeklyTrendPoint[] {
  const now = new Date()
  const index = (date: Date) => weeks - 1 - differenceInCalendarWeeks(now, date, { weekStartsOn: 1 })
  const buckets = Array.from({ length: weeks }, (_, i) => ({
    weekStart: getWeekRange(weeks - i - 1).start, logged: 0,
    reviewed: new Set<string>(), correct: 0, answered: 0,
  }))
  for (const m of mistakes) {
    const created = buckets[index(m.createdAt)]
    if (created) created.logged++
    // 老数据可能只有末次复习时间。同题在同一周只计一次。
    if (m.reviewedAt) buckets[index(m.reviewedAt)]?.reviewed.add(m.id)
  }
  for (const record of records) {
    if (!isAligned(record)) continue
    record.results.forEach((r, i) => {
      if (!r.userAnswer) return
      const week = buckets[index(r.answeredAt ?? record.createdAt)]
      if (!week) return
      week.reviewed.add(record.questionIds[i])
      week.answered++
      if (r.correct) week.correct++
    })
  }
  return buckets.map(b => ({
    weekStart: b.weekStart,
    mistakesLogged: b.logged,
    mistakesReviewed: b.reviewed.size,
    accuracyRate: b.answered ? Math.round(b.correct * 100 / b.answered) : 0,
  }))
}

/** 趋势判断：比较最近两周的变化 */
export function calculateTrend(currentCount: number, previousCount: number): 'improving' | 'stable' | 'worsening' {
  if (previousCount === 0) return 'stable'
  const change = ((currentCount - previousCount) / previousCount) * 100
  if (change < -20) return 'improving'
  if (change > 20) return 'worsening'
  return 'stable'
}
