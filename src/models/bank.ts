import type { ExamModule } from './exam'

export interface BankContent {
  stem: string
  material: string
  options: string[]
  answer: string
  analysis: string
  topic: string
  module?: ExamModule
  kind: '选择' | '判断' | '其他'
}
export type BankQuestion = BankContent & { id: string; createdAt: Date; terms: string[] }
export type BookSection = '判断' | '单选' | '多选'
export interface HandMarks {
  original?: string
  correction?: string
  unsure?: boolean
}
export interface BankRef {
  section?: BookSection
  // Supplementary answer belongs only to this paper, not the shared question.
  key?: string
  marks?: HandMarks
  qid: string
  number: string
  printed: string
  page: number
}
export interface TextBook {
  id: string
  title: string
  createdAt: Date
  refs: BankRef[]
}
export interface BankRow extends Omit<BankRef,'qid'> {
  register?: {wrong:boolean; unsure:boolean}
  raw: string
  kind: BankContent['kind']
  module?: ExamModule
  answer: string
  analysis: string
  topic: string
  warnings: string[]
  reviewed: boolean
  skip: boolean
}
export interface TextDraft {
  id: string
  title: string
  createdAt: Date
  updatedAt: Date
  viaQwen?: boolean
  omitted?: number[]
  rows: BankRow[]
  subject?: ExamModule
}

export interface BankAttempt {
  id: string
  batch: string
  bookId: string
  qid: string
  number: string
  createdAt: Date
  mine: string
  answer: string
  outcome: 'wrong' | 'correct' | 'unknown'
  doubtful: boolean
  note: string
  updatedAt?: Date
}
