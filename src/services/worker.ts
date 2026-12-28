import { imageBlob } from '../db/originals'
import { liveQuery } from 'dexie'
import { db } from '../db/database'
import type { Job } from '../models/work'
import type { MistakeRecord } from '../models/mistake'
import { MODULE_LABELS } from '../models/exam'
import { currentSettings } from './batchDiagnosisQueue'
import { analyzeExamImageBatch, readAnswerSheet } from './ocrService'
import { compareChoices, draftFrom } from './intake'
import { deepseekDiagnose } from './deepseekService'
import { diagnoseMistake } from './diagnoseService'
import { needsDiagnosis, toQuickDiag } from './diagnosisCore'
import { analyzeModule } from './moduleAnalysisService'
import { classifyBatch, itemSignature, reportSignature, summarizeLocally } from './insights'

const lease = 150_000
const tab = crypto.randomUUID()
const lockName = 'weakDetect-queue-v1'

async function claim(exclusive: boolean): Promise<Job | undefined> {
  return db.transaction('rw', db.jobs, db.workSettings, async () => {
    const settings = currentSettings(await db.workSettings.get('queue'))
    if (settings.paused || settings.calls >= settings.limit) return
    const active = await db.jobs.where('status').equals('running').first()
    if (!exclusive && active && (active.claimedAt ?? 0) + lease > Date.now()) return
    // 持有跨标签页锁后仍存在的 running 来自已关闭或刷新的页面。
    const job = active ?? await db.jobs.where('[status+createdAt]')
      .between(['waiting', new Date(0)], ['waiting', new Date(8640000000000000)])
      .filter(t => (t.retryAt ?? 0) <= Date.now()).first()
    if (!job) return
    job.status = 'running'
    job.owner = tab
    job.claimedAt = Date.now()
    await db.jobs.put(job)
    return job
  })
}

async function owns(job: Job) {
  const current = await db.jobs.get(job.id)
  return current?.owner === tab && current.group === job.group && current.status === 'running'
}

// 每个步骤最多发起一次外部请求，调用额度在发送之前记账。
async function reserve(job: Job) {
  const isQwen = job.kind === 'ocr' || (job.kind === 'deep' && job.model === 'qwen-max')
  const key = localStorage.getItem(isQwen ? 'dashscope_key' : 'deepseek_key')
  if (!key) throw new Error(`请在设置中填写 ${isQwen ? '通义千问' : 'DeepSeek'} Key`)
  await db.transaction('rw', db.jobs, db.workSettings, async () => {
    const settings = currentSettings(await db.workSettings.get('queue'))
    if (!await owns(job) || settings.paused || settings.calls >= settings.limit) throw new Error('队列已暂停')
    await db.workSettings.put({ ...settings, calls: settings.calls + 1 })
  })
  return key
}

async function commit(job: Job, write: () => Promise<void>) {
  await db.transaction('rw', [db.jobs, db.inbox, db.mistakes, db.moduleAnalyses], async () => {
    if (!await owns(job)) return
    await write()
    const done = job.done + 1
    await db.jobs.update(job.id, { done, status: done === job.total ? 'done' : 'waiting',
      ...(done === job.total ? { ids: undefined, batches: undefined, inputs: undefined } : {}),
      owner: undefined, retryAt: undefined, error: undefined, attempts: 0 })
  })
}

async function handleOcr(job: Job) {
  const original = await db.originals.get(job.target)
  const capture = await db.inbox.get(job.target)
  if (!original || !capture || capture.drafts.length) throw new Error('原图缺失或已有草稿')
  const key = await reserve(job)
  const patch = job.answerSheet
    ? { answerText: await readAnswerSheet(imageBlob(original), key, job.personalSheet), personalSheet: !!job.personalSheet }
    : { drafts: (await analyzeExamImageBatch(imageBlob(original), key)).map((result, _, all) => {
        const draft = draftFrom(result)
        if (capture.archiveTargets) {
          // A page can contain several questions. Unknown numbers always need a human check.
          draft.selected = capture.archiveTargets.length
            ? capture.archiveTargets.includes(Number(draft.number))
            : compareChoices(draft.correctAnswer, draft.myAnswer) === false
        } else if (capture.scan) {
          if (!draft.number && all.length === 1 && capture.scan.number) draft.number = String(capture.scan.number)
          draft.selected = compareChoices(draft.correctAnswer, draft.myAnswer) === false
        }
        return draft
      }) }
  await commit(job, async () => {
    const row = await db.inbox.get(job.target)
    if (!row || row.drafts.length) throw new Error('已手动整理，保留现有草稿')
    await db.inbox.update(job.target, { ...patch, updatedAt: new Date() })
  })
}

async function handleDeep(job: Job) {
  const m = await db.mistakes.get(job.target)
  if (!m || !m.questionStem || !m.correctAnswer || !needsDiagnosis(m) || itemSignature(m) !== job.signature) {
    throw new Error('原题已变化或有诊断，请从错题本重新选择')
  }
  const key = await reserve(job)
  const label = MODULE_LABELS[m.module]
  const result = job.model === 'qwen-max'
    ? await diagnoseMistake(m.questionStem, m.correctAnswer, m.myAnswer, label, key, job.style)
    : await deepseekDiagnose(m.questionStem, m.correctAnswer, m.myAnswer, label, key, job.style, job.model)
  await commit(job, async () => {
    const current = await db.mistakes.get(m.id)
    if (!current || !needsDiagnosis(current) || itemSignature(current) !== job.signature) throw new Error('题目已变化')
    await db.mistakes.update(m.id, { quickDiagnosis: toQuickDiag(result), updatedAt: new Date(),
      knowledgePoint: current.knowledgePoint?.trim() || result.knowledgePoint || '',
      subCategory: current.subCategory?.trim() || result.subCategory || '' })
  })
}

async function loadRows(ids: string[]) {
  const rows = await db.mistakes.bulkGet(ids)
  if (rows.some(m => !m || m.mastered || m.questionType === 'doubtful')) throw new Error('题库已变化，请取消任务后重新分析')
  return rows as MistakeRecord[]
}

async function handleReport(job: Job) {
  const batch = job.batches?.[job.done]
  if (batch) {
    const rows = await loadRows(batch)
    if (rows.some(m => itemSignature(m) !== job.inputs?.[m.id])) throw new Error('题目已修改，请重新发起分析')
    const insights = await classifyBatch(rows, await reserve(job), job.model)
    await commit(job, async () => {
      const latest = await loadRows(batch)
      for (const [i, row] of latest.entries()) {
        if (itemSignature(row) !== insights[i].signature) throw new Error('本批题目已变化，请重试')
        await db.mistakes.update(row.id, { insight: insights[i] })
      }
    })
    return
  }
  const rows = await loadRows(job.ids!)
  if (job.signature !== reportSignature(rows, job.model, !!job.detailed)) throw new Error('题目或重练记录已变化，请重新分析')
  const { samples, context } = summarizeLocally(rows)
  const module = rows[0].module
  const result = await analyzeModule(samples, MODULE_LABELS[module], await reserve(job), job.model, context)
  await commit(job, async () => {
    const latest = await loadRows(job.ids!)
    if (job.signature !== reportSignature(latest, job.model, !!job.detailed)) throw new Error('题目或重练记录已变化，请重新分析')
    await db.moduleAnalyses.add({ ...result, id: job.group, createdAt: new Date(), module,
      range: job.range, signature: job.signature, detailed: job.detailed,
      questionIds: samples.map(m => m.id), sampleSize: samples.length, population: rows.length })
  })
}

async function runStep(exclusive: boolean) {
  const job = await claim(exclusive)
  if (!job) return false
  try {
    if (job.kind === 'ocr') await handleOcr(job)
    else if (job.kind === 'deep') await handleDeep(job)
    else await handleReport(job)
  } catch (error) {
    const message = error instanceof Error ? error.message : '处理失败'
    const transient = /429|5\d\d|timeout|timed out|failed to fetch|network|load failed/i.test(message)
    const retry = (transient && job.attempts < 2) || !navigator.onLine || message === '队列已暂停'
    await db.transaction('rw', db.jobs, db.workSettings, async () => {
      if (!await owns(job)) return
      if (!retry && /401|403|429|Key 无效/.test(message)) {
        const settings = currentSettings(await db.workSettings.get('queue'))
        await db.workSettings.put({ ...settings, paused: true })
      }
      await db.jobs.update(job.id, { status: retry ? 'waiting' : 'failed', owner: undefined,
        attempts: job.attempts + 1, error: message.slice(0, 140),
        retryAt: retry ? Date.now() + 2500 * (job.attempts + 1) : undefined })
    })
  }
  return true
}

export function startWorker() {
  let closed = false, busy = false, pending = false
  let timer: ReturnType<typeof setTimeout> | undefined
  async function wake() {
    if (!pending || busy || closed || !navigator.onLine) return
    busy = true
    try {
      do {
        const worked = navigator.locks
          ? await navigator.locks.request(lockName, { ifAvailable: true }, lock => lock ? runStep(true) : false)
          : await runStep(false)
        if (!worked) break
      } while (!closed && navigator.onLine)
    } catch (e) {
      console.error('任务调度失败', e)
    } finally {
      busy = false
      if (!closed && pending) {
        clearTimeout(timer)
        timer = setTimeout(wake, 4000)
      }
    }
  }
  const subscription = liveQuery(async () => [
    await db.jobs.where('status').anyOf('waiting', 'running').count(),
    await db.workSettings.get('queue'),
  ] as const).subscribe(([count]) => { pending = count > 0; void wake() })
  window.addEventListener('online', wake)
  return () => {
    closed = true
    subscription.unsubscribe()
    clearTimeout(timer)
    window.removeEventListener('online', wake)
  }
}
