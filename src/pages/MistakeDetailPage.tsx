import { AttemptHistory } from '../components/BookEntry'
import { VoiceButton } from '../components/VoiceButton'
import './bank.css'
import { OriginalImage } from '../components/OriginalImage'
import { insightOf } from '../services/insights'
import { toQuickDiag } from '../services/diagnosisCore'
import { practiceStatsById } from '../services/practice'
import { useState, useEffect, useMemo } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowLeft, Trash2, CheckCircle2, RotateCcw, Lightbulb, PlusCircle, ChevronDown, ChevronUp, Edit3, RefreshCw, Save, Star, Clock } from 'lucide-react'
import { useMistake, useMistakeActions } from '../hooks/useMistakes'
import {
  MODULE_LABELS, MODULE_COLORS, ERROR_TYPE_LABELS, ERROR_TYPE_COLORS,
  JUDGMENT_SUB_LABELS, QUESTION_TYPE_LABELS, IMPROVEMENT_RESULT_LABELS,
} from '../lib/constants'
import { formatDate } from '../lib/dateUtils'
import { ExamModule, ErrorType, QuestionType, EntryType } from '../models/exam'
import type { ImprovementResult } from '../models/exam'
import type { ImprovementAttempt, UpdateMistakeInput, QuickDiagnosis } from '../models/mistake'
import { CameraCapture } from '../components/CameraCapture'
import { QuestionStemView } from '../components/QuestionStemView'
import type { OcrResult } from '../services/ocrService'
import { diagnoseMistake as qwenDiagnose, diagnoseMistakeStep1b as qwenDiagnoseStep1b } from '../services/diagnoseService'
import { deepseekDiagnose, deepseekDiagnoseStep1b, getDsModelName } from '../services/deepseekService'
import { cn } from '../lib/cn'
import { mistakeRepository, practiceRecordRepository } from '../db'

function formatPracticeTime(ms: number): string {
  if (ms < 1000) return '<1秒'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}秒`
  const m = Math.floor(s / 60)
  const sec = s % 60
  return sec > 0 ? `${m}分${sec}秒` : `${m}分`
}

const ALL_MODULES = Object.values(ExamModule) as ExamModule[]
const ALL_ERROR_TYPES = Object.values(ErrorType) as ErrorType[]
const IMPROVEMENT_RESULTS = ['helped', 'not_sure', 'no_effect'] as ImprovementResult[]

export function MistakeDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const mistake = useMistake(id)
  const { remove, update, markMastered, unmarkMastered, addImprovementAttempt } = useMistakeActions()
  const [showCamera, setShowCamera] = useState(false)
  const [showAddAttempt, setShowAddAttempt] = useState(false)
  const [editField, setEditField] = useState<'module' | 'errorType' | null>(null)
  const [pointDraft, setPointDraft] = useState<string | null>(null)
  const [editingStem, setEditingStem] = useState(false)
  const [stemDraft, setStemDraft] = useState<string | null>(null)
  const [correctDraft, setCorrectDraft] = useState<string | null>(null)
  const [myDraft, setMyDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState('')
  const [diagStyle, setDiagStyle] = useState(localStorage.getItem('diag_style') || 'compact')
  const [attemptMethod, setAttemptMethod] = useState('')
  const [attemptResult, setAttemptResult] = useState<ImprovementResult>('helped')
  const [attemptNotes, setAttemptNotes] = useState('')
  const rawPracticeRecords = useLiveQuery(() => practiceRecordRepository.getAll(), [])

  const practiceStats = useMemo(() => id ? practiceStatsById(rawPracticeRecords ?? []).get(id) : undefined,
    [rawPracticeRecords, id])

  const localStem = stemDraft ?? mistake?.questionStem ?? ''
  const localCorrect = correctDraft ?? mistake?.correctAnswer ?? ''
  const localMy = myDraft ?? mistake?.myAnswer ?? ''
  const isDirty = pointDraft !== null || stemDraft !== null || correctDraft !== null || myDraft !== null

  const [notesDraft, setNotesDraft] = useState<string | null>(null)
  const [notesSaving, setNotesSaving] = useState(false)
  const [notesSaved, setNotesSaved] = useState(false)
  const localNotes = notesDraft ?? mistake?.notes ?? ''
  const notesDirty = notesDraft !== null

  async function saveNotes() {
    if (!mistake || !notesDirty) return
    setNotesSaving(true)
    try {
      await update(mistake.id, { notes: localNotes.trim() || undefined })
      setNotesDraft(null)
      setNotesSaved(true)
      setTimeout(() => setNotesSaved(false), 2000)
    } catch { window.alert('笔记未保存，请重试') }
    setNotesSaving(false)
  }

  const [expandAi, setExpandAi] = useState(true)
  const [diagnosing, setDiagnosing] = useState(false)
  const [diagError, setDiagError] = useState('')
  const [sessionDiags, setSessionDiags] = useState<{ mistakeId: string; list: QuickDiagnosis[] } | null>(null)
  const [selectedDiag, setSelectedDiag] = useState(0)

  const savedDiag = mistake?.quickDiagnosis
  const diagResults = useMemo(() => {
    if (sessionDiags && sessionDiags.mistakeId === id) return sessionDiags.list
    return savedDiag ? [savedDiag] : []
  }, [sessionDiags, id, savedDiag])

  // 离开确认 — 必须在 early return 之前
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => { if (isDirty) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [isDirty])

  async function handleDiagnose() {
    if (isDirty) { setDiagError('请先保存题干和答案的修改'); return }
    if (!mistake?.questionStem?.trim() || !mistake.correctAnswer?.trim()) {
      setDiagError('请先补全题干和正确答案')
      return
    }
    const diagModel = localStorage.getItem('diag_model') || 'qwen'
    const apiKey = localStorage.getItem(diagModel === 'deepseek' ? 'deepseek_key' : 'dashscope_key')
    if (!apiKey) { setDiagError('请先在设置页填写 API Key'); return }
    setDiagnosing(true)
    setDiagError('')
    try {
      const modName = MODULE_LABELS[mistake.module]
      const dsModelName = getDsModelName()
      const result = diagModel === 'deepseek'
        ? await deepseekDiagnose(mistake.questionStem, mistake.correctAnswer, mistake.myAnswer, modName, apiKey, diagStyle, dsModelName)
        : await qwenDiagnose(mistake.questionStem, mistake.correctAnswer, mistake.myAnswer, modName, apiKey, diagStyle)
      const diag = toQuickDiag(result)
      await mistakeRepository.saveDiagnosis(mistake, diag)
      const nextList = [...diagResults, diag]
      setSessionDiags({ mistakeId: mistake.id, list: nextList })
      setSelectedDiag(nextList.length - 1)
      setExpandAi(true)
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : '诊断失败')
    }
    setDiagnosing(false)
  }

  /** 用户手动触发纠正分析（已知正确答案后重分析） */
  async function handleStep1b() {
    if (isDirty) { setDiagError('请先保存题干和答案的修改'); return }
    if (!mistake?.questionStem?.trim() || !mistake.correctAnswer?.trim()) {
      setDiagError('请先补全题干和正确答案')
      return
    }
    const diagModel = localStorage.getItem('diag_model') || 'qwen'
    const apiKey = localStorage.getItem(diagModel === 'deepseek' ? 'deepseek_key' : 'dashscope_key')
    if (!apiKey) { setDiagError('请先在设置页填写 API Key'); return }
    setDiagnosing(true)
    setDiagError('')
    try {
      const modName = MODULE_LABELS[mistake.module]
      const dsModelName = getDsModelName()
      const result = diagModel === 'deepseek'
        ? await deepseekDiagnoseStep1b(mistake.questionStem, mistake.correctAnswer, mistake.myAnswer, modName, apiKey, diagStyle, dsModelName)
        : await qwenDiagnoseStep1b(mistake.questionStem, mistake.correctAnswer, mistake.myAnswer, modName, apiKey, diagStyle)
      const diag = toQuickDiag(result)
      await mistakeRepository.saveDiagnosis(mistake, diag)
      const nextList = [...diagResults, diag]
      setSessionDiags({ mistakeId: mistake.id, list: nextList })
      setSelectedDiag(nextList.length - 1)
      setExpandAi(true)
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : '纠正分析失败')
    }
    setDiagnosing(false)
  }

  function selectDiagnosis(idx: number) {
    setSelectedDiag(idx)
    if (mistake && diagResults[idx]) {
      update(mistake.id, { quickDiagnosis: diagResults[idx] })
    }
  }

  if (!mistake) {
    return <div className="text-center py-16 text-slate-400">加载中或错题不存在</div>
  }

  async function handleSave() {
    if (!mistake || !isDirty) return
    setSaving(true)
    const changed = localStem !== (mistake.questionStem ?? '') ||
      localCorrect !== (mistake.correctAnswer ?? '') || localMy !== (mistake.myAnswer ?? '')
    try {
      await update(mistake.id, {
        ...(changed ? { quickDiagnosis: undefined } : {}),
        ...(pointDraft !== null ? { knowledgePoint: pointDraft.trim() } : {}),
        questionStem: localStem.trim() || undefined,
        correctAnswer: localCorrect.trim() || undefined,
        myAnswer: localMy.trim() || undefined,
      })
    } catch {
      window.alert('保存失败，草稿已保留，请重试')
      return
    } finally {
      setSaving(false)
    }
    if (changed) { setSessionDiags(null); setSelectedDiag(0) }
    setPointDraft(null)
    setEditingStem(false)
    setStemDraft(null)
    setCorrectDraft(null)
    setMyDraft(null)
    setSavedMsg('已保存')
    setTimeout(() => setSavedMsg(''), 1500)
  }

  function handleBack() {
    if (isDirty) {
      if (!window.confirm('有未保存的修改，确定离开吗？')) return
    }
    navigate(-1)
  }

  async function handleDelete() {
    if (window.confirm('确定删除这道错题吗？')) {
      await remove(mistake!.id)
      navigate('/mistakes')
    }
  }

  async function handleOcrResult(result: OcrResult) {
    const input: UpdateMistakeInput = {
      entryType: EntryType.PHOTO,
      questionStem: result.questionStem || undefined,
      correctAnswer: result.correctAnswer || mistake!.correctAnswer,
      knowledgePoint: result.knowledgePoint || mistake!.knowledgePoint,
      subCategory: result.subCategory || mistake!.subCategory,
      quickDiagnosis: undefined,
    }
    await update(mistake!.id, input)
    setSessionDiags(null)
    setSelectedDiag(0)
    setShowCamera(false)
  }

  async function handleAddAttempt() {
    if (!attemptMethod.trim()) return
    const attempt: ImprovementAttempt = {
      attemptedAt: new Date(),
      method: attemptMethod.trim(),
      result: attemptResult,
      notes: attemptNotes.trim() || undefined,
    }
    await addImprovementAttempt(mistake!.id, attempt)
    setAttemptMethod('')
    setAttemptResult('helped')
    setAttemptNotes('')
    setShowAddAttempt(false)
  }

  const insight = insightOf(mistake)
  const hasAiAnalysis = diagResults.length > 0
  const attempts = mistake.improvementAttempts ?? []

  return (
    <div className="animate-fade-in space-y-5 pb-4">
      {/* 返回行 */}
      <div className="flex items-center justify-between">
        <button
          onClick={handleBack}
          className="flex items-center gap-1 text-xs text-ink-muted hover:text-ink transition-colors"
        >
          <ArrowLeft size={15} /> 返回列表
        </button>
        {savedMsg && <span className="text-pine text-xs font-medium">{savedMsg}</span>}
      </div>

      {/* 错题档案头 */}
      <section className="pb-5 border-b border-rule">
        {/* 标签行 */}
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <button onClick={() => setEditField(editField === 'module' ? null : 'module')}
            className="group text-xs font-semibold px-2.5 py-1 rounded-md text-paper transition-opacity hover:opacity-90 flex items-center gap-1"
            style={{ backgroundColor: MODULE_COLORS[mistake.module] }}>
            {MODULE_LABELS[mistake.module]}
            <Edit3 size={10} className="opacity-70 group-hover:opacity-100" />
          </button>
          <button onClick={() => setEditField(editField === 'errorType' ? null : 'errorType')}
            className="group text-xs font-medium px-2.5 py-1 rounded-md border border-rule bg-paper-card text-ink flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: ERROR_TYPE_COLORS[mistake.errorType] }} />
            {ERROR_TYPE_LABELS[mistake.errorType]}
            <Edit3 size={10} className="text-ink-faint group-hover:text-ink" />
          </button>
          {mistake.questionType === QuestionType.DOUBTFUL && (
            <span className="text-xs px-2.5 py-1 rounded-md border border-ochre/30 bg-ochre/10 text-ochre font-medium">
              {QUESTION_TYPE_LABELS[QuestionType.DOUBTFUL]}
            </span>
          )}
          {mistake.mastered && (
            <span className="text-xs px-2.5 py-1 rounded-md border border-pine/30 bg-pine/10 text-pine font-medium">已掌握</span>
          )}
        </div>

        {/* 模块选择器 */}
        {editField === 'module' && (
          <div className="grid grid-cols-3 gap-1.5 mb-4 p-3 bg-paper-card border border-rule rounded-lg animate-fade-in">
            {ALL_MODULES.map(m => (
              <button key={m}
                onClick={async () => {
                  if (mistake.module !== m) {
                    await update(mistake.id, { module: m, quickDiagnosis: undefined, judgmentSubType: undefined })
                    setSessionDiags(null)
                    setSelectedDiag(0)
                  }
                  setEditField(null)
                }}
                className={cn(
                  'px-1.5 py-2 rounded-md text-xs font-medium border transition-colors truncate',
                  mistake.module === m
                    ? 'text-paper border-transparent'
                    : 'bg-paper text-ink-muted border-rule'
                )}
                style={mistake.module === m ? { backgroundColor: MODULE_COLORS[m] } : undefined}
              >
                {MODULE_LABELS[m]}
              </button>
            ))}
          </div>
        )}

        {/* 错误类型选择器 */}
        {editField === 'errorType' && (
          <div className="grid grid-cols-4 gap-1.5 mb-4 p-3 bg-paper-card border border-rule rounded-lg animate-fade-in">
            {ALL_ERROR_TYPES.map(et => (
              <button key={et}
                onClick={() => { update(mistake.id, { errorType: et }); setEditField(null) }}
                className={cn(
                  'px-1 py-1.5 rounded-md text-xs font-medium border transition-colors truncate',
                  mistake.errorType === et
                    ? 'text-paper border-transparent'
                    : 'bg-paper text-ink-muted border-rule'
                )}
                style={mistake.errorType === et ? { backgroundColor: ERROR_TYPE_COLORS[et] } : undefined}
              >
                {ERROR_TYPE_LABELS[et]}
              </button>
            ))}
          </div>
        )}

        {/* 录入方式与补拍提示 */}
        <p className="text-[11px] text-ink-faint mb-2">
          {mistake.entryType === 'photo' ? '拍照录入' : '手动录入'}
          {mistake.entryType === 'manual' && !mistake.questionStem && (
            <>
              <span className="ml-2 text-ochre">缺少题目原文，无法参与 AI 分析</span>
              {!showCamera && (
                <button onClick={() => setShowCamera(true)}
                  className="ml-2 text-indigoSeal underline font-medium">补拍识题</button>
              )}
            </>
          )}
        </p>
        {showCamera && (
          <div className="mb-3">
            <CameraCapture onResult={handleOcrResult} />
            <button onClick={() => setShowCamera(false)}
              className="mt-1.5 text-xs text-ink-faint underline">取消补拍</button>
          </div>
        )}

        {mistake.module === ExamModule.JUDGMENT && mistake.judgmentSubType && (
          <p className="text-xs text-ink-muted mb-1">子类型：{JUDGMENT_SUB_LABELS[mistake.judgmentSubType]}</p>
        )}

        <h2 className="font-serif-cn text-xl font-bold text-ink leading-snug mb-1">
          {mistake.knowledgePoint || '未标注知识点'}
          <button className="text-[11px] text-indigoSeal ml-2" onClick={() => setPointDraft(mistake.knowledgePoint ?? '')}>编辑考点</button>
        </h2>
        {pointDraft !== null && (
          <input autoFocus aria-label="知识点" value={pointDraft} onChange={e => setPointDraft(e.target.value)}
            className="w-full border border-rule rounded-md bg-paper-card text-sm px-3 py-2 my-2" />
        )}
        {mistake.subCategory && (
          <p className="text-xs text-ink-muted mb-2">{mistake.subCategory}</p>
        )}

        <div className="space-y-1 text-xs text-ink-muted mt-2">
          {mistake.source && (
            <p><span className="text-ink-faint">题目来源：</span>{mistake.source}</p>
          )}
          {mistake.difficulty && (
            <p className="tabular">
              <span className="text-ink-faint">难度：</span>
              <span className="text-ochre">{'★'.repeat(mistake.difficulty)}</span>
              <span className="text-rule">{'☆'.repeat(5 - mistake.difficulty)}</span>
            </p>
          )}
          <p className="text-[11px] text-ink-faint tabular pt-1">
            记录于 {formatDate(mistake.createdAt)}
            {mistake.reviewedAt && ` · 上次复习 ${formatDate(mistake.reviewedAt)}`}
            {` · 复习 ${mistake.reviewCount} 次`}
          </p>
          {practiceStats && (
            <p className="text-xs pt-0.5 flex items-center gap-2.5 tabular">
              <span className={practiceStats.correct === practiceStats.total ? 'text-pine font-semibold' : 'text-vermilion font-semibold'}>
                练习 {practiceStats.correct}/{practiceStats.total} 正确
              </span>
              <span className="text-ink-faint flex items-center gap-1">
                <Clock size={11} /> 均速 {formatPracticeTime(Math.round(practiceStats.avgMs))}/题
              </span>
            </p>
          )}
        </div>
      </section>

      <OriginalImage id={mistake.originalId} more={mistake.extraOriginalIds} />
      {insight && <div className="border-l-2 border-indigoSeal pl-3 text-xs space-y-1 leading-relaxed">
        <strong>AI 初步归因 · {insight.tag}</strong>
        <p>{insight.cause}</p>
        <p className="text-pine">{insight.action}</p>
      </div>}
      {/* 题目内容 */}
      <section className="pb-5 border-b border-rule">
        <div className="flex items-baseline justify-between mb-2.5">
          <h3 className="font-serif-cn text-sm font-bold text-ink tracking-[0.06em]">题目原文</h3>
          {localStem && !editingStem && (
            <button onClick={() => setEditingStem(true)} className="text-[11px] text-ink-faint hover:text-ink">
              点击编辑
            </button>
          )}
        </div>
        <div className="mb-4">
          {editingStem || !localStem ? (
            <textarea value={localStem} rows={2}
              ref={el => { if (el) requestAnimationFrame(() => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px' }) }}
              onInput={e => { setStemDraft(e.currentTarget.value); e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = e.currentTarget.scrollHeight + 'px' }}
              onBlur={() => { if (!isDirty) setEditingStem(false) }}
              onFocus={() => setEditingStem(true)}
              placeholder="点击输入题目原文..."
              className="w-full px-3 py-2.5 rounded-lg border border-rule text-sm text-ink focus:outline-none focus:border-ink bg-paper-card resize-none overflow-hidden font-serif-cn leading-[1.8]" />
          ) : (
            <div
              className="cursor-pointer hover:bg-paper-deep/50 rounded-md p-1.5 -m-1.5 transition-colors"
              onClick={() => setEditingStem(true)}
            >
              <QuestionStemView stem={localStem} />
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] text-ink-muted block mb-1">正确答案</label>
            <input value={localCorrect}
              onChange={e => setCorrectDraft(e.target.value.toUpperCase())}
              placeholder="如：C"
              className="w-full px-2.5 py-1.5 rounded-md border border-rule bg-paper-card text-sm font-bold text-pine focus:outline-none focus:border-pine" />
            <div className="flex gap-1 mt-1.5 flex-wrap">
              {['A','B','C','D','E','对','错'].map(ch => (
                <button key={ch} onClick={() => setCorrectDraft(ch)}
                  className={cn('px-1.5 py-0.5 rounded text-[10px] border transition-colors',
                    localCorrect === ch ? 'bg-pine text-paper border-pine font-semibold' : 'bg-paper-card text-ink-muted border-rule')}>{ch}</button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-[11px] text-ink-muted block mb-1">我的答案</label>
            <input value={localMy}
              onChange={e => setMyDraft(e.target.value.toUpperCase())}
              placeholder="如：B"
              className="w-full px-2.5 py-1.5 rounded-md border border-rule bg-paper-card text-sm font-bold text-vermilion focus:outline-none focus:border-vermilion" />
            <div className="flex gap-1 mt-1.5 flex-wrap">
              {['A','B','C','D','E','对','错'].map(ch => (
                <button key={ch} onClick={() => setMyDraft(ch)}
                  className={cn('px-1.5 py-0.5 rounded text-[10px] border transition-colors',
                    localMy === ch ? 'bg-vermilion text-paper border-vermilion font-semibold' : 'bg-paper-card text-ink-muted border-rule')}>{ch}</button>
              ))}
            </div>
          </div>
        </div>
        {isDirty && mistake.quickDiagnosis && (stemDraft !== null || correctDraft !== null || myDraft !== null) && (
          <p className="text-xs text-ochre mt-3">更改题干或答案后，旧诊断会随保存清除。</p>
        )}
        {isDirty && (
          <button onClick={handleSave} disabled={saving || diagnosing}
            className="mt-3 w-full py-2.5 rounded-lg text-xs font-semibold text-paper bg-ink active:scale-[0.98] flex items-center justify-center gap-1.5">
            <Save size={14} /> {saving ? '保存中...' : '保存题目修改'}
          </button>
        )}
      </section>

      {/* AI 批注诊断 */}
      <section className="pb-5 border-b border-rule">
        {hasAiAnalysis && (
          <>
            <button onClick={() => setExpandAi(!expandAi)}
              className="w-full flex items-center justify-between mb-2">
              <h3 className="font-serif-cn text-sm font-bold text-ink tracking-[0.06em]">AI 批注诊断</h3>
              {expandAi ? <ChevronUp size={16} className="text-ink-faint" /> : <ChevronDown size={16} className="text-ink-faint" />}
            </button>
            {expandAi && (
              <div className="mt-2 space-y-3.5">
                {/* 多诊断切换 */}
                {diagResults.length > 0 && (
                  <div className="flex gap-1.5 flex-wrap">
                    {diagResults.map((d, i) => {
                      const time = d.analyzedAt ? new Date(d.analyzedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : ''
                      return (
                        <button key={i} onClick={() => selectDiagnosis(i)}
                          className={cn('text-xs px-2.5 py-1 rounded-md border flex items-center gap-1 tabular',
                            i === selectedDiag
                              ? 'bg-ink text-paper border-ink font-medium'
                              : 'bg-paper-card text-ink-muted border-rule')}>
                          #{i + 1} {time}
                          {i === selectedDiag && <span className="text-[10px] opacity-75">当前</span>}
                        </button>
                      )
                    })}
                  </div>
                )}
                {diagResults[selectedDiag] && (
                  <>
                    {(diagResults[selectedDiag].difficulty || diagResults[selectedDiag].examPoint) && (
                      <div className="bg-paper-card border border-rule rounded-lg p-3 space-y-1.5">
                        {diagResults[selectedDiag].difficulty && (
                          <div className="flex items-start gap-2">
                            <span className="text-[11px] text-ink-faint shrink-0 w-9">难度</span>
                            <p className="text-xs text-ink">{diagResults[selectedDiag].difficulty}</p>
                          </div>
                        )}
                        {diagResults[selectedDiag].examPoint && (
                          <div className="flex items-start gap-2">
                            <span className="text-[11px] text-ink-faint shrink-0 w-9">考点</span>
                            <p className="text-xs text-ink">{diagResults[selectedDiag].examPoint}</p>
                          </div>
                        )}
                        {diagResults[selectedDiag].keyDifferentiator && (
                          <div className="flex items-start gap-2">
                            <span className="text-[11px] text-vermilion font-medium shrink-0 w-9">关键</span>
                            <p className="text-xs text-ink font-medium">{diagResults[selectedDiag].keyDifferentiator}</p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* 首次分析（AI 做错时展示） */}
                    {diagResults[selectedDiag].step1Solution && (
                      <>
                        <div className="pl-3.5 border-l-[2.5px] border-vermilion space-y-1.5 py-0.5">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-vermilion">首次推演（AI 初答有误）</span>
                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-vermilion/10 text-vermilion font-semibold">
                              初答 {diagResults[selectedDiag].step1AiAnswer || '?'}
                            </span>
                          </div>
                          {diagResults[selectedDiag].solution && (
                            <p className="text-xs text-ink-muted whitespace-pre-wrap leading-relaxed">{diagResults[selectedDiag].solution}</p>
                          )}
                          {diagResults[selectedDiag].traps && (
                            <p className="text-xs text-ink-muted"><strong className="text-ink">陷阱：</strong>{diagResults[selectedDiag].traps}</p>
                          )}
                          {diagResults[selectedDiag].rootCause && (
                            <p className="text-xs text-ink-muted"><strong className="text-ink">错因：</strong>{diagResults[selectedDiag].rootCause}</p>
                          )}
                          {diagResults[selectedDiag].fix && (
                            <p className="text-xs text-ink-muted"><strong className="text-ink">方法：</strong>{diagResults[selectedDiag].fix}</p>
                          )}
                        </div>
                        {!diagResults.some(d => !d.step1Solution && d.aiCorrect) && (
                          <button
                            onClick={handleStep1b}
                            disabled={diagnosing}
                            className="w-full py-2 rounded-lg border border-vermilion/40 bg-vermilion/5 text-xs font-semibold text-vermilion disabled:opacity-50"
                          >
                            {diagnosing ? <RefreshCw size={12} className="inline animate-spin mr-1" /> : null}
                            按正确答案重新推演
                          </button>
                        )}
                      </>
                    )}

                    {/* 纠正后分析 / AI 做对时的分析 */}
                    {!diagResults[selectedDiag].step1Solution && (
                      <div className="pl-3.5 border-l-[2.5px] border-indigoSeal space-y-3 py-0.5">
                        <div className="flex items-center gap-2">
                          <span className={cn('text-xs px-2 py-0.5 rounded font-semibold',
                            mistake.correctAnswer && diagResults[selectedDiag].aiAnswer === mistake.correctAnswer.trim()
                              ? 'bg-pine/10 text-pine' : 'bg-vermilion/10 text-vermilion')}>
                            AI 答案：{diagResults[selectedDiag].aiAnswer}
                            {mistake.correctAnswer && diagResults[selectedDiag].aiAnswer === mistake.correctAnswer.trim() ? '（与标准一致）' : '（与标准不符）'}
                          </span>
                        </div>
                        {diagResults[selectedDiag].solution && (
                          <div>
                            <p className="text-[11px] font-bold text-indigoSeal tracking-[0.04em] mb-1">逐项解析</p>
                            <p className="text-[13px] text-ink whitespace-pre-wrap leading-[1.75]">{diagResults[selectedDiag].solution}</p>
                          </div>
                        )}
                        {diagResults[selectedDiag].traps && (
                          <div>
                            <p className="text-[11px] font-bold text-vermilion tracking-[0.04em] mb-1">命题陷阱</p>
                            <p className="text-[13px] text-ink leading-relaxed">{diagResults[selectedDiag].traps}</p>
                          </div>
                        )}
                        {diagResults[selectedDiag].rootCause && (
                          <div>
                            <p className="text-[11px] font-bold text-vermilion tracking-[0.04em] mb-1">错因归结</p>
                            <p className="text-[13px] text-ink leading-relaxed">{diagResults[selectedDiag].rootCause}</p>
                          </div>
                        )}
                        {diagResults[selectedDiag].fix && (
                          <div>
                            <p className="text-[11px] font-bold text-pine tracking-[0.04em] mb-1">改进动作</p>
                            <p className="text-[13px] text-ink leading-relaxed">{diagResults[selectedDiag].fix}</p>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
                <p className="text-[10px] text-ink-faint">此分析由 AI 生成，仅供参考</p>
                {hasAiAnalysis && (
                  <button type="button" onClick={async () => {
                    const current = diagResults[selectedDiag]
                    if (!current) return
                    try {
                      await update(mistake.id, { quickDiagnosis: current })
                      const saved = await mistakeRepository.getById(mistake.id)
                      if (saved?.quickDiagnosis) {
                        setSavedMsg('诊断已保存')
                      } else {
                        setSavedMsg('保存验证失败')
                      }
                    } catch {
                      setSavedMsg('保存失败')
                    }
                    setTimeout(() => setSavedMsg(''), 3000)
                  }}
                    className="w-full py-2 rounded-lg border border-rule text-xs text-ink font-medium bg-paper-card active:bg-paper-deep">
                    固化当前诊断结果
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {/* 诊断触发区 */}
        <div className={hasAiAnalysis ? 'mt-4 pt-4 border-t border-dashed border-rule' : ''}>
          {!hasAiAnalysis && (
            <h3 className="font-serif-cn text-sm font-bold text-ink tracking-[0.06em] mb-2.5">AI 批注诊断</h3>
          )}
          {!mistake.questionStem ? (
            <p className="text-xs text-ink-faint text-center py-2">缺少题目原文，补录后即可调用 AI 诊断</p>
          ) : (
            <div className="space-y-2.5">
              <div className="flex gap-1.5">
                {[
                  { k: 'compact', label: '精炼' },
                  { k: 'detailed', label: '详细' },
                  { k: 'free', label: '自由' },
                ].map(s => (
                  <button key={s.k} onClick={() => { setDiagStyle(s.k); localStorage.setItem('diag_style', s.k) }}
                    className={cn('flex-1 py-1.5 rounded-md text-xs border transition-colors',
                      diagStyle === s.k ? 'bg-ink text-paper border-ink font-medium' : 'bg-paper-card text-ink-muted border-rule')}>
                    {s.label}
                  </button>
                ))}
              </div>
              <button onClick={handleDiagnose} disabled={diagnosing}
                className="w-full py-2.5 rounded-lg bg-indigoSeal text-paper text-xs font-semibold tracking-[0.04em] disabled:opacity-50">
                {diagnosing ? <RefreshCw size={13} className="inline animate-spin mr-1.5" /> : null}
                {diagnosing ? '正在推演分析...' : (hasAiAnalysis ? '重新 AI 诊断' : 'AI 诊断这道题')}
              </button>
            </div>
          )}
          {diagError && <p className="text-xs text-vermilion mt-2">{diagError}</p>}
        </div>
      </section>

      {/* 改进追踪 */}
      <section className="pb-5 border-b border-rule">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-serif-cn text-sm font-bold text-ink tracking-[0.06em] flex items-center gap-1.5">
            <Lightbulb size={14} className="text-ochre" /> 改进追踪
          </h3>
          <button
            onClick={() => setShowAddAttempt(!showAddAttempt)}
            className="flex items-center gap-1 text-xs font-medium text-indigoSeal"
          >
            <PlusCircle size={13} /> 记录尝试
          </button>
        </div>

        {attempts.length > 0 ? (
          <div className="divide-y divide-rule">
            {attempts.map((a, i) => (
              <div key={i} className="flex items-start gap-3 py-2.5">
                <span className={cn(
                  'text-[11px] px-2 py-0.5 rounded font-medium shrink-0 mt-0.5',
                  a.result === 'helped' ? 'bg-pine/10 text-pine' :
                  a.result === 'no_effect' ? 'bg-vermilion/10 text-vermilion' :
                  'bg-paper-deep text-ink-muted'
                )}>
                  {IMPROVEMENT_RESULT_LABELS[a.result]}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-ink leading-relaxed">{a.method}</p>
                  {a.notes && <p className="text-[11px] text-ink-muted mt-0.5">{a.notes}</p>}
                  <p className="text-[10px] text-ink-faint mt-1 tabular">{formatDate(a.attemptedAt)}</p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-ink-faint py-2">
            暂无改进记录，点击「记录尝试」追踪提分方法是否有效
          </p>
        )}

        {showAddAttempt && (
          <div className="mt-3 pt-3 border-t border-dashed border-rule space-y-3 animate-fade-in">
            <div>
              <label className="text-xs font-medium text-ink-muted mb-1 block">改进方法</label>
              <input
                type="text"
                value={attemptMethod}
                onChange={e => setAttemptMethod(e.target.value)}
                placeholder="例如：先标语境褒贬、把「至少」转为「1-都不」"
                className="w-full px-3 py-2 rounded-md border border-rule bg-paper-card text-xs text-ink focus:outline-none focus:border-ink"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-ink-muted mb-1 block">实际效果</label>
              <div className="flex gap-2">
                {IMPROVEMENT_RESULTS.map(r => (
                  <button
                    key={r}
                    onClick={() => setAttemptResult(r)}
                    className={cn(
                      'px-3 py-1.5 rounded-md text-xs font-medium border transition-colors',
                      attemptResult === r
                        ? r === 'helped' ? 'bg-pine text-paper border-pine' :
                          r === 'no_effect' ? 'bg-vermilion text-paper border-vermilion' :
                          'bg-ink text-paper border-ink'
                        : 'bg-paper-card text-ink-muted border-rule'
                    )}
                  >
                    {IMPROVEMENT_RESULT_LABELS[r]}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-xs font-medium text-ink-muted mb-1 block">备注（可选）</label>
              <input
                type="text"
                value={attemptNotes}
                onChange={e => setAttemptNotes(e.target.value)}
                placeholder="补充说明..."
                className="w-full px-3 py-2 rounded-md border border-rule bg-paper-card text-xs text-ink focus:outline-none focus:border-ink"
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleAddAttempt}
                disabled={!attemptMethod.trim()}
                className={cn(
                  'flex-1 py-2 rounded-lg text-xs font-semibold text-paper',
                  attemptMethod.trim() ? 'bg-ink' : 'bg-rule text-ink-faint'
                )}
              >
                保存记录
              </button>
              <button
                onClick={() => setShowAddAttempt(false)}
                className="px-4 py-2 rounded-lg text-xs text-ink-muted border border-rule bg-paper-card"
              >
                取消
              </button>
            </div>
          </div>
        )}
      </section>

      {mistake.bankId && <div className="bk"><AttemptHistory qid={mistake.bankId}/></div>}
      {/* 手记 */}
      <section className="pb-5 border-b border-rule">
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-serif-cn text-sm font-bold text-ink tracking-[0.06em]">个人手记</h3>
          <span className="text-[11px] text-ink-faint">
            {notesSaving ? '保存中...' : notesSaved ? '已自动保存' : notesDirty ? '编辑中' : '失焦自动保存'}
          </span>
        </div>
        <div className="bk"><VoiceButton label="口述手记" append={text=>{
          setNotesDraft([localNotes,text].filter(Boolean).join('\n'));setNotesSaved(false)
        }}/>
        {notesDirty && <button className="bk-link" onClick={saveNotes} disabled={notesSaving}>保存手记</button>}</div>
        <textarea
          value={localNotes}
          onChange={e => { setNotesDraft(e.target.value); setNotesSaved(false) }}
          onBlur={saveNotes}
          placeholder="记录解题心得、易错关键词、记忆口诀..."
          rows={3}
          className="w-full text-sm text-ink bg-paper-card rounded-lg px-3 py-2.5 border border-rule focus:outline-none focus:border-ink placeholder:text-ink-faint resize-none leading-relaxed"
        />
      </section>

      {/* 底部操作按钮 */}
      <div className="flex gap-2">
        <button
          onClick={() => mistake.mastered ? unmarkMastered(mistake.id) : markMastered(mistake.id)}
          className={cn(
            'flex-1 py-2.5 rounded-lg font-semibold text-xs flex items-center justify-center gap-1.5 border transition-colors',
            mistake.mastered
              ? 'bg-paper-card border-rule text-ink-muted'
              : 'bg-pine text-paper border-pine'
          )}
        >
          {mistake.mastered ? (
            <><RotateCcw size={14} /> 取消掌握</>
          ) : (
            <><CheckCircle2 size={14} /> 标记已掌握</>
          )}
        </button>
        <button
          onClick={async () => { await mistakeRepository.toggleStar(mistake.id) }}
          className={cn(
            'py-2.5 px-4 rounded-lg font-medium text-xs border flex items-center gap-1.5 transition-colors',
            mistake.starred
              ? 'bg-ochre/10 border-ochre/40 text-ochre'
              : 'bg-paper-card border-rule text-ink-muted'
          )}
        >
          <Star size={14} fill={mistake.starred ? 'currentColor' : 'none'} />
          {mistake.starred ? '已收藏' : '收藏'}
        </button>
        <button
          onClick={handleDelete}
          className="py-2.5 px-4 rounded-lg font-medium text-xs border border-vermilion/30 bg-vermilion/5 text-vermilion hover:bg-vermilion/10 transition-colors flex items-center gap-1.5"
        >
          <Trash2 size={14} /> 删除
        </button>
      </div>

      {/* 浮动 toast */}
      {savedMsg && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-20 z-50 bg-ink text-paper px-5 py-2.5 rounded-lg text-xs font-medium shadow-lg animate-fade-in">
          {savedMsg}
        </div>
      )}
    </div>
  )
}
