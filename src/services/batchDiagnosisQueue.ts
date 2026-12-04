import { mistakeRepository } from '../db/repositories/mistakeRepository'
import { diagnoseMistake as qwenDiagnose } from './diagnoseService'
import { deepseekDiagnose, getDsModelName } from './deepseekService'
import { MODULE_LABELS } from '../lib/constants'
import type { MistakeRecord, QuickDiagnosis, UpdateMistakeInput } from '../models/mistake'

export interface BatchDiagnosisState {
  running: boolean
  total: number
  completed: number
  succeeded: number
  failed: number
  currentLabel: string
  error: string
}

const INITIAL_STATE: BatchDiagnosisState = {
  running: false,
  total: 0,
  completed: 0,
  succeeded: 0,
  failed: 0,
  currentLabel: '',
  error: '',
}

let state: BatchDiagnosisState = { ...INITIAL_STATE }
let stopRequested = false
const listeners = new Set<() => void>()

function emit(patch: Partial<BatchDiagnosisState>) {
  state = { ...state, ...patch }
  for (const fn of listeners) fn()
}

export const batchDiagnosisQueue = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },

  getSnapshot(): BatchDiagnosisState {
    return state
  },

  stop(): void {
    stopRequested = true
  },

  dismiss(): void {
    if (state.running) return
    state = { ...INITIAL_STATE }
    for (const fn of listeners) fn()
  },

  start(targets: MistakeRecord[]): void {
    if (state.running) return
    const queue = targets.filter(m => !m.quickDiagnosis && m.questionStem?.trim() && m.correctAnswer?.trim())
    if (queue.length === 0) return

    const diagModel = localStorage.getItem('diag_model') || 'qwen'
    const apiKey = localStorage.getItem(diagModel === 'deepseek' ? 'deepseek_key' : 'dashscope_key')
    if (!apiKey) {
      emit({
        running: false,
        error: `请先在设置页填写${diagModel === 'deepseek' ? ' DeepSeek ' : '通义千问 '}API Key`,
      })
      return
    }

    const diagStyle = localStorage.getItem('diag_style') || 'compact'
    const dsModelName = getDsModelName()
    stopRequested = false

    emit({
      running: true,
      total: queue.length,
      completed: 0,
      succeeded: 0,
      failed: 0,
      currentLabel: queue[0].knowledgePoint || MODULE_LABELS[queue[0].module],
      error: '',
    })

    ;(async () => {
      let completed = 0
      let succeeded = 0
      let failed = 0

      for (const m of queue) {
        if (stopRequested) break
        emit({ currentLabel: m.knowledgePoint || m.subCategory || MODULE_LABELS[m.module] })
        try {
          const modName = MODULE_LABELS[m.module]
          const res = diagModel === 'deepseek'
            ? await deepseekDiagnose(m.questionStem!, m.correctAnswer!, m.myAnswer, modName, apiKey, diagStyle, dsModelName)
            : await qwenDiagnose(m.questionStem!, m.correctAnswer!, m.myAnswer, modName, apiKey, diagStyle)

          const diag: QuickDiagnosis = {
            aiAnswer: res.aiAnswer,
            aiCorrect: res.aiCorrect,
            difficulty: res.difficulty,
            examPoint: res.examPoint,
            keyDifferentiator: res.keyDifferentiator,
            solution: res.solution,
            traps: res.traps,
            userErrorStep: res.userErrorStep,
            rootCause: res.rootCause,
            fix: res.fix,
            analyzedAt: new Date(),
            step1Solution: res.step1Solution,
            step1RootCause: res.step1RootCause,
            step1AiAnswer: res.step1AiAnswer,
          }

          const patch: UpdateMistakeInput = { quickDiagnosis: diag }
          if (!m.knowledgePoint.trim() && res.knowledgePoint) patch.knowledgePoint = res.knowledgePoint
          if (!m.subCategory.trim() && res.subCategory) patch.subCategory = res.subCategory

          await mistakeRepository.update(m.id, patch)
          succeeded++
        } catch {
          failed++
        }
        completed++
        emit({ completed, succeeded, failed })
      }

      emit({ running: false, currentLabel: '' })
    })()
  },
}
