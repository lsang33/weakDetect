import type { MistakeRecord } from '../models/mistake'
import type { AnalyticsSummary, ModuleStats, WeakPoint, StatsConfig, PracticeRecord } from '../models/analytics'
import { QuestionType, type ExamModule, type ErrorType } from '../models/exam'
import { ALL_MODULES, ALL_ERROR_TYPES } from '../lib/constants'
import { isWithinLastNDays, daysSince } from '../lib/dateUtils'
import { isAligned, practiceStatsById } from './practice'
import { countByErrorType, generateWeeklyTrend } from './statsCalculator'

export function groupWeakPoints(mistakes: MistakeRecord[]) {
  const groups = new Map<string, MistakeRecord[]>()
  let untaggedCount = 0
  for (const m of mistakes) {
    if (m.mastered || m.questionType === QuestionType.DOUBTFUL) continue
    const label = m.knowledgePoint?.normalize('NFKC').trim().replace(/\s+/g, ' ')
    if (!label) { untaggedCount++; continue }
    const key = `${m.module}:${label.toLowerCase()}`
    const group = groups.get(key) ?? []
    group.push(m)
    groups.set(key, group)
  }
  return { groups, untaggedCount }
}

function extractWeakPoints(groups: Map<string, MistakeRecord[]>, history: PracticeRecord[]) {
  const windows = new Map<string, { total: number; wrong: number }[]>()
  for (const record of history) {
    if (!isAligned(record)) continue
    record.results.forEach((r, i) => {
      if (!r.userAnswer) return
      const age = daysSince(new Date(r.answeredAt ?? record.createdAt))
      if (age < 0 || age >= 28) return
      const id = record.questionIds[i]
      const pair = windows.get(id) ?? [{ total: 0, wrong: 0 }, { total: 0, wrong: 0 }]
      const period = pair[age < 14 ? 0 : 1]
      period.total++
      period.wrong += Number(!r.correct)
      windows.set(id, pair)
    })
  }

  const points: WeakPoint[] = []
  for (const items of groups.values()) {
    let attempts = 0, wrong = 0
    const periods = [{ total: 0, wrong: 0 }, { total: 0, wrong: 0 }]
    let latest = items[0].createdAt
    for (const m of items) {
      if (m.createdAt > latest) latest = m.createdAt
      attempts += m.reviewCount ?? 0
      wrong += m.practiceWrongCount ?? 0
      windows.get(m.id)?.forEach((w, i) => {
        periods[i].wrong += w.wrong
        periods[i].total += w.total
      })
    }
    // 平滑复错率，减少小样本波动。正确次数只能降低优先级，连续复错不能降低分数。
    const base = items.length * 2 + (isWithinLastNDays(latest, 7) ? 3 : 0) + (items.length >= 3 ? 5 : 0)
    const score = base * (1 + wrong) / (1 + attempts) + 2 * Math.log2(1 + wrong)
    const [recent, prior] = periods
    let trend: WeakPoint['trend'] = 'unknown'
    if (recent.total >= 3 && prior.total >= 3) {
      const delta = recent.wrong / recent.total - prior.wrong / prior.total
      trend = delta < -0.1 ? 'improving' : delta > 0.1 ? 'worsening' : 'stable'
    }
    points.push({
      module: items[0].module, knowledgePoint: items[0].knowledgePoint.trim(),
      mistakeCount: items.length, errorTypes: [...new Set(items.map(m => m.errorType))],
      lastMistakeDate: latest, attempts, wrong, score: Math.round(score * 10) / 10, trend,
    })
  }
  return points.sort((a, b) => b.score - a.score)
}

/** 构建单个模块的统计数据 */
function buildModuleStats(
  module: ExamModule,
  mistakes: MistakeRecord[],
  allWeakPoints: WeakPoint[],
  stats: ReturnType<typeof practiceStatsById>,
): ModuleStats {
  const moduleMistakes = mistakes.filter(m => m.module === module)

  const errorTypeBreakdown: Record<string, number> = {}
  for (const et of ALL_ERROR_TYPES) {
    errorTypeBreakdown[et] = moduleMistakes.filter(m => m.errorType === et).length
  }

  const masteredCount = moduleMistakes.filter(m => m.mastered).length
  let attempted = 0, correct = 0
  for (const q of moduleMistakes) {
    const record = stats.get(q.id)
    if (record) {
      attempted += record.total
      correct += record.correct
    }
  }

  return {
    module,
    totalMistakes: moduleMistakes.length,
    masteredCount,
    attempted, correct,
    accuracyRate: attempted ? Math.round(correct * 100 / attempted) : null,
    weakPoints: allWeakPoints.filter(wp => wp.module === module),
    errorTypeBreakdown: errorTypeBreakdown as Record<ErrorType, number>,
  }
}

/** 计算完整分析总览 */
export function computeSummary(mistakes: MistakeRecord[], config?: StatsConfig, history: PracticeRecord[] = []): AnalyticsSummary {
  const activeMistakes = mistakes.filter(m => !m.mastered)
  const totalMistakes = mistakes.length
  const masteredMistakes = totalMistakes - activeMistakes.length

  const { groups, untaggedCount } = groupWeakPoints(mistakes)
  const allWeakPoints = extractWeakPoints(groups, history)
  const errorTypeBreakdown = countByErrorType(mistakes.filter(m => m.questionType !== QuestionType.DOUBTFUL))
  const stats = practiceStatsById(history)
  const moduleStats = ALL_MODULES.map(mod => buildModuleStats(mod, mistakes, allWeakPoints, stats))
  const attempted = moduleStats.reduce((sum, m) => sum + m.attempted, 0)
  const correct = moduleStats.reduce((sum, m) => sum + m.correct, 0)

  return {
    totalMistakes,
    masteredMistakes,
    activeMistakes: activeMistakes.length,
    overallAccuracy: config
      ? Math.round(((config.totalQuestionsAnswered - totalMistakes) / Math.max(config.totalQuestionsAnswered, 1)) * 100)
      : attempted ? Math.round(correct * 100 / attempted) : null,
    moduleStats,
    weakPointCount: allWeakPoints.length,
    untaggedCount,
    topWeakPoints: allWeakPoints.slice(0, 10),
    weeklyTrend: generateWeeklyTrend(mistakes, 8, history),
    errorTypeBreakdown,
  }
}

/** 搜索错题 */
export function searchMistakes(
  mistakes: MistakeRecord[],
  query: string
): MistakeRecord[] {
  const q = query.toLowerCase()
  return mistakes.filter(m =>
    m.knowledgePoint?.toLowerCase().includes(q) ||
    m.subCategory?.toLowerCase().includes(q) ||
    m.source?.toLowerCase().includes(q) ||
    (m.questionStem?.toLowerCase().includes(q)) ||
    (m.notes?.toLowerCase().includes(q))
  )
}

/** 筛选错题 */
export function filterMistakes(
  mistakes: MistakeRecord[],
  filters: {
    module?: ExamModule
    errorType?: ErrorType
    mastered?: boolean
    dateFrom?: Date
    dateTo?: Date
  }
): MistakeRecord[] {
  return mistakes.filter(m => {
    if (filters.module && m.module !== filters.module) return false
    if (filters.errorType && m.errorType !== filters.errorType) return false
    if (filters.mastered !== undefined && m.mastered !== filters.mastered) return false
    if (filters.dateFrom && new Date(m.createdAt) < filters.dateFrom) return false
    if (filters.dateTo && new Date(m.createdAt) > filters.dateTo) return false
    return true
  })
}
