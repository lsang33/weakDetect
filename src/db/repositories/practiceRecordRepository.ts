import { isAligned, practiceUpdate } from '../../services/practice'
import { db } from '../database'
import type { PracticeRecord } from '../../models/analytics'

export const practiceRecordRepository = {
  /** 同一事务提交本轮新增答案与题目计数。翻页和历史回顾不调用这里。 */
  async save(record: PracticeRecord): Promise<void> {
    if (!isAligned(record) || !record.results.length) throw new Error('练习题目和答案不对应')
    await db.transaction('rw', db.practiceRecords, db.mistakes, async () => {
      const previous = await db.practiceRecords.get(record.id)
      const offset = previous?.results.length ?? 0
      if (offset >= record.results.length) return
      if (previous && previous.questionIds.some((id, i) => id !== record.questionIds[i])) {
        throw new Error('练习记录已改变')
      }
      for (let i = offset; i < record.results.length; i++) {
        const result = record.results[i]
        if (!result.userAnswer) continue
        const q = await db.mistakes.get(record.questionIds[i])
        if (q) await db.mistakes.update(q.id, practiceUpdate(q, result))
      }
      await db.practiceRecords.put(record)
    })
  },

  async getAll(): Promise<PracticeRecord[]> {
    return db.practiceRecords.orderBy('createdAt').reverse().toArray()
  },

  async getById(id: string): Promise<PracticeRecord | undefined> {
    return db.practiceRecords.get(id)
  },

  async delete(id: string): Promise<void> {
    await db.practiceRecords.delete(id)
  },

  async getCount(): Promise<number> {
    return db.practiceRecords.count()
  },
}
