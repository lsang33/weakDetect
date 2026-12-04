import { useState, useRef, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Save, Camera, Edit3, RefreshCw, Brain, ChevronUp, ChevronDown } from 'lucide-react'
import { useMistakeActions, useKnowledgePoints, useSubCategories } from '../hooks/useMistakes'
import {
  ExamModule, ErrorType, EntryType, QuestionType, JudgmentSubType,
  MODULE_LABELS, ERROR_TYPE_LABELS, JUDGMENT_SUB_LABELS,
  MODULE_COLORS, ERROR_TYPE_COLORS,
  QUESTION_TYPE_LABELS,
  ALL_JUDGMENT_SUB_TYPES,
} from '../lib/constants'
import { cn } from '../lib/cn'
import { CameraCapture } from '../components/CameraCapture'
import { BatchConfirm } from '../components/BatchConfirm'
import type { CreateMistakeInput } from '../models/mistake'
import type { Difficulty } from '../models/exam'
import type { OcrResult } from '../services/ocrService'
import { diagnoseMistake as qwenDiagnose, type DiagnosisResult } from '../services/diagnoseService'
import { deepseekDiagnose, getDsModelName } from '../services/deepseekService'
import { MODULE_LABELS as ML } from '../lib/constants'

/** 把 OCR 返回的模块中文名映射到枚举 */
function mapModule(ocrModule: string): ExamModule {
  const m = ocrModule.trim()
  if (m.includes('言语')) return ExamModule.VERBAL
  if (m.includes('数量')) return ExamModule.QUANTITATIVE
  if (m.includes('判断')) return ExamModule.JUDGMENT
  if (m.includes('资料')) return ExamModule.DATA_ANALYSIS
  if (m.includes('常识')) return ExamModule.COMMON_KNOWLEDGE
  if (m.includes('政治')) return ExamModule.POLITICAL
  return ExamModule.JUDGMENT
}

/** 从资料分析题干中提取前置材料（截去末尾小题与选项） */
function extractMaterialPrefix(stem: string): string {
  const lines = stem.split('\n')
  // 找到第一个选项行（A. / A、 / (A)）
  const optIdx = lines.findIndex(l => /^\s*(\(?A[.)、）])/.test(l))
  if (optIdx <= 1) return stem.trim()
  // 选项前一行或前两行通常是小题提问，向前跳过空行与紧邻的小题句
  let cut = optIdx - 1
  while (cut > 0 && lines[cut].trim() === '') cut--
  // 跳过小题本身（非表格行、非材料开头，且带问号或题号）
  if (cut > 0 && !lines[cut].trim().startsWith('|')) {
    cut--
    while (cut > 0 && lines[cut].trim() === '') cut--
  }
  const kept = lines.slice(0, cut + 1).join('\n').trim()
  return kept.length >= 20 ? kept : stem.trim()
}

/** 把 OCR 返回的难度映射到 1-5 */
function mapDifficulty(d: unknown): Difficulty {
  const n = Number(d)
  if (n >= 1 && n <= 5) return n as Difficulty
  return 3
}

const ANSWER_CHIPS = ['A', 'B', 'C', 'D', 'E', '对', '错']

function QuickChips({ onPick, selected, color }: { onPick: (v: string) => void; selected: string; color: 'green' | 'red' }) {
  const activeClass = color === 'green' ? 'bg-pine text-paper border-pine' : 'bg-vermilion text-paper border-vermilion'
  return (
    <div className="flex gap-1 flex-wrap">
      {ANSWER_CHIPS.map(ch => (
        <button
          key={ch}
          onClick={() => onPick(selected === ch ? '' : ch)}
          className={`px-2 py-1 rounded-md text-xs font-medium border transition-colors ${
            selected === ch ? activeClass : 'bg-paper-card text-ink-muted border-rule active:bg-paper-deep'
          }`}
        >
          {ch}
        </button>
      ))}
    </div>
  )
}

const ALL_MODULES = Object.values(ExamModule) as ExamModule[]
const ALL_ERROR_TYPES = Object.values(ErrorType) as ErrorType[]
const ALL_JUDGMENT_SUB = ALL_JUDGMENT_SUB_TYPES as JudgmentSubType[]

export function MistakeLogPage() {
  const navigate = useNavigate()
  const { create } = useMistakeActions()
  const existingKPs = useKnowledgePoints()
  const existingSubs = useSubCategories()

  const [entryType, setEntryType] = useState<EntryType>(EntryType.MANUAL)
  const [questionType, setQuestionType] = useState<QuestionType>(QuestionType.MISTAKE)
  const [module, setModule] = useState<ExamModule | null>(null)
  const [subCategory, setSubCategory] = useState('')
  const [judgmentSubType, setJudgmentSubType] = useState<JudgmentSubType | undefined>()
  const [errorType, setErrorType] = useState<ErrorType>(ErrorType.KNOWLEDGE_GAP)
  const [source, setSource] = useState('')
  const [knowledgePoint, setKnowledgePoint] = useState('')
  const [questionStem, setQuestionStem] = useState('')
  const [correctAnswer, setCorrectAnswer] = useState('')
  const [myAnswer, setMyAnswer] = useState('')
  const stemRef = useRef<HTMLTextAreaElement>(null)

  const autoResize = useCallback(() => {
    const el = stemRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [])

  useEffect(() => { autoResize() }, [questionStem, autoResize])
  const [difficulty, setDifficulty] = useState<Difficulty>(3)
  const [notes, setNotes] = useState('')
  const [showMore, setShowMore] = useState(false)
  const [saving, setSaving] = useState(false)
  const [diagnoses, setDiagnoses] = useState<DiagnosisResult[]>([])
  const [selectedDiag, setSelectedDiag] = useState(0)
  const [expandedDiags, setExpandedDiags] = useState<Set<number>>(new Set([0]))
  const [diagStyle, setDiagStyle] = useState(localStorage.getItem('diag_style') || 'compact')
  const [diagnosing, setDiagnosing] = useState(false)
  const [batchMode, setBatchMode] = useState(false)
  const [batchResults, setBatchResults] = useState<OcrResult[] | null>(null)
  const [batchFailedCount, setBatchFailedCount] = useState(0)
  const [pastedFile, setPastedFile] = useState<File | null>(null)
  const [retainToast, setRetainToast] = useState('')
  const retainedMaterialRef = useRef<string | null>(null)
  const [diagError, setDiagError] = useState('')
  // 调试日志
  const [debugLogs, setDebugLogs] = useState<{ time: string; msg: string; type: 'info' | 'error' | 'success' }[]>([])
  const [showDebug, setShowDebug] = useState(false)

  // 全局监听剪贴板粘贴图片（不影响正常文本粘贴）
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const items = e.clipboardData?.items
      if (!items) return
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) {
            e.preventDefault()
            setBatchResults(null)
            setEntryType(EntryType.PHOTO)
            setPastedFile(file)
            return
          }
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  function addLog(msg: string, type: 'info' | 'error' | 'success' = 'info') {
    const time = new Date().toLocaleTimeString('zh-CN')
    setDebugLogs(prev => [...prev.slice(-19), { time, msg, type }])
  }

  function toggleExpand(i: number) {
    setExpandedDiags(prev => {
      const next = new Set(prev)
      if (next.has(i)) next.delete(i); else next.add(i)
      return next
    })
  }

  /** OCR 识别完成后自动填表 */
  function handleOcrResult(result: OcrResult) {
    setEntryType(EntryType.PHOTO)
    const retained = retainedMaterialRef.current
    if (retained) {
      const newStem = (result.questionStem || '').trim()
      setQuestionStem(newStem && !newStem.includes(retained.slice(0, 20)) ? `${retained}\n\n${newStem}` : (newStem || retained))
      retainedMaterialRef.current = null
    } else {
      setModule(mapModule(result.module))
      setQuestionStem(result.questionStem || '')
    }
    setKnowledgePoint(result.knowledgePoint || '')
    setSubCategory(result.subCategory || '')
    setCorrectAnswer(result.correctAnswer || '')
    setDifficulty(mapDifficulty(result.difficulty))
    if (result.errorType) {
      const et = Object.values(ErrorType).find(
        e => ERROR_TYPE_LABELS[e] === result.errorType || e === result.errorType
      )
      if (et) setErrorType(et)
    }
    if (result.judgmentSubType) {
      const jst = Object.values(JudgmentSubType).find(
        j => JUDGMENT_SUB_LABELS[j] === result.judgmentSubType || j === result.judgmentSubType
      )
      if (jst) setJudgmentSubType(jst)
    }
  }

  const [showKPSuggestions, setShowKPSuggestions] = useState(false)
  const [showSubSuggestions, setShowSubSuggestions] = useState(false)

  const kpSuggestions = existingKPs.filter(kp =>
    kp.toLowerCase().includes(knowledgePoint.toLowerCase()) && kp !== knowledgePoint
  ).slice(0, 5)

  const subSuggestions = existingSubs.filter(sub =>
    sub.toLowerCase().includes(subCategory.toLowerCase()) && sub !== subCategory
  ).slice(0, 5)

  const isValid = module

  async function handleSubmit(keepMaterial = false) {
    if (!isValid || !module || !errorType) return
    setSaving(true)

    const input: CreateMistakeInput = {
      entryType,
      questionType,
      module,
      subCategory: subCategory.trim(),
      judgmentSubType: module === ExamModule.JUDGMENT ? judgmentSubType : undefined,
      errorType,
      source: source.trim() || undefined,
      knowledgePoint: knowledgePoint.trim(),
      questionStem: questionStem.trim() || undefined,
      correctAnswer: correctAnswer.trim() || undefined,
      myAnswer: myAnswer.trim() || undefined,
      notes: notes.trim() || undefined,
      difficulty,
      quickDiagnosis: diagnoses.length > 0 ? {
        aiAnswer: diagnoses[selectedDiag].aiAnswer,
        aiCorrect: diagnoses[selectedDiag].aiCorrect,
        difficulty: diagnoses[selectedDiag].difficulty,
        examPoint: diagnoses[selectedDiag].examPoint,
        keyDifferentiator: diagnoses[selectedDiag].keyDifferentiator,
        solution: diagnoses[selectedDiag].solution,
        traps: diagnoses[selectedDiag].traps,
        userErrorStep: diagnoses[selectedDiag].userErrorStep,
        rootCause: diagnoses[selectedDiag].rootCause,
        fix: diagnoses[selectedDiag].fix,
        analyzedAt: new Date(),
      } : undefined,
    }

    await create(input)
    setSaving(false)

    if (keepMaterial) {
      const material = extractMaterialPrefix(questionStem)
      retainedMaterialRef.current = material
      setQuestionStem(material + '\n\n')
      setCorrectAnswer('')
      setMyAnswer('')
      setKnowledgePoint('')
      setSubCategory('')
      setNotes('')
      setDiagnoses([])
      setSelectedDiag(0)
      setDiagError('')
      setRetainToast('已收录！材料已保留，请继续录入下一道小题')
      setTimeout(() => setRetainToast(''), 3000)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } else {
      retainedMaterialRef.current = null
      navigate('/', { state: { saved: true } })
    }
  }

  return (
    <div className="animate-fade-in space-y-5 pb-4">
      {/* 返回按钮 */}
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-1 text-xs text-ink-muted hover:text-ink transition-colors"
      >
        <ArrowLeft size={15} /> 返回
      </button>

      {/* 录入方式 + 题目类型 同行 */}
      <div className="space-y-2.5 pb-4 border-b border-rule">
        <div className="flex gap-2">
          <button
            onClick={() => setEntryType(EntryType.MANUAL)}
            className={cn(
              'flex-1 py-2 rounded-lg text-xs font-semibold border transition-colors flex items-center justify-center gap-1.5',
              entryType === EntryType.MANUAL
                ? 'bg-ink text-paper border-ink'
                : 'bg-paper-card text-ink-muted border-rule'
            )}
          >
            <Edit3 size={14} /> 手动录入
          </button>
          <button
            onClick={() => setEntryType(EntryType.PHOTO)}
            className={cn(
              'flex-1 py-2 rounded-lg text-xs font-semibold border transition-colors flex items-center justify-center gap-1.5',
              entryType === EntryType.PHOTO
                ? 'bg-ink text-paper border-ink'
                : 'bg-paper-card text-ink-muted border-rule'
            )}
          >
            <Camera size={14} /> 拍照识题
          </button>
          <button
            onClick={() => setQuestionType(questionType === QuestionType.MISTAKE ? QuestionType.DOUBTFUL : QuestionType.MISTAKE)}
            className={cn(
              'shrink-0 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors',
              questionType === QuestionType.MISTAKE
                ? 'bg-vermilion/10 text-vermilion border-vermilion/40'
                : 'bg-ochre/10 text-ochre border-ochre/40'
            )}
          >
            {questionType === QuestionType.MISTAKE ? '错题' : '存疑'}
          </button>
        </div>
        {entryType === EntryType.PHOTO && !batchResults && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs text-ink-faint">
              <button onClick={() => setBatchMode(false)}
                className={cn('px-2.5 py-1 rounded-md text-[11px] border', !batchMode ? 'bg-ink text-paper border-ink font-medium' : 'bg-paper-card text-ink-muted border-rule')}>单题模式</button>
              <button onClick={() => setBatchMode(true)}
                className={cn('px-2.5 py-1 rounded-md text-[11px] border', batchMode ? 'bg-ink text-paper border-ink font-medium' : 'bg-paper-card text-ink-muted border-rule')}>多题模式</button>
              {batchMode && <span className="text-ochre text-[11px]">一次提取图中全部题目</span>}
            </div>
            <CameraCapture
              onResult={handleOcrResult}
              batchMode={batchMode}
              onBatchResult={(res, failed = 0) => { setBatchResults(res); setBatchFailedCount(failed) }}
              pastedFile={pastedFile}
              onPastedFileConsumed={() => setPastedFile(null)}
            />
          </div>
        )}
        {batchResults && (
          <BatchConfirm
            results={batchResults}
            failedCount={batchFailedCount}
            onBack={() => { setBatchResults(null); setBatchFailedCount(0) }}
          />
        )}
      </div>

      {/* 模块选择 */}
      <div>
        <label className="block font-serif-cn text-xs font-bold text-ink tracking-[0.06em] mb-2">
          所属科目 <span className="font-sans text-[10px] text-ink-faint font-normal ml-1">拍照自动识别</span>
        </label>
        <div className="grid grid-cols-3 gap-1.5">
          {ALL_MODULES.map(m => (
            <button
              key={m}
              onClick={() => setModule(m)}
              className={cn(
                'px-1.5 py-2 rounded-md text-xs font-medium border transition-colors truncate',
                module === m
                  ? 'text-paper border-transparent'
                  : 'bg-paper-card text-ink-muted border-rule hover:border-ink-faint'
              )}
              style={module === m ? { backgroundColor: MODULE_COLORS[m] } : undefined}
            >
              {MODULE_LABELS[m]}
            </button>
          ))}
        </div>
      </div>

      {/* 判断推理子类型 */}
      {module === ExamModule.JUDGMENT && (
        <div>
          <label className="block font-serif-cn text-xs font-bold text-ink tracking-[0.06em] mb-2">判断推理子类型</label>
          <div className="flex flex-wrap gap-1.5">
            {ALL_JUDGMENT_SUB.map(sub => (
              <button
                key={sub}
                onClick={() => setJudgmentSubType(sub === judgmentSubType ? undefined : sub)}
                className={cn(
                  'px-3 py-1.5 rounded-md text-xs font-medium border transition-colors',
                  judgmentSubType === sub
                    ? 'text-paper border-transparent'
                    : 'bg-paper-card text-ink-muted border-rule'
                )}
                style={judgmentSubType === sub ? { backgroundColor: MODULE_COLORS[ExamModule.JUDGMENT] } : undefined}
              >
                {JUDGMENT_SUB_LABELS[sub]}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 错误类型 */}
      <div>
        <label className="block font-serif-cn text-xs font-bold text-ink tracking-[0.06em] mb-2">错误类型</label>
        <div className="grid grid-cols-4 gap-1.5">
          {ALL_ERROR_TYPES.map(et => (
            <button
              key={et}
              onClick={() => setErrorType(et)}
              className={cn(
                'px-1 py-1.5 rounded-md text-xs font-medium border transition-colors truncate',
                errorType === et
                  ? 'text-paper border-transparent'
                  : 'bg-paper-card text-ink-muted border-rule'
              )}
              style={errorType === et ? { backgroundColor: ERROR_TYPE_COLORS[et] } : undefined}
            >
              {ERROR_TYPE_LABELS[et]}
            </button>
          ))}
        </div>
      </div>

      {/* 知识点 + 细分考点 并排 */}
      <div className="grid grid-cols-2 gap-3">
        <div className="relative">
          <label className="block text-xs font-medium text-ink-muted mb-1">知识点 <span className="text-[10px] text-ink-faint">AI可填充</span></label>
          <input
            type="text"
            value={knowledgePoint}
            onChange={e => { setKnowledgePoint(e.target.value); setShowKPSuggestions(true) }}
            onFocus={() => setShowKPSuggestions(true)}
            onBlur={() => setTimeout(() => setShowKPSuggestions(false), 200)}
            placeholder="例如：排列组合"
            className="w-full px-3 py-2 rounded-md border border-rule text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-ink bg-paper-card"
          />
          {showKPSuggestions && kpSuggestions.length > 0 && (
            <div className="absolute top-full left-0 right-0 mt-1 bg-paper-card border border-rule rounded-md shadow-lg z-10">
              {kpSuggestions.map(kp => (
                <button
                  key={kp}
                  onMouseDown={() => { setKnowledgePoint(kp); setShowKPSuggestions(false) }}
                  className="block w-full text-left px-3 py-2 text-xs text-ink hover:bg-paper-deep first:rounded-t-md last:rounded-b-md"
                >
                  {kp}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="relative">
          <label className="block text-xs font-medium text-ink-muted mb-1">细分考点 <span className="text-[10px] text-ink-faint">AI可填充</span></label>
          <input
            type="text"
            value={subCategory}
            onChange={e => { setSubCategory(e.target.value); setShowSubSuggestions(true) }}
            onFocus={() => setShowSubSuggestions(true)}
            onBlur={() => setTimeout(() => setShowSubSuggestions(false), 200)}
            placeholder="例如：主旨概括题"
            className="w-full px-3 py-2 rounded-md border border-rule text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-ink bg-paper-card"
          />
          {showSubSuggestions && subSuggestions.length > 0 && (
            <div className="absolute top-full left-0 right-0 mt-1 bg-paper-card border border-rule rounded-md shadow-lg z-10">
              {subSuggestions.map(sub => (
                <button
                  key={sub}
                  onMouseDown={() => { setSubCategory(sub); setShowSubSuggestions(false) }}
                  className="block w-full text-left px-3 py-2 text-xs text-ink hover:bg-paper-deep first:rounded-t-md last:rounded-b-md"
                >
                  {sub}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 题目原文 + 答案 */}
      <div className="bg-paper-card rounded-lg p-4 border border-rule space-y-3">
        <p className="text-[11px] text-indigoSeal font-medium">
          填入题目原文与答案后，即可调用 AI 逐项解析与归因
        </p>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-ink-muted mb-1">题目原文</label>
            <textarea
              ref={stemRef}
              value={questionStem}
              onChange={e => { setQuestionStem(e.target.value); autoResize() }}
              placeholder="拍照后自动填充，也可手动粘贴题目原文"
              rows={3}
              className="w-full px-3 py-2 rounded-md border border-rule text-sm text-ink font-serif-cn leading-[1.8] placeholder:font-sans placeholder:text-ink-faint focus:outline-none focus:border-ink bg-paper resize-none overflow-hidden"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-ink-muted">正确答案</label>
              <input
                type="text"
                value={correctAnswer}
                onChange={e => setCorrectAnswer(e.target.value)}
                placeholder="例如：B"
                className="w-full px-3 py-1.5 rounded-md border border-rule text-sm font-bold text-pine focus:outline-none focus:border-pine bg-paper"
              />
              <QuickChips onPick={setCorrectAnswer} selected={correctAnswer} color="green" />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-ink-muted">我的答案</label>
              <input
                type="text"
                value={myAnswer}
                onChange={e => setMyAnswer(e.target.value)}
                placeholder="例如：C"
                className="w-full px-3 py-1.5 rounded-md border border-rule text-sm font-bold text-vermilion focus:outline-none focus:border-vermilion bg-paper"
              />
              <QuickChips onPick={setMyAnswer} selected={myAnswer} color="red" />
            </div>
          </div>
        </div>
      </div>

      {/* 诊断中 loading */}
      {diagnosing && (
        <div className="bg-paper-card rounded-lg p-4 border border-rule animate-fade-in">
          <div className="flex items-center gap-2">
            <RefreshCw size={15} className="text-indigoSeal animate-spin" />
            <span className="text-xs text-ink font-medium">AI 正在推演错因...</span>
          </div>
        </div>
      )}

      {/* 诊断结果列表 */}
      {diagnoses.map((d, i) => {
        const expanded = expandedDiags.has(i)
        return (
        <div key={i} className={cn(
          'rounded-lg border animate-fade-in overflow-hidden',
          selectedDiag === i ? 'bg-paper-card border-indigoSeal' : 'bg-paper-card border-rule'
        )}>
          <button
            onClick={() => toggleExpand(i)}
            className="w-full flex items-center justify-between px-4 py-3"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-bold text-ink shrink-0">诊断 #{i + 1}</span>
              <span className="text-[11px] text-ink-faint shrink-0">{({ compact: '精炼', detailed: '详细', free: '自由' })[d.style || 'compact']}</span>
              <span className={cn(
                'text-[11px] px-1.5 py-0.5 rounded font-medium shrink-0',
                d.aiCorrect ? 'bg-pine/10 text-pine' : 'bg-vermilion/10 text-vermilion'
              )}>
                {d.step1bCalled ? `初答${d.originalAiAnswer}→修正${d.aiAnswer}` : `答案 ${d.aiAnswer}`}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={(e) => { e.stopPropagation(); setSelectedDiag(i) }}
                className={cn(
                  'text-xs px-2.5 py-1 rounded-md font-medium transition-colors',
                  selectedDiag === i
                    ? 'bg-ink text-paper'
                    : 'bg-paper-deep text-ink-muted hover:text-ink'
                )}
              >
                {selectedDiag === i ? '已选用' : '选用'}
              </button>
              {expanded ? <ChevronUp size={14} className="text-ink-faint" /> : <ChevronDown size={14} className="text-ink-faint" />}
            </div>
          </button>

          {expanded && (
            <div className="px-4 pb-4 space-y-3 border-t border-rule pt-3">
              <div className="bg-paper rounded-md p-3 border border-rule space-y-1.5">
                {d.difficulty && (
                  <div className="flex items-start gap-2">
                    <span className="text-[11px] text-ink-faint shrink-0 w-8">难度</span>
                    <p className="text-xs text-ink">{d.difficulty}</p>
                  </div>
                )}
                {(d.examPoint && d.examPoint !== '未知') && (
                  <div className="flex items-start gap-2">
                    <span className="text-[11px] text-ink-faint shrink-0 w-8">考点</span>
                    <p className="text-xs text-ink">{d.examPoint}</p>
                  </div>
                )}
                {(d.keyDifferentiator && d.keyDifferentiator !== '未知') && (
                  <div className="flex items-start gap-2">
                    <span className="text-[11px] text-vermilion font-medium shrink-0 w-8">关键</span>
                    <p className="text-xs text-ink font-medium">{d.keyDifferentiator}</p>
                  </div>
                )}
              </div>

              <details className="bg-paper rounded-md p-3 border border-rule">
                <summary className="text-xs text-ink-muted cursor-pointer">题目回顾</summary>
                <p className="font-serif-cn text-xs text-ink mt-2 whitespace-pre-wrap leading-relaxed">{questionStem}</p>
              </details>

              <div className="pl-3 border-l-2 border-indigoSeal space-y-2.5">
                {d.solution && (
                  <div>
                    <p className="text-[11px] font-bold text-indigoSeal mb-1">逐项解析</p>
                    <p className="text-xs text-ink whitespace-pre-wrap leading-relaxed">{d.solution}</p>
                  </div>
                )}
                {d.traps && (
                  <div>
                    <p className="text-[11px] font-bold text-vermilion mb-1">命题陷阱</p>
                    <p className="text-xs text-ink">{d.traps}</p>
                  </div>
                )}
                <div>
                  <p className="text-[11px] font-bold text-vermilion mb-1">错因归结</p>
                  <p className="text-xs text-ink whitespace-pre-wrap leading-relaxed">{d.rootCause}</p>
                </div>
                {d.fix && (
                  <div>
                    <p className="text-[11px] font-bold text-pine mb-1">改进动作</p>
                    <p className="text-xs text-ink whitespace-pre-wrap leading-relaxed">{d.fix}</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )})}

      {/* 诊断错误提示 */}
      {diagError && (
        <div className="bg-vermilion/5 rounded-lg p-3 border border-vermilion/30 animate-fade-in">
          <p className="text-xs text-vermilion">{diagError}</p>
        </div>
      )}

      {/* 调试日志开关 */}
      <div className="flex items-center gap-2">
        <button
          onClick={() => setShowDebug(!showDebug)}
          className="text-[11px] text-ink-faint underline"
        >
          {showDebug ? '隐藏调试日志' : '调试日志'} ({debugLogs.length})
        </button>
      </div>

      {/* 调试日志面板 */}
      {showDebug && debugLogs.length > 0 && (
        <div className="bg-ink rounded-lg p-3 max-h-48 overflow-y-auto space-y-1 animate-fade-in">
          {debugLogs.map((log, i) => (
            <p key={i} className={cn(
              'text-[10px] font-mono',
              log.type === 'error' ? 'text-red-300' :
              log.type === 'success' ? 'text-emerald-300' : 'text-paper/65'
            )}>
              [{log.time}] {log.msg}
            </p>
          ))}
        </div>
      )}

      {/* 手动诊断按钮 */}
      {questionStem.trim() && correctAnswer.trim() && !diagnosing && (
        <div className="space-y-2">
          <div className="flex gap-1.5 justify-end">
            {[
              { k: 'compact', label: '精炼' },
              { k: 'detailed', label: '详细' },
              { k: 'free', label: '自由' },
            ].map(s => (
              <button key={s.k} onClick={() => { setDiagStyle(s.k); localStorage.setItem('diag_style', s.k) }}
                className={cn('px-2.5 py-1 rounded-md text-[11px] border transition-colors',
                  diagStyle === s.k ? 'bg-ink text-paper border-ink font-medium' : 'bg-paper-card text-ink-muted border-rule')}>
                {s.label}
              </button>
            ))}
          </div>
          <button
            onClick={() => {
              const modName = module ? ML[module] : '公务员考试'
              const diagModel = localStorage.getItem('diag_model') || 'qwen'
              const apiKey = localStorage.getItem(diagModel === 'deepseek' ? 'deepseek_key' : 'dashscope_key')
              if (!apiKey) {
                setDiagError(`未配置${diagModel === 'deepseek' ? 'DeepSeek' : '通义千问'} API Key，请先去设置页填写`)
                return
              }
              setDiagError('')
              setDiagnosing(true)
              const dsModelName = getDsModelName()
              const dsModelLabel = dsModelName.includes('flash') ? 'deepseek-v4-flash' : 'deepseek-v4-pro(Pro)'
              const modelLabel = diagModel === 'deepseek' ? dsModelLabel : 'qwen-max(思考)'
              const styleLabel = { compact: '精炼', detailed: '详细', free: '自由' }[diagStyle] || diagStyle
              addLog(`开始诊断 #${diagnoses.length + 1} [${modelLabel}/${styleLabel}] ${modName}`, 'info')
              const diagnosePromise = diagModel === 'deepseek'
                ? deepseekDiagnose(questionStem, correctAnswer, myAnswer || undefined, modName, apiKey, diagStyle, dsModelName)
                : qwenDiagnose(questionStem, correctAnswer, myAnswer || undefined, modName, apiKey, diagStyle)
              diagnosePromise
                .then(d => {
                  setDiagnoses(prev => {
                    setExpandedDiags(ex => new Set([...ex, prev.length]))
                    return [...prev, d]
                  })
                  setDiagnosing(false)
                  if (d.module && !module) setModule(mapModule(d.module))
                  if (d.knowledgePoint && !knowledgePoint.trim()) setKnowledgePoint(d.knowledgePoint)
                  if (d.subCategory && !subCategory.trim()) setSubCategory(d.subCategory)
                  const calls = d.step1bCalled ? '2次调用' : '1次调用'
                  addLog(`诊断 #${diagnoses.length + 1} 完成(${calls}) [${modelLabel}/${styleLabel}] AI答案=${d.aiAnswer}`, 'success')
                  if (d.rawStep1) addLog(`Step1原始(前500字): ${d.rawStep1}`, 'info')
                  if (d.rawStep1b) addLog(`Step1b原始(前500字): ${d.rawStep1b}`, 'info')
                })
                .catch(err => {
                  setDiagnosing(false)
                  const msg = err instanceof Error ? err.message : String(err)
                  setDiagError(msg)
                  addLog(`诊断失败: ${msg}`, 'error')
                })
            }}
            className="w-full py-2.5 rounded-lg border border-indigoSeal bg-indigoSeal/10 text-indigoSeal text-xs font-semibold flex items-center justify-center gap-1.5"
          >
            <Brain size={15} /> AI 诊断这道题
          </button>
        </div>
      )}

      {/* 更多选项（折叠） */}
      <div className="bg-paper-card rounded-lg border border-rule overflow-hidden">
        <button
          onClick={() => setShowMore(!showMore)}
          className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-medium text-ink-muted hover:bg-paper-deep/50"
        >
          <span>更多信息（来源、难度、备注）</span>
          <span className="flex items-center gap-1 text-[11px] text-ink-faint">
            {source.trim() && '来源 '}{notes.trim() && '备注 '}
            {showMore ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </span>
        </button>
        {showMore && (
          <div className="px-4 pb-4 space-y-4 border-t border-rule pt-3">
            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">题目来源</label>
              <input
                type="text"
                value={source}
                onChange={e => setSource(e.target.value)}
                placeholder="例如：2024国考真题卷、粉笔模考第3套"
                className="w-full px-3 py-2 rounded-md border border-rule text-xs text-ink focus:outline-none focus:border-ink bg-paper"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1 tabular">难度自评：{difficulty} / 5</label>
              <input
                type="range"
                min={1}
                max={5}
                step={1}
                value={difficulty}
                onChange={e => setDifficulty(Number(e.target.value) as Difficulty)}
                className="w-full h-1.5 bg-rule rounded-lg appearance-none cursor-pointer accent-ink"
              />
              <div className="flex justify-between text-[10px] text-ink-faint mt-1">
                <span>很简单</span><span>中等</span><span>很难</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">个人备注（可选）</label>
              <textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="记录你的错误原因或反思..."
                rows={2}
                className="w-full px-3 py-2 rounded-md border border-rule text-xs text-ink focus:outline-none focus:border-ink bg-paper resize-none"
              />
            </div>
          </div>
        )}
      </div>

      {/* 提交按钮 */}
      <div className="space-y-2">
        <button
          onClick={() => handleSubmit(false)}
          disabled={!isValid || saving}
          className={cn(
            'w-full py-3 rounded-lg text-[13px] font-semibold tracking-[0.04em] flex items-center justify-center gap-2 transition-all',
            isValid && !saving
              ? 'bg-ink text-paper active:scale-[0.98]'
              : 'bg-rule text-ink-faint cursor-not-allowed'
          )}
        >
          <Save size={16} />
          {saving ? '保存中...' : '收录' + QUESTION_TYPE_LABELS[questionType]}
        </button>

        {module === ExamModule.DATA_ANALYSIS && questionStem.trim().length > 0 && (
          <button
            onClick={() => handleSubmit(true)}
            disabled={!isValid || saving}
            className="w-full py-2.5 rounded-lg border border-indigoSeal bg-indigoSeal/10 text-indigoSeal text-xs font-semibold active:scale-[0.98] transition-all disabled:opacity-40"
          >
            保存并保留材料，继续录下一小题
          </button>
        )}
      </div>

      {retainToast && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-20 z-50 bg-ink text-paper px-5 py-2.5 rounded-lg text-xs font-medium shadow-lg animate-fade-in whitespace-nowrap">
          {retainToast}
        </div>
      )}
    </div>
  )
}
