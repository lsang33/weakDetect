import { db } from '../database'
import { releaseOriginal } from '../originals'
import type { MistakeRecord, CreateMistakeInput, UpdateMistakeInput, QuickDiagnosis, BatchAnalysis, ImprovementAttempt } from '../../models/mistake'
import type { ExamModule, ErrorType } from '../../models/exam'
import type { AnalysisCoverage } from '../../models/analytics'
import { generateId } from '../../lib/idGenerator'

export const mistakeRepository = {
  async create(input: CreateMistakeInput): Promise<MistakeRecord> {
    const now = new Date()
    const record: MistakeRecord = {
      ...input,
      id: generateId(),
      reviewCount: 0,
      mastered: false,
      createdAt: now,
      updatedAt: now,
    }
    await db.mistakes.add(record)
    return record
  },

  async getById(id: string): Promise<MistakeRecord | undefined> {
    return db.mistakes.get(id)
  },

  async update(id: string, input: UpdateMistakeInput): Promise<void> {
    await db.mistakes.update(id, { ...input, updatedAt: new Date() })
  },

  async delete(id: string): Promise<void> {
    await db.transaction('rw', db.mistakes, db.jobs, db.inbox, db.originals, db.papers, async () => {
      const current = await db.mistakes.get(id)
      const originalId = current?.originalId
      await db.mistakes.delete(id)
      await db.jobs.delete('deep:' + id)
      if (originalId) await releaseOriginal(originalId)
      for (const extra of current?.extraOriginalIds ?? []) await releaseOriginal(extra)
    })
  },

  async getAll(): Promise<MistakeRecord[]> {
    return db.mistakes.orderBy('createdAt').reverse().toArray()
  },

  async getByModule(module: ExamModule): Promise<MistakeRecord[]> {
    return db.mistakes.where('module').equals(module).toArray()
  },

  async getByErrorType(errorType: ErrorType): Promise<MistakeRecord[]> {
    return db.mistakes.where('errorType').equals(errorType).toArray()
  },

  async getByKnowledgePoint(knowledgePoint: string): Promise<MistakeRecord[]> {
    return db.mistakes.where('knowledgePoint').equals(knowledgePoint).toArray()
  },

  async getActive(): Promise<MistakeRecord[]> {
    return db.mistakes.filter(m => !m.mastered).toArray()
  },

  async getMastered(): Promise<MistakeRecord[]> {
    return db.mistakes.filter(m => Boolean(m.mastered)).toArray()
  },

  // === 新增：AI 分析相关 ===

  /** 获取有题目原文的错题（可用于 AI 分析） */
  async getWithStems(): Promise<MistakeRecord[]> {
    const all = await db.mistakes.toArray()
    return all.filter(m => m.questionStem && m.questionStem.trim().length > 0)
  },

  /** 分析覆盖率统计 */
  async getCoverage(): Promise<AnalysisCoverage> {
    const all = await db.mistakes.toArray()
    const covered = all.filter(m => m.questionStem && m.questionStem.trim().length > 0)
    return {
      covered: covered.length,
      total: all.length,
      uncoveredIds: all.filter(m => !m.questionStem).map(m => m.id),
    }
  },

  /** 添加实时诊断 */
  async saveDiagnosis(original: MistakeRecord, diagnosis: QuickDiagnosis): Promise<void> {
    await db.transaction('rw', db.mistakes, async () => {
      const current = await db.mistakes.get(original.id)
      if (!current || current.module !== original.module || current.myAnswer !== original.myAnswer ||
          current.correctAnswer !== original.correctAnswer || current.questionStem !== original.questionStem) {
        throw new Error('原题已修改或删除，本次诊断没有保存')
      }
      await db.mistakes.update(current.id, { quickDiagnosis: diagnosis, updatedAt: new Date() })
    })
  },

  /** 添加批量分析结果 */
  async setBatchAnalysis(id: string, analysis: BatchAnalysis): Promise<void> {
    await db.mistakes.update(id, { batchAnalysis: analysis, updatedAt: new Date() })
  },

  /** 添加改进尝试记录 */
  async addImprovementAttempt(id: string, attempt: ImprovementAttempt): Promise<void> {
    await db.mistakes.where('id').equals(id).modify(record => {
      record.improvementAttempts = [...(record.improvementAttempts ?? []), attempt]
      record.updatedAt = new Date()
    })
  },

  async markReviewed(id: string): Promise<void> {
    const record = await db.mistakes.get(id)
    if (record) {
      await db.mistakes.update(id, {
        reviewedAt: new Date(),
        reviewCount: record.reviewCount + 1,
        updatedAt: new Date(),
      })
    }
  },

  async markManyMastered(ids: string[]) {
    await db.mistakes.where('id').anyOf(ids).modify({ mastered: true, updatedAt: new Date() })
  },

  async markMastered(id: string): Promise<void> {
    await db.mistakes.update(id, { mastered: true, updatedAt: new Date() })
  },

  async unmarkMastered(id: string): Promise<void> {
    await db.mistakes.update(id, { mastered: false, updatedAt: new Date() })
  },

  async getCount(): Promise<number> {
    return db.mistakes.count()
  },

  async getActiveGroupedByKnowledgePoint(): Promise<Map<string, MistakeRecord[]>> {
    const all = await db.mistakes.filter(m => !m.mastered).toArray()
    const map = new Map<string, MistakeRecord[]>()
    for (const m of all) {
      const existing = map.get(m.knowledgePoint) ?? []
      existing.push(m)
      map.set(m.knowledgePoint, existing)
    }
    return map
  },

  async getAllKnowledgePoints(): Promise<string[]> {
    const all = await db.mistakes.toArray()
    const kps = new Set(all.map(m => m.knowledgePoint).filter(Boolean))
    return Array.from(kps).sort()
  },

  async getAllSubCategories(): Promise<string[]> {
    const all = await db.mistakes.toArray()
    const subs = new Set(all.map(m => m.subCategory).filter(Boolean))
    return Array.from(subs).sort()
  },

  async getAllSources(): Promise<string[]> {
    const all = await db.mistakes.toArray()
    const sources = new Set(all.map(m => m.source).filter(Boolean) as string[])
    return Array.from(sources).sort()
  },

  /** 切换收藏标记 */
  async toggleStar(id: string): Promise<void> {
    await db.mistakes.where('id').equals(id).modify(record => {
      record.starred = !record.starred
      record.updatedAt = new Date()
    })
  },
}
