import { practiceRecordRepository } from '../db'
import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import { mistakeRepository } from '../db/repositories/mistakeRepository'
import { computeSummary } from '../services/analyticsService'
import type { AnalyticsSummary } from '../models/analytics'

export function useAnalytics(): AnalyticsSummary | undefined {
  const history = useLiveQuery(() => practiceRecordRepository.getAll(), [])
  const rawMistakes = useLiveQuery(() => mistakeRepository.getAll(), [])

  return useMemo(() => {
    const mistakes = rawMistakes ?? []
    if (mistakes.length === 0) return undefined
    return computeSummary(mistakes, undefined, history)
  }, [rawMistakes, history])
}
