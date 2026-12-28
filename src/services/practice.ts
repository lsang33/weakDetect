import type { PracticeRecord, PracticeResult } from '../models/analytics'
import type { MistakeRecord } from '../models/mistake'
import { DEFAULT_SPACED_REPETITION } from '../models/review'
import { differenceInCalendarDays, isSameDay } from 'date-fns'

export function normalizeAnswer(value = '') {
  const answer = value.normalize('NFKC').trim().toUpperCase()
  const option = answer.match(/^([A-E])(?:[.、:)\s].*)?$/s)
  if (option) return option[1]
  if (['对', '正确', '√', '✓'].includes(answer)) return '对'
  if (['错', '错误', '×', '✗'].includes(answer)) return '错'
  return answer
}

export function answerOptions(value?: string): string[] {
  const answer = normalizeAnswer(value)
  if (/^[A-E]$/.test(answer)) return ['A', 'B', 'C', 'D', 'E']
  if (answer === '对' || answer === '错') return ['对', '错']
  return [] // 其他答案直接输入，不把数值等误判为字母单选
}

export function grade(q: MistakeRecord, input: string, timeMs: number): PracticeResult {
  const userAnswer = input.trim()
  return {
    questionId: q.id, correctAnswer: q.correctAnswer, userAnswer,
    correct: Boolean(userAnswer) && normalizeAnswer(userAnswer) === normalizeAnswer(q.correctAnswer),
    timeMs: Math.max(0, timeMs), answeredAt: userAnswer ? new Date() : undefined,
  }
}

export function isAligned(record: PracticeRecord) {
  return record.results.length === record.questionIds.length &&
    record.results.every((r, i) => r && (!r.questionId || r.questionId === record.questionIds[i]))
}

// 不猜测旧错位数组的对应关系。缺失的题目保留原位置。
export function historyQuestions(record: PracticeRecord, byId: Map<string, MistakeRecord>) {
  const aligned = isAligned(record)
  return record.results.map((result, i) => {
    const id = result.questionId ?? (aligned ? record.questionIds[i] : undefined)
    const q = id && byId.get(id)
    return q ? { ...q, correctAnswer: result.correctAnswer ?? q.correctAnswer } : undefined
  })
}

export function practiceStatsById(records: PracticeRecord[]) {
  const stats = new Map<string, { correct: number; total: number; avgMs: number }>()
  for (const record of records) {
    if (!isAligned(record)) continue
    record.results.forEach((r, i) => {
      if (!r.userAnswer) return
      const id = record.questionIds[i]
      const entry = stats.get(id) ?? { correct: 0, total: 0, avgMs: 0 }
      entry.correct += Number(r.correct)
      entry.total++
      entry.avgMs += (r.timeMs - entry.avgMs) / entry.total
      stats.set(id, entry)
    })
  }
  return stats
}

export function practiceUpdate(q: MistakeRecord, result: PracticeResult) {
  return {
    reviewCount: (q.reviewCount ?? 0) + 1,
    practiceWrongCount: (q.practiceWrongCount ?? 0) + Number(!result.correct),
    correctStreak: result.correct ? (q.correctStreak ?? 0) + 1 : 0,
    reviewedAt: result.answeredAt,
    updatedAt: new Date(),
  }
}

/** 按本地自然日排期。旧数据没有连续正确次数时，从最短间隔开始。 */
export function dailyReview(mistakes: MistakeRecord[], now = new Date()) {
  const intervals = DEFAULT_SPACED_REPETITION.intervals
  const seen = new Map<string, number>()
  const due: { q: MistakeRecord; overdue: number }[] = []
  let completed = 0
  for (const q of mistakes) {
    if (!q.questionStem?.trim() || !q.correctAnswer?.trim() || q.questionType === 'doubtful') continue
    if (q.reviewedAt && isSameDay(q.reviewedAt, now)) {
      completed++
      seen.set(q.module, (seen.get(q.module) ?? 0) + 1)
    }
    if (q.mastered) continue
    const gap = intervals[Math.min(q.correctStreak ?? 0, intervals.length - 1)]
    const overdue = differenceInCalendarDays(now, q.reviewedAt ?? q.createdAt) - gap
    if (overdue >= 0) due.push({ q, overdue })
  }
  due.sort((a, b) => (b.q.practiceWrongCount ?? 0) - (a.q.practiceWrongCount ?? 0)
    || b.overdue - a.overdue || a.q.id.localeCompare(b.q.id))
  const questions: MistakeRecord[] = []
  for (const { q } of due) {
    if (completed + questions.length >= 20) break
    const count = seen.get(q.module) ?? 0
    if (count >= 12) continue
    seen.set(q.module, count + 1)
    questions.push(q)
  }
  return { questions, completed, due: due.length }
}
