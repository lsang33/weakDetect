import type { ExamModule, QuestionType } from './exam'

export interface Draft {
  analysis?: string
  local?: { kind: 'pdf' | 'image'; printed: string; section: string; note: string; related: string[] }
  number: string
  questionStem: string
  module?: ExamModule
  knowledgePoint: string
  subCategory: string
  correctAnswer: string
  myAnswer: string
  selected: boolean
}

export interface ScanInfo {
  kind: 'paper' | 'recording'
  title: string
  order: number
  expected?: number
  seconds?: number
  numbered?: boolean
  number?: number
  weak?: boolean
}

export interface PdfSource {
  id: string
  name: string
  page: number
  total: number
}

export interface Capture {
  pdf?: PdfSource
  suggestedNumbers?: string
  textLayer?: string
  renumbered?: boolean
  archiveTargets?: number[]
  scan?: ScanInfo
  id: string
  name: string
  createdAt: Date
  updatedAt: Date
  thumb: string
  type: QuestionType
  starred: boolean
  drafts: Draft[]
  answerText?: string
  personalSheet?: boolean
  batch: string
}

export type PaperPage = Pick<Capture, 'id' | 'name' | 'thumb' | 'starred' | 'type' | 'pdf' | 'textLayer' | 'renumbered'> & {
  numbers: string
  role: 'exam' | 'report' | 'answers' | 'personal' | 'other'
}

export interface PaperStats {
  total?: number
  wrong?: number
  blank?: number
  wrongNumbers: number[]
  blankNumbers: number[]
}

export interface Paper {
  id: string
  title: string
  createdAt: Date
  updatedAt: Date
  stats: PaperStats
  pages: PaperPage[]
  originalIds: string[]
}

export interface Original {
  id: string
  image: ArrayBuffer | Blob
  mime?: string
}

export interface Job {
  id: string
  createdAt: Date
  title: string
  kind: 'ocr' | 'deep' | 'report'
  status: 'waiting' | 'running' | 'failed' | 'done'
  group: string
  target: string
  done: number
  total: number
  attempts: number
  retryAt?: number
  claimedAt?: number
  owner?: string
  error?: string
  model: string
  style?: string
  answerSheet?: boolean
  personalSheet?: boolean
  range?: 'all' | '7' | '30'
  ids?: string[]
  inputs?: Record<string, string>
  batches?: string[][]
  detailed?: boolean
  signature?: string
  dismissed?: boolean
}

export interface WorkSettings {
  id: 'queue'
  day: string
  calls: number
  limit: number
  paused: boolean
}
