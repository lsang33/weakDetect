import { db } from '../db/database'
import { formatDate } from '../lib/dateUtils'
import { needsDiagnosis } from './diagnosisCore'
import { getDsModelName } from './deepseekService'
import { itemSignature, planBatches, reportSignature } from './insights'
import { MODULE_LABELS } from '../models/exam'
import type { MistakeRecord } from '../models/mistake'
import type { Job, Capture, WorkSettings } from '../models/work'

export function currentSettings(row?: WorkSettings): WorkSettings {
  const day = formatDate(new Date())
  return { id: 'queue', day, calls: row?.day === day ? row.calls : 0, limit: row?.limit ?? 100, paused: row?.paused ?? false }
}

export async function configure(patch: Partial<Pick<WorkSettings, 'paused' | 'limit'>>) {
  await db.transaction('rw', db.workSettings, async () => {
    await db.workSettings.put({ ...currentSettings(await db.workSettings.get('queue')), ...patch })
  })
}

function base(kind: Job['kind'], target: string, title: string, model: string, group: string): Job {
  return { id: kind + ':' + target, target, group, title, kind, model, createdAt: new Date(),
    status: 'waiting', done: 0, total: 1, attempts: 0 }
}

async function enqueue(tasks: Job[]) {
  return db.transaction('rw', db.jobs, async () => {
    const existing = await db.jobs.bulkGet(tasks.map(t => t.id))
    const next = tasks.filter((_, i) => !existing[i] || ['failed', 'done'].includes(existing[i]!.status))
    if (next.length) await db.jobs.bulkPut(next)
    return next.length
  })
}

export function enqueueImages(rows: Capture[], answerSheet = false, personalSheet = false) {
  const group = crypto.randomUUID()
  return enqueue(rows.filter(row => !row.drafts.length && !row.answerText).map(row => ({
    ...base('ocr', row.id, (personalSheet ? '我的答题卡 · ' : answerSheet ? '答案页 · ' : '') + row.name, 'qwen-vl-max', group), answerSheet, personalSheet,
  })))
}

export async function enqueueReport(rows: MistakeRecord[], range: Job['range'], detailed: boolean) {
  const model = getDsModelName()
  const batches = detailed ? planBatches(rows) : []
  const module = rows[0].module
  const task = base('report', module + ':' + range, MODULE_LABELS[module] + ' · 综合分析', model, crypto.randomUUID())
  return enqueue([{ ...task, ids: rows.map(m => m.id), batches, total: batches.length + 1, range, detailed,
    inputs: detailed ? Object.fromEntries(rows.map(m => [m.id, itemSignature(m)])) : undefined,
    signature: reportSignature(rows, model, detailed) }])
}

export async function retryJobs(ids: string[]) {
  await db.jobs.where('id').anyOf(ids).and(t => t.status === 'failed').modify(t => {
    t.status = 'waiting'
    t.error = undefined
    t.attempts = 0
    t.retryAt = undefined
    t.dismissed = false
  })
}

export const batchDiagnosisQueue = {
  async start(targets: MistakeRecord[]) {
    const model = localStorage.getItem('diag_model') === 'deepseek' ? getDsModelName() : 'qwen-max'
    const style = localStorage.getItem('diag_style') || 'compact'
    const group = crypto.randomUUID()
    return enqueue(targets.filter(m => needsDiagnosis(m) && m.questionStem?.trim() && m.correctAnswer?.trim())
      .map(m => ({ ...base('deep', m.id, m.knowledgePoint || MODULE_LABELS[m.module], model, group),
        style, signature: itemSignature(m) })))
  },
  async stop() {
    await db.jobs.where('kind').equals('deep').and(t => t.status === 'waiting').delete()
  },
  async dismiss() {
    await db.jobs.where('kind').equals('deep').and(t => t.status === 'done' || t.status === 'failed').modify({ dismissed: true })
  },
}

export function diagnosisState(rows: Job[]) {
  const group = rows.at(-1)?.group
  const tasks = rows.filter(t => t.group === group && !t.dismissed)
  const succeeded = tasks.filter(t => t.status === 'done').length
  const failed = tasks.filter(t => t.status === 'failed').length
  const completed = succeeded + failed
  return { succeeded, failed, completed, total: tasks.length, running: tasks.length > completed,
    currentLabel: tasks.find(t => t.status === 'running')?.title }
}
