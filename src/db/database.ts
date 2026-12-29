import type { BankAttempt, BankQuestion, TextBook, TextDraft } from '../models/bank'
import type { Paper, Capture, Original, Job, WorkSettings } from '../models/work'
import Dexie, { type EntityTable } from 'dexie'
import type { MistakeRecord } from '../models/mistake'
import type { ReviewPlan } from '../models/review'
import type { AnalysisReport, ModuleAnalysis, PracticeSession, PracticeRecord } from '../models/analytics'

export class ExamMistakeDB extends Dexie {
  mistakes!: EntityTable<MistakeRecord, 'id'>
  reviewPlans!: EntityTable<ReviewPlan, 'id'>
  analysisReports!: EntityTable<AnalysisReport, 'id'>
  moduleAnalyses!: EntityTable<ModuleAnalysis, 'id'>
  practiceSessions!: EntityTable<PracticeSession, 'id'>
  practiceRecords!: EntityTable<PracticeRecord, 'id'>

  bankQuestions!: EntityTable<BankQuestion, 'id'>
  bankAttempts!: EntityTable<BankAttempt, 'id'>
  bankBooks!: EntityTable<TextBook, 'id'>
  bankDrafts!: EntityTable<TextDraft, 'id'>
  papers!: EntityTable<Paper, 'id'>
  inbox!: EntityTable<Capture, 'id'>
  originals!: EntityTable<Original, 'id'>
  jobs!: EntityTable<Job, 'id'>
  workSettings!: EntityTable<WorkSettings, 'id'>

  constructor() {
    super('ExamMistakeDB')

    this.version(1).stores({
      mistakes: 'id, module, errorType, knowledgePoint, createdAt, mastered',
      reviewPlans: 'id, date, completed',
      analysisReports: 'id, createdAt',
    })

    this.version(2).stores({
      mistakes: 'id, module, errorType, knowledgePoint, createdAt, mastered, entryType, questionType',
      reviewPlans: 'id, date, completed',
      analysisReports: 'id, createdAt',
    })

    this.version(3).stores({
      mistakes: 'id, module, errorType, knowledgePoint, createdAt, mastered, entryType, questionType',
      reviewPlans: 'id, date, completed',
      analysisReports: 'id, createdAt',
      moduleAnalyses: 'id, module, createdAt',
    })

    this.version(4).stores({
      mistakes: 'id, module, errorType, knowledgePoint, createdAt, mastered, entryType, questionType',
      reviewPlans: 'id, date, completed',
      analysisReports: 'id, createdAt',
      moduleAnalyses: 'id, module, createdAt',
      practiceSessions: 'id, module, createdAt',
    })

    this.version(5).stores({
      mistakes: 'id, module, errorType, knowledgePoint, createdAt, mastered, entryType, questionType',
      reviewPlans: 'id, date, completed',
      analysisReports: 'id, createdAt',
      moduleAnalyses: 'id, module, createdAt',
      practiceSessions: 'id, module, createdAt',
      practiceRecords: 'id, createdAt',
    })

    this.version(6).stores({
      mistakes: 'id, module, errorType, knowledgePoint, createdAt, updatedAt, mastered, entryType, questionType',
      reviewPlans: 'id, date, completed',
      analysisReports: 'id, createdAt',
      moduleAnalyses: 'id, module, createdAt',
      practiceSessions: 'id, module, createdAt',
      practiceRecords: 'id, createdAt',
    })

    this.version(7).stores({
      inbox: 'id, createdAt, batch',
      originals: 'id',
      jobs: 'id, status, kind, createdAt, group, [status+createdAt]',
      workSettings: 'id',
    })

    this.version(8).stores({
      papers: 'id, createdAt, updatedAt, *originalIds',
      inbox: 'id, createdAt, batch, pdf.id',
    })
    this.version(9).stores({
      bankQuestions: 'id, createdAt, module, *terms',
      bankBooks: 'id, createdAt',
      bankDrafts: 'id, createdAt',
      mistakes: 'id, module, errorType, knowledgePoint, createdAt, updatedAt, mastered, entryType, questionType, bankId',
    })
    this.version(10).stores({ bankAttempts: 'id, bookId, qid, createdAt' })
  }
}

export const db = new ExamMistakeDB()
