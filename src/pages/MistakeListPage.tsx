import { useState, useMemo, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { Search, SlidersHorizontal, X, AlertCircle, Star, Download, FileText, ClipboardCopy, Printer, Sparkles, Square, Loader2 } from 'lucide-react'
import { useMistakes, useCoverage } from '../hooks/useMistakes'
import { ExamModule, ErrorType, MODULE_SHORT_LABELS, ERROR_TYPE_SHORT_LABELS, MODULE_COLORS } from '../lib/constants'
import { formatDate } from '../lib/dateUtils'
import { searchMistakes, filterMistakes } from '../services/analyticsService'
import { cn } from '../lib/cn'
import { mistakeRepository, practiceRecordRepository } from '../db'
import { downloadTxt, printPdf, copyText } from '../services/exportService'
import { batchDiagnosisQueue } from '../services/batchDiagnosisQueue'
import type { MistakeRecord } from '../models/mistake'

function formatPracticeTime(ms: number): string {
  if (ms < 1000) return '<1秒'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}秒`
  const m = Math.floor(s / 60)
  const sec = s % 60
  return sec > 0 ? `${m}分${sec}秒` : `${m}分`
}

const ALL_MODULES = Object.values(ExamModule)
const ALL_ERROR_TYPES = Object.values(ErrorType)

function MistakeRow({ mistake, stats }: { mistake: MistakeRecord; stats?: { correct: number; total: number; avgMs: number } }) {
  const navigate = useNavigate()
  const hasAiDiagnosis = !!mistake.quickDiagnosis

  async function handleStar(e: React.MouseEvent) {
    e.stopPropagation()
    try { await mistakeRepository.toggleStar(mistake.id) } catch { /* ignore */ }
  }

  const statusLabel = mistake.mastered
    ? '已掌握'
    : !hasAiDiagnosis
      ? '待诊断'
      : '待攻克'

  const statusColor = mistake.mastered
    ? 'text-pine'
    : !hasAiDiagnosis
      ? 'text-indigoSeal'
      : 'text-vermilion'

  return (
    <div
      onClick={() => navigate(`/mistakes/${mistake.id}`)}
      className="py-3.5 flex items-start gap-3 cursor-pointer active:bg-paper-deep/60 transition-colors -mx-2 px-2 rounded-md"
    >
      {/* 左侧细色条标识模块 */}
      <span
        className="w-[2.5px] h-9 rounded-full mt-0.5 shrink-0"
        style={{ backgroundColor: MODULE_COLORS[mistake.module] }}
      />

      <div className="flex-1 min-w-0">
        {/* 第一行：知识点 + 收藏 + 日期 */}
        <div className="flex items-center gap-2">
          <p className="text-[13.5px] font-semibold text-ink truncate flex-1 min-w-0">
            {mistake.knowledgePoint || mistake.subCategory || '未标注考点'}
          </p>
          <button
            onClick={handleStar}
            aria-label={mistake.starred ? '取消收藏' : '收藏'}
            className="shrink-0 p-0.5"
          >
            <Star
              size={14}
              fill={mistake.starred ? '#B4690E' : 'none'}
              className={mistake.starred ? 'text-ochre' : 'text-rule hover:text-ink-faint'}
            />
          </button>
          <span className="text-[11px] text-ink-faint tabular shrink-0">
            {formatDate(mistake.createdAt).slice(5)}
          </span>
        </div>

        {/* 第二行：模块 + 练习统计 + 状态 */}
        <div className="flex items-center justify-between gap-2 mt-1 text-[11.5px]">
          <div className="flex items-center gap-1.5 min-w-0 truncate text-ink-muted tabular">
            <span className="font-semibold shrink-0" style={{ color: MODULE_COLORS[mistake.module] }}>
              {MODULE_SHORT_LABELS[mistake.module]}
            </span>
            <span className="text-rule">/</span>
            {stats ? (
              <span className={stats.correct === stats.total ? 'text-pine font-medium' : 'text-ink-muted'}>
                练习 {stats.correct}/{stats.total} · {formatPracticeTime(Math.round(stats.avgMs))}
              </span>
            ) : (
              <span className="text-ink-faint">未练习</span>
            )}
            <span className="text-rule">/</span>
            <span className="truncate">{ERROR_TYPE_SHORT_LABELS[mistake.errorType]}</span>
          </div>
          <span className={cn('text-[11px] font-semibold shrink-0', statusColor)}>
            {statusLabel}
          </span>
        </div>

        {/* 第三行：子分类或缺原文标记 */}
        {((mistake.subCategory && mistake.subCategory !== mistake.knowledgePoint) || !mistake.questionStem) && (
          <p className="text-[11px] text-ink-faint mt-0.5 truncate">
            {mistake.subCategory && mistake.subCategory !== mistake.knowledgePoint ? mistake.subCategory : ''}
            {!mistake.questionStem && (
              <span className={cn('text-ochre', mistake.subCategory && mistake.subCategory !== mistake.knowledgePoint && 'ml-2')}>
                缺题目原文
              </span>
            )}
          </p>
        )}
      </div>
    </div>
  )
}

export function MistakeListPage() {
  const navigate = useNavigate()
  const mistakes = useMistakes()
  const coverage = useCoverage()
  const rawPracticeRecords = useLiveQuery(() => practiceRecordRepository.getAll(), [])
  const diagQueue = useSyncExternalStore(batchDiagnosisQueue.subscribe, batchDiagnosisQueue.getSnapshot)

  const pendingDiagnosis = useMemo(
    () => mistakes.filter(m => !m.quickDiagnosis && Boolean(m.questionStem?.trim()) && Boolean(m.correctAnswer?.trim())),
    [mistakes],
  )

  const practiceStats = useMemo(() => {
    const practiceRecords = rawPracticeRecords ?? []
    const map = new Map<string, { correct: number; total: number; totalMs: number }>()
    for (const record of practiceRecords) {
      for (let i = 0; i < record.questionIds.length; i++) {
        const qid = record.questionIds[i]
        const result = record.results[i]
        if (!result) continue
        const entry = map.get(qid) || { correct: 0, total: 0, totalMs: 0 }
        entry.total++
        if (result.correct) entry.correct++
        entry.totalMs += result.timeMs || 0
        map.set(qid, entry)
      }
    }
    const resultMap = new Map<string, { correct: number; total: number; avgMs: number }>()
    for (const [id, entry] of map) {
      resultMap.set(id, { correct: entry.correct, total: entry.total, avgMs: entry.totalMs / entry.total })
    }
    return resultMap
  }, [rawPracticeRecords])

  const [search, setSearch] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  const [filterModule, setFilterModule] = useState<ExamModule | undefined>()
  const [filterErrorType, setFilterErrorType] = useState<ErrorType | undefined>()
  const [showMastered, setShowMastered] = useState<boolean | undefined>(undefined)
  const [filterNoDiagnosis, setFilterNoDiagnosis] = useState(false)
  const [filterStarred, setFilterStarred] = useState(false)
  const [filterHasNotes, setFilterHasNotes] = useState(false)
  const [showExport, setShowExport] = useState(false)
  const [copiedTip, setCopiedTip] = useState(false)
  const [datePreset, setDatePreset] = useState<'all' | 'today' | 'week' | 'month' | 'custom'>('all')
  const [dateStart, setDateStart] = useState('')
  const [dateEnd, setDateEnd] = useState('')

  const filtered = useMemo(() => {
    let result = filterMistakes(mistakes, {
      module: filterModule,
      errorType: filterErrorType,
      mastered: showMastered,
    })

    if (filterNoDiagnosis) {
      result = result.filter(m => !m.quickDiagnosis)
    }

    if (filterStarred) {
      result = result.filter(m => m.starred)
    }

    if (filterHasNotes) {
      result = result.filter(m => m.notes && m.notes.trim().length > 0)
    }

    // 日期筛选
    if (datePreset !== 'all') {
      const now = new Date()
      if (datePreset === 'custom') {
        const start = dateStart ? new Date(dateStart) : new Date(0)
        const end = dateEnd ? new Date(dateEnd + 'T23:59:59') : new Date(8640000000000000)
        result = result.filter(m => {
          const d = new Date(m.createdAt)
          return d >= start && d <= end
        })
      } else {
        let start: Date
        if (datePreset === 'today') {
          start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
        } else if (datePreset === 'week') {
          start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
        } else {
          start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
        }
        result = result.filter(m => new Date(m.createdAt) >= start)
      }
    }

    if (search.trim()) {
      result = searchMistakes(result, search.trim())
    }

    return result
  }, [mistakes, search, filterModule, filterErrorType, showMastered, filterNoDiagnosis, filterStarred, filterHasNotes, datePreset, dateStart, dateEnd])

  const activeFilterCount = [filterModule, filterErrorType, showMastered !== undefined, filterNoDiagnosis, filterStarred, filterHasNotes, datePreset !== 'all'].filter(Boolean).length

  const activeQuickTab = showMastered === false && !filterStarred && !filterHasNotes
    ? 'active'
    : filterStarred && showMastered === undefined && !filterHasNotes
      ? 'starred'
      : filterHasNotes && showMastered === undefined && !filterStarred
        ? 'notes'
        : showMastered === undefined && !filterStarred && !filterHasNotes && !filterNoDiagnosis
          ? 'all'
          : ''

  function selectQuickTab(tab: 'all' | 'active' | 'starred' | 'notes') {
    setShowMastered(tab === 'active' ? false : undefined)
    setFilterStarred(tab === 'starred')
    setFilterHasNotes(tab === 'notes')
    setFilterNoDiagnosis(false)
  }

  return (
    <div className="space-y-3 animate-fade-in">
      {/* 极简下划线搜索栏 + 筛选/导出操作 */}
      <div className="flex items-center gap-2 border-b-[1.2px] border-ink pb-2">
        <Search size={16} className="text-ink shrink-0" />
        <input
          type="text"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="检索考点、题干、笔记或来源..."
          className="flex-1 bg-transparent text-sm text-ink placeholder:text-ink-faint focus:outline-none min-w-0"
        />
        {search && (
          <button onClick={() => setSearch('')} aria-label="清空搜索" className="p-1 text-ink-faint hover:text-ink">
            <X size={14} />
          </button>
        )}
        <button
          onClick={() => setShowFilters(!showFilters)}
          aria-label="筛选条件"
          className={cn(
            'relative p-1.5 rounded-md transition-colors',
            showFilters || activeFilterCount > 0 ? 'text-vermilion bg-vermilion/10' : 'text-ink-muted hover:text-ink'
          )}
        >
          <SlidersHorizontal size={16} />
          {activeFilterCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 bg-vermilion text-paper text-[9px] font-bold rounded-full flex items-center justify-center tabular">
              {activeFilterCount}
            </span>
          )}
        </button>
        <button
          onClick={() => setShowExport(true)}
          aria-label="导出题目"
          className="p-1.5 rounded-md text-ink-muted hover:text-ink transition-colors"
        >
          <Download size={16} />
        </button>
      </div>

      {/* 文本式快捷筛选条 + 题数 */}
      <div className="flex items-center justify-between border-b border-rule">
        <div className="flex items-center gap-4 text-xs">
          {([
            { k: 'all', l: '全部' },
            { k: 'active', l: '待攻克' },
            { k: 'starred', l: '收藏' },
            { k: 'notes', l: '有笔记' },
          ] as const).map(tab => {
            const on = activeQuickTab === tab.k
            return (
              <button
                key={tab.k}
                onClick={() => selectQuickTab(tab.k)}
                className={cn(
                  'pb-2 transition-colors border-b-2 -mb-[1px]',
                  on ? 'text-ink font-semibold border-vermilion' : 'text-ink-muted border-transparent hover:text-ink'
                )}
              >
                {tab.l}
              </button>
            )
          })}
        </div>
        <span className="font-serif-cn tabular text-xs text-ink-muted pb-2">
          {filtered.length === mistakes.length ? `计 ${mistakes.length} 题` : `${filtered.length} / ${mistakes.length}`}
        </span>
      </div>

      {/* 展开筛选面板 */}
      {showFilters && (
        <div className="bg-paper-card rounded-lg p-4 border border-rule space-y-3.5 animate-fade-in">
          <div>
            <p className="text-[11px] font-semibold text-ink-muted mb-2 tracking-[0.04em]">考试模块</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => setFilterModule(undefined)}
                className={cn('px-2.5 py-1 rounded-md text-xs border transition-colors',
                  !filterModule ? 'bg-ink text-paper border-ink font-medium' : 'bg-paper text-ink-muted border-rule')}
              >全部</button>
              {ALL_MODULES.map(m => (
                <button
                  key={m}
                  onClick={() => setFilterModule(filterModule === m ? undefined : m)}
                  className={cn('px-2.5 py-1 rounded-md text-xs border transition-colors',
                    filterModule === m ? 'text-paper border-transparent font-medium' : 'bg-paper text-ink-muted border-rule')}
                  style={filterModule === m ? { backgroundColor: MODULE_COLORS[m] } : undefined}
                >
                  {MODULE_SHORT_LABELS[m]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-[11px] font-semibold text-ink-muted mb-2 tracking-[0.04em]">错误类型</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => setFilterErrorType(undefined)}
                className={cn('px-2.5 py-1 rounded-md text-xs border transition-colors',
                  !filterErrorType ? 'bg-ink text-paper border-ink font-medium' : 'bg-paper text-ink-muted border-rule')}
              >全部</button>
              {ALL_ERROR_TYPES.map(et => (
                <button
                  key={et}
                  onClick={() => setFilterErrorType(filterErrorType === et ? undefined : et)}
                  className={cn('px-2.5 py-1 rounded-md text-xs border transition-colors',
                    filterErrorType === et ? 'bg-ink text-paper border-ink font-medium' : 'bg-paper text-ink-muted border-rule')}
                >
                  {ERROR_TYPE_SHORT_LABELS[et]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-[11px] font-semibold text-ink-muted mb-2 tracking-[0.04em]">录入时间</p>
            <div className="flex gap-1.5 flex-wrap">
              {[
                { label: '全部', value: 'all' },
                { label: '今天', value: 'today' },
                { label: '本周', value: 'week' },
                { label: '本月', value: 'month' },
                { label: '自定义', value: 'custom' },
              ].map(opt => (
                <button
                  key={opt.value}
                  onClick={() => { setDatePreset(opt.value as typeof datePreset); if (opt.value !== 'custom') { setDateStart(''); setDateEnd('') } }}
                  className={cn('px-2.5 py-1 rounded-md text-xs border transition-colors',
                    datePreset === opt.value ? 'bg-ink text-paper border-ink font-medium' : 'bg-paper text-ink-muted border-rule')}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {datePreset === 'custom' && (
              <div className="flex gap-2 mt-2">
                <input type="date" value={dateStart} onChange={e => setDateStart(e.target.value)}
                  className="flex-1 px-2 py-1 rounded-md border border-rule bg-paper text-xs text-ink" />
                <span className="text-xs text-ink-faint self-center">至</span>
                <input type="date" value={dateEnd} onChange={e => setDateEnd(e.target.value)}
                  className="flex-1 px-2 py-1 rounded-md border border-rule bg-paper text-xs text-ink" />
              </div>
            )}
          </div>

          <div>
            <p className="text-[11px] font-semibold text-ink-muted mb-2 tracking-[0.04em]">更多状态</p>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: '全部状态', value: undefined },
                { label: '未掌握', value: false },
                { label: '已掌握', value: true },
              ].map(opt => (
                <button
                  key={String(opt.value)}
                  onClick={() => setShowMastered(opt.value)}
                  className={cn('px-2.5 py-1 rounded-md text-xs border transition-colors',
                    showMastered === opt.value ? 'bg-ink text-paper border-ink font-medium' : 'bg-paper text-ink-muted border-rule')}
                >
                  {opt.label}
                </button>
              ))}
              <button
                onClick={() => setFilterNoDiagnosis(!filterNoDiagnosis)}
                className={cn('px-2.5 py-1 rounded-md text-xs border transition-colors',
                  filterNoDiagnosis ? 'bg-indigoSeal text-paper border-indigoSeal font-medium' : 'bg-paper text-ink-muted border-rule')}
              >
                待诊断
              </button>
              <button
                onClick={() => setFilterStarred(!filterStarred)}
                className={cn('px-2.5 py-1 rounded-md text-xs border flex items-center gap-1 transition-colors',
                  filterStarred ? 'bg-ochre text-paper border-ochre font-medium' : 'bg-paper text-ink-muted border-rule')}
              >
                <Star size={11} fill={filterStarred ? 'currentColor' : 'none'} /> 收藏
              </button>
              <button
                onClick={() => setFilterHasNotes(!filterHasNotes)}
                className={cn('px-2.5 py-1 rounded-md text-xs border transition-colors',
                  filterHasNotes ? 'bg-ink text-paper border-ink font-medium' : 'bg-paper text-ink-muted border-rule')}
              >
                有笔记
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 后台批量 AI 诊断栏 */}
      {(diagQueue.running || diagQueue.completed > 0 || diagQueue.error || pendingDiagnosis.length > 0) && (
        <div className="bg-paper-card border border-rule rounded-lg px-3.5 py-2.5 space-y-2 animate-fade-in">
          {diagQueue.running ? (
            <>
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Loader2 size={14} className="text-indigoSeal animate-spin shrink-0" />
                  <span className="text-ink font-medium truncate tabular">
                    后台诊断中 {diagQueue.completed}/{diagQueue.total}
                    {diagQueue.currentLabel ? ` · ${diagQueue.currentLabel}` : ''}
                  </span>
                </div>
                <button
                  onClick={() => batchDiagnosisQueue.stop()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-vermilion/40 text-vermilion text-[11px] font-medium shrink-0"
                >
                  <Square size={10} fill="currentColor" /> 停止
                </button>
              </div>
              <div className="h-[2px] bg-rule overflow-hidden">
                <div
                  className="h-full bg-indigoSeal transition-all duration-300"
                  style={{ width: `${Math.round((diagQueue.completed / Math.max(diagQueue.total, 1)) * 100)}%` }}
                />
              </div>
              <p className="text-[10px] text-ink-faint">切去刷题或看其他页面不影响后台继续诊断</p>
            </>
          ) : diagQueue.error ? (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-vermilion">{diagQueue.error}</span>
              <button onClick={() => batchDiagnosisQueue.dismiss()} className="text-ink-faint hover:text-ink shrink-0">
                <X size={14} />
              </button>
            </div>
          ) : diagQueue.completed > 0 ? (
            <div className="flex items-center justify-between gap-2 text-xs tabular">
              <span className="text-pine font-medium">
                批量诊断结束：成功 {diagQueue.succeeded} 题{diagQueue.failed > 0 ? `，失败 ${diagQueue.failed} 题` : ''}
              </span>
              <button onClick={() => batchDiagnosisQueue.dismiss()} className="text-ink-faint hover:text-ink shrink-0">
                <X size={14} />
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-ink-muted tabular">
                有 <strong className="text-ink">{pendingDiagnosis.length}</strong> 道题待 AI 诊断
              </span>
              <button
                onClick={() => batchDiagnosisQueue.start(pendingDiagnosis)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigoSeal text-paper text-[11px] font-semibold active:scale-[0.98] transition-transform shrink-0"
              >
                <Sparkles size={12} /> 后台一键诊断
              </button>
            </div>
          )}
        </div>
      )}

      {/* AI 分析覆盖率提醒 */}
      {coverage && coverage.total > 0 && coverage.covered < coverage.total && (
        <button
          onClick={() => {
            if (coverage.uncoveredIds.length > 0) {
              navigate(`/mistakes/${coverage.uncoveredIds[0]}`)
            }
          }}
          className="flex items-start gap-2 border-l-2 border-ochre bg-paper-deep/70 px-3 py-2 text-xs text-ink-muted w-full text-left hover:bg-paper-deep transition-colors"
        >
          <AlertCircle size={14} className="shrink-0 text-ochre mt-0.5" />
          <span>
            有 <strong className="text-ink tabular">{coverage.total - coverage.covered}</strong> 道题缺少题目原文，无法参与 AI 诊断。
            <span className="ml-1 text-indigoSeal underline">前往补录</span>
          </span>
        </button>
      )}

      {/* 细线书目流 */}
      {filtered.length > 0 ? (
        <div className="divide-y divide-rule">
          {filtered.map(m => (
            <MistakeRow key={m.id} mistake={m} stats={practiceStats.get(m.id)} />
          ))}
        </div>
      ) : (
        <div className="text-center py-16 text-ink-faint">
          <p className="font-serif-cn text-base text-ink-muted mb-1">
            {mistakes.length === 0 ? '尚未收录错题' : '未找到匹配的错题'}
          </p>
          <p className="text-xs">
            {mistakes.length === 0 ? '点击右下角 + 录入第一道错题' : '尝试清空关键词或调整筛选条件'}
          </p>
        </div>
      )}

      {/* 导出面板 */}
      {showExport && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 backdrop-blur-[2px] animate-fade-in" onClick={() => setShowExport(false)}>
          <div className="bg-paper rounded-t-2xl p-5 pb-8 max-w-lg w-full border-t border-rule shadow-2xl animate-slide-up" onClick={e => e.stopPropagation()}>
            <div className="flex items-baseline justify-between mb-4 pb-3 border-b border-rule">
              <h3 className="font-serif-cn text-base font-bold text-ink">导出与打印</h3>
              <span className="text-xs text-ink-muted tabular">当前 {filtered.length} 题</span>
            </div>

            <div className="space-y-4">
              <div>
                <p className="text-xs font-semibold text-ink-muted mb-2 flex items-center gap-1.5">
                  <FileText size={13} /> 完整版（含正确答案与解析）
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => { downloadTxt(filtered, 'full'); setShowExport(false) }}
                    disabled={filtered.length === 0}
                    className="py-2.5 rounded-lg border border-rule bg-paper-card text-xs font-medium text-ink disabled:opacity-30 active:bg-paper-deep"
                  >下载 TXT</button>
                  <button
                    onClick={() => { printPdf(filtered, 'full'); setShowExport(false) }}
                    disabled={filtered.length === 0}
                    className="py-2.5 rounded-lg border border-rule bg-paper-card text-xs font-medium text-ink flex items-center justify-center gap-1.5 disabled:opacity-30 active:bg-paper-deep"
                  >
                    <Printer size={13} /> 打印 PDF
                  </button>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-ink-muted mb-2 flex items-center gap-1.5">
                  <FileText size={13} /> 考卷版（仅题干，留白作答）
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => { downloadTxt(filtered, 'exam'); setShowExport(false) }}
                    disabled={filtered.length === 0}
                    className="py-2.5 rounded-lg border border-rule bg-paper-card text-xs font-medium text-ink disabled:opacity-30 active:bg-paper-deep"
                  >下载 TXT</button>
                  <button
                    onClick={() => { printPdf(filtered, 'exam'); setShowExport(false) }}
                    disabled={filtered.length === 0}
                    className="py-2.5 rounded-lg border border-rule bg-paper-card text-xs font-medium text-ink flex items-center justify-center gap-1.5 disabled:opacity-30 active:bg-paper-deep"
                  >
                    <Printer size={13} /> 打印 PDF
                  </button>
                </div>
              </div>

              <button
                onClick={async () => {
                  await copyText(filtered)
                  setShowExport(false)
                  setCopiedTip(true)
                  setTimeout(() => setCopiedTip(false), 2000)
                }}
                disabled={filtered.length === 0}
                className="w-full py-2.5 rounded-lg bg-ink text-paper text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-30"
              >
                <ClipboardCopy size={14} /> 复制完整版到剪贴板
              </button>

              <button
                onClick={() => setShowExport(false)}
                className="w-full py-1.5 text-xs text-ink-faint hover:text-ink"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {copiedTip && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-20 z-50 bg-ink text-paper px-4 py-2 rounded-lg text-xs font-medium shadow-lg animate-fade-in">
          已复制到剪贴板
        </div>
      )}
    </div>
  )
}
