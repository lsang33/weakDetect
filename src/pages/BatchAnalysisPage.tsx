import { useNavigate } from 'react-router-dom'
import { useState, useMemo } from 'react'
import { RefreshCw, Clock } from 'lucide-react'
import { useMistakes } from '../hooks/useMistakes'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/database'
import { enqueueReport } from '../services/batchDiagnosisQueue'
import { planBatches, reportSignature, summarizeLocally, insightOf } from '../services/insights'
import { getDsModelName } from '../services/deepseekService'
import { moduleAnalysisRepository } from '../db'
import { ExamModule, MODULE_LABELS, MODULE_COLORS } from '../lib/constants'
import { formatDate } from '../lib/dateUtils'
import { cn } from '../lib/cn'
import { QuestionStemView } from '../components/QuestionStemView'
import type { MistakeRecord } from '../models/mistake'
import type { ModuleAnalysis } from '../models/analytics'

const ALL_MODULES = Object.values(ExamModule) as ExamModule[]

function computeCutoffMs(range: 'all' | '7' | '30'): number | null {
  if (range === 'all') return null
  return Date.now() - parseInt(range, 10) * 86400000
}


/** 题目弹窗 */
function QuestionPopup({ mistake, onClose }: { mistake: MistakeRecord | null; onClose: () => void }) {
  if (!mistake) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 backdrop-blur-[2px] px-4" onClick={onClose}>
      <div className="bg-paper rounded-xl max-h-[80vh] overflow-y-auto w-full max-w-lg p-5 border border-rule shadow-2xl" onClick={e => e.stopPropagation()}>
        <p className="text-xs text-ink-faint mb-2">
          {mistake.knowledgePoint && <><span className="text-indigoSeal font-semibold">{mistake.knowledgePoint}</span> · </>}
          {mistake.subCategory}
        </p>
        {mistake.questionStem ? (
          <QuestionStemView stem={mistake.questionStem} compact className="mb-4" />
        ) : (
          <p className="text-xs text-ochre mb-4">该题缺少题目原文</p>
        )}
        <div className="flex gap-6 mb-3 text-sm pb-3 border-b border-rule">
          {mistake.correctAnswer && <div><span className="text-[11px] text-ink-faint">正确答案</span><p className="font-bold text-pine">{mistake.correctAnswer}</p></div>}
          {mistake.myAnswer && <div><span className="text-[11px] text-ink-faint">我的答案</span><p className="font-bold text-vermilion">{mistake.myAnswer}</p></div>}
        </div>
        {mistake.quickDiagnosis?.rootCause && (
          <p className="text-xs text-ink pl-3 border-l-2 border-vermilion leading-relaxed">
            <span className="text-vermilion font-semibold">错因：</span>{mistake.quickDiagnosis.rootCause}
          </p>
        )}
        <button onClick={onClose} className="mt-4 w-full py-2.5 rounded-lg border border-rule bg-paper-card text-xs font-medium text-ink">关闭</button>
      </div>
    </div>
  )
}

function ModuleCard({ module, label, color, stems, reports, byId, range }: {
  range: 'all' | '7' | '30'
  byId: Map<string, MistakeRecord>
  module: ExamModule
  label: string
  color: string
  stems: MistakeRecord[]
  reports: ModuleAnalysis[]
}) {
  const navigate = useNavigate()
  const [detailed, setDetailed] = useState(false)
  const job = useLiveQuery(() => db.jobs.get(`report:${module}:${range}`), [module, range])
  const analyzing = job?.status === 'running' || job?.status === 'waiting'
  const local = useMemo(() => summarizeLocally(stems), [stems])
  const batches = useMemo(() => planBatches(stems), [stems])
  const pending = batches.flat().length
  const model = getDsModelName()
  const signature = useMemo(() => reportSignature(stems, model, detailed), [stems, model, detailed])
  const match = reports.find(r => r.signature === signature)
  const cached = !!match
  const [expanded, setExpanded] = useState(false)
  const [visible, setVisible] = useState(20)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [popupMistake, setPopupMistake] = useState<MistakeRecord | null>(null)

  const result = match ?? reports.find(r => Boolean(r.detailed) === detailed) ?? reports[0]

  function getMistake(qid: string) {
    const id = result?.questionIds?.[Number(qid.slice(1)) - 1]
    return id ? byId.get(id) : undefined
  }

  async function handleAnalyze() {
    const apiKey = localStorage.getItem('deepseek_key')
    if (!apiKey) { setError('请先在设置页填写 DeepSeek API Key'); return }
    setError('')
    try {
      await enqueueReport(stems, range, detailed)
      setOpen(true)
    } catch {
      setError('无法加入队列，请检查存储空间')
    }
  }

  return (
    <div className="bg-paper-card rounded-lg border border-rule overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-[3px] h-5 rounded-full shrink-0" style={{ backgroundColor: color }} />
          <span className="text-sm font-semibold text-ink truncate">{label}</span>
          <span className="text-xs text-ink-faint tabular shrink-0">{stems.length} 题</span>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          {result && (
            <button onClick={() => setOpen(!open)} className="text-xs text-indigoSeal font-medium underline">
              {open ? '收起' : '查看'}
            </button>
          )}
          <button
            onClick={handleAnalyze}
            disabled={analyzing || cached}
            className="text-xs px-3 py-1.5 rounded-md bg-ink text-paper font-semibold disabled:opacity-40"
          >
            {analyzing ? <RefreshCw size={12} className="inline animate-spin" /> : cached ? '已是最新' : result ? '重析' : '分析'}
          </button>
        </div>
      </div>

      <div className="px-4 pb-3 space-y-2 text-xs">
        <p className="text-ink-muted">高频考点 · {local.ranked.slice(0, 3).map(g => `${g.label} ${g.count}题`).join(' / ')}</p>
        <div className="flex gap-1 bg-paper rounded-lg p-1">
          {[false, true].map(mode => <button key={String(mode)} aria-pressed={detailed === mode}
            onClick={() => { setDetailed(mode); setError('') }} disabled={analyzing}
            className={cn('flex-1 py-2 rounded-md', detailed === mode && 'bg-ink text-paper font-semibold')}>
            {mode ? '逐题归因 + 复盘' : '快速复盘'}
          </button>)}
        </div>
        <p className="leading-relaxed text-ink-muted">
          {detailed && `复用 ${stems.length - pending} 题，新增 ${pending} 题分 ${batches.length} 批。`}
          统计全部 {stems.length} 题，选取 {local.samples.length} 题举例。预计 {cached ? 0 : 1 + (detailed ? batches.length : 0)} 次请求
        </p>
        {job && (analyzing || job.status === 'failed') && (
          <button className="text-indigoSeal underline text-left" onClick={() => navigate('/inbox?tab=tasks')}>
            {job.status === 'failed' ? job.error : `已完成 ${job.done}/${job.total} 步`} · 任务中心 →
          </button>
        )}
        {detailed && <details onToggle={e => setExpanded(e.currentTarget.open)}>
          <summary className="cursor-pointer text-indigoSeal">已有逐题归因（{stems.length - pending}）</summary>
          {expanded && stems.filter(m => insightOf(m) || m.quickDiagnosis?.rootCause).slice(0, visible).map(m => {
            const note = insightOf(m)
            const reason = note?.cause || m.quickDiagnosis?.rootCause
            return reason && <button className="w-full text-left py-2 border-b border-rule leading-relaxed" key={m.id} onClick={() => setPopupMistake(m)}>
              <span className="text-ink-muted block truncate">{m.questionStem}</span>
              {note?.tag || '单题诊断'} · {reason} {note?.action || m.quickDiagnosis?.fix}
            </button>
          })}
          {stems.length - pending > visible && <button className="py-2 text-indigoSeal" onClick={() => setVisible(v => v + 20)}>显示更多归因</button>}
        </details>}
      </div>
      {popupMistake && <QuestionPopup mistake={popupMistake} onClose={() => setPopupMistake(null)} />}
      {analyzing && <p className="px-4 pb-3 text-xs text-indigoSeal animate-pulse">后台处理中，离开此页后可继续。</p>}
      {error && <p className="px-4 pb-3 text-xs text-vermilion">{error}</p>}

      {open && result && (
        <div className="px-4 pb-4 space-y-3 border-t border-rule pt-3 animate-fade-in">
          <p className="text-[11px] text-ink-muted">
            {formatDate(result.createdAt)} · {result.detailed ? '逐题复盘' : '抽样复盘'} · {result.questionIds ? `共 ${result.population ?? result.questionIds.length} 题 · ${result.questionIds.length} 道代表题` : '旧报告未保存题目关联，请重新分析'}
          </p>
          <p className="text-xs text-ink font-medium leading-relaxed">{result.summary}</p>
          <div className="space-y-2.5">
            {result.patterns.map((p, i) => (
              <div key={i} className="pl-3 border-l-2 border-vermilion space-y-1.5 py-0.5">
                <p className="text-xs font-bold text-ink">
                  {i + 1}. {p.pattern}
                  <span className="text-ink-faint font-normal ml-1 tabular">（{p.relatedMistakeIds.length} 题）</span>
                </p>
                <p className="text-xs text-ink-muted leading-relaxed">{p.cause}</p>
                <div className="flex flex-wrap gap-1">
                  {p.relatedMistakeIds.map((qid: string) => {
                    const m = getMistake(qid)
                    return (
                      <button
                        key={qid}
                        disabled={!m}
                        title={m ? '查看原题' : '无可靠题号映射或题目已删除'}
                        onClick={() => m && setPopupMistake(m)}
                        className="text-[10px] px-1.5 py-0.5 rounded border border-rule bg-paper text-ink-muted hover:border-ink hover:text-ink cursor-pointer tabular"
                      >
                        {qid}
                      </button>
                    )
                  })}
                </div>
                {p.suggestion && <p className="text-xs text-pine font-medium leading-relaxed">改进：{p.suggestion}</p>}
              </div>
            ))}
          </div>
          {Object.keys(result.perQuestionAnalysis).length > 0 && (
            <details className="pt-2 border-t border-dashed border-rule">
              <summary className="text-xs text-ink-muted cursor-pointer">代表题归因 ({Object.keys(result.perQuestionAnalysis).length})</summary>
              <div className="mt-2 space-y-1">
                {Object.entries(result.perQuestionAnalysis).map(([qid, txt]) => {
                  const m = getMistake(qid)
                  return (
                    <button
                      key={qid}
                      onClick={() => m && setPopupMistake(m)}
                      className="block w-full text-left text-xs text-ink-muted hover:bg-paper-deep/60 rounded p-1.5 -mx-1.5 leading-relaxed"
                    >
                      <span className="font-semibold text-ink tabular">{qid}</span>
                      {m && <span className="text-indigoSeal font-medium"> [{m.knowledgePoint || m.subCategory}] </span>}
                      {txt}
                    </button>
                  )
                })}
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  )
}

export function BatchAnalysisPage() {
  const mistakes = useMistakes()

  const byId = useMemo(() => new Map(mistakes.map(q => [q.id, q])), [mistakes])
  const [timeRange, setTimeRange] = useState<'all' | '7' | '30'>('all')
  const [cutoffMs, setCutoffMs] = useState<number | null>(null)
  const [popupHistory, setPopupHistory] = useState<ModuleAnalysis | null>(null)
  const rawModuleAnalyses = useLiveQuery(() => moduleAnalysisRepository.getAll(), [])

  function handleSelectRange(range: 'all' | '7' | '30') {
    setTimeRange(range)
    setCutoffMs(computeCutoffMs(range))
  }

  const filtered = useMemo(() => {
    return mistakes.filter(m => !m.mastered && m.questionType !== 'doubtful' &&
      (cutoffMs === null || new Date(m.createdAt).getTime() >= cutoffMs))
  }, [mistakes, cutoffMs])

  const moduleAnalyses = useMemo(() => rawModuleAnalyses ?? [], [rawModuleAnalyses])

  const perModule = useMemo(() => {
    const map: Record<string, { mistakes: MistakeRecord[]; stems: MistakeRecord[]; reports: ModuleAnalysis[] }> = {}
    for (const m of ALL_MODULES) {
      const moduleMistakes = filtered.filter(mm => mm.module === m)
      const stems = moduleMistakes.filter(mm => Boolean(mm.questionStem?.trim()))
      const reports = moduleAnalyses.filter(ma => ma.module === m && (ma.range ?? 'all') === timeRange)
      map[m] = { mistakes: moduleMistakes, stems, reports }
    }
    return map
  }, [filtered, moduleAnalyses, timeRange])

  const totalStems = filtered.filter(m => Boolean(m.questionStem?.trim())).length
  const totalAll = filtered.length

  return (
    <div className="space-y-4 animate-fade-in pb-4">
      <div className="text-xs leading-relaxed text-ink-muted">快速复盘只发统计摘要和最多 10 道代表题。逐题模式会额外发送尚未归因的题目，每批最多 8 道。AI 错因供核对。</div>
      {/* 时间范围筛选 */}
      <section className="pb-4 border-b border-rule space-y-3">
        <div className="flex gap-2">
          {([
            { v: 'all', l: '全部时间' },
            { v: '7', l: '近 7 天' },
            { v: '30', l: '近 30 天' },
          ] as const).map(opt => (
            <button
              key={opt.v}
              onClick={() => handleSelectRange(opt.v)}
              className={cn(
                'flex-1 py-2 rounded-md text-xs font-medium border transition-colors',
                timeRange === opt.v ? 'bg-ink text-paper border-ink' : 'bg-paper-card text-ink-muted border-rule'
              )}
            >
              {opt.l}
            </button>
          ))}
        </div>
        <div className="text-xs text-ink-muted space-y-1 tabular">
          <p>已排除存疑和已掌握题。范围内共 <strong className="text-ink">{totalAll}</strong> 题，含原文可分析 <strong className="text-indigoSeal">{totalStems}</strong> 题（单科满 3 题开启分析）</p>
          <p className="text-[11px] text-ink-faint">
            {ALL_MODULES.filter(m => perModule[m]?.mistakes.length > 0).map(m => `${MODULE_LABELS[m]} ${perModule[m]?.mistakes.length || 0}`).join(' · ')}
          </p>
        </div>
      </section>

      {/* 模块列表 */}
      <div className="space-y-2.5">
        {!ALL_MODULES.some(m => perModule[m].stems.length >= 3) && (
          <p className="text-ink-muted text-sm text-center py-6">当前还没有满足 3 道原题的科目，可调整时间范围。</p>
        )}
        {ALL_MODULES.map(m => {
          const data = perModule[m]
          if (!data || data.stems.length < 3) return null
          return (
            <ModuleCard
              key={m + timeRange}
              range={timeRange}
              byId={byId}
              module={m}
              label={MODULE_LABELS[m]}
              color={MODULE_COLORS[m]}
              stems={data.stems}
              reports={data.reports}
            />
          )
        })}
      </div>

      {/* 历史报告 */}
      {moduleAnalyses.length > 0 && (
        <details className="bg-paper-card rounded-lg border border-rule">
          <summary className="px-4 py-3 text-xs font-semibold text-ink-muted cursor-pointer flex items-center gap-2">
            <Clock size={14} /> 历史分析归档 ({moduleAnalyses.length})
          </summary>
          <div className="px-4 pb-3 divide-y divide-rule border-t border-rule">
            {moduleAnalyses.map(r => {
              const label = MODULE_LABELS[r.module as ExamModule] || r.module
              return (
                <button
                  key={r.id}
                  onClick={() => setPopupHistory(r)}
                  className="block w-full text-left text-xs text-ink-muted hover:text-ink py-2.5 leading-relaxed"
                >
                  <span className="tabular text-ink-faint">{formatDate(r.createdAt)}</span>
                  <span className="mx-1.5 text-rule">|</span>
                  <span className="font-semibold text-ink">{label}</span>
                  <span className="mx-1.5 text-rule">—</span>
                  {r.summary?.slice(0, 72)}
                </button>
              )
            })}
          </div>
        </details>
      )}

      {/* 历史分析详情弹窗 */}
      {popupHistory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 backdrop-blur-[2px] px-4" onClick={() => setPopupHistory(null)}>
          <div className="bg-paper rounded-xl max-h-[80vh] overflow-y-auto w-full max-w-lg p-5 border border-rule shadow-2xl" onClick={e => e.stopPropagation()}>
            <p className="text-xs text-ink-faint mb-1 tabular">
              {formatDate(popupHistory.createdAt)} · {MODULE_LABELS[popupHistory.module as ExamModule] || popupHistory.module}
            </p>
            <p className="font-serif-cn text-sm font-bold text-ink mb-4 leading-relaxed">{popupHistory.summary}</p>
            <div className="space-y-3">
              {popupHistory.patterns?.map((p, i) => (
                <div key={i} className="pl-3 border-l-2 border-vermilion space-y-1">
                  <p className="text-xs font-bold text-ink">{i + 1}. {p.pattern}</p>
                  <p className="text-xs text-ink-muted leading-relaxed">{p.cause}</p>
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {p.relatedMistakeIds?.map(qid => (
                      <span key={qid} className="text-[10px] px-1.5 py-0.5 rounded border border-rule bg-paper-card text-ink-faint tabular">{qid}</span>
                    ))}
                  </div>
                  {p.suggestion && <p className="text-xs text-pine font-medium">改进：{p.suggestion}</p>}
                </div>
              ))}
            </div>
            <button onClick={() => setPopupHistory(null)} className="mt-4 w-full py-2.5 rounded-lg border border-rule bg-paper-card text-xs font-medium text-ink">关闭</button>
          </div>
        </div>
      )}
    </div>
  )
}
