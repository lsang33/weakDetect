import { useState, useMemo, useRef, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { Play, CheckCircle2, XCircle, Star, ChevronRight, ChevronDown, Clock, Target, History, X, ArrowLeft, Pen, Undo2, Eraser } from 'lucide-react'
import { useMistakes } from '../hooks/useMistakes'
import { mistakeRepository, practiceRecordRepository } from '../db'
import { MODULE_LABELS, MODULE_COLORS } from '../lib/constants'
import { cn } from '../lib/cn'
import { QuestionStemView } from '../components/QuestionStemView'
import { ExamModule } from '../models/exam'
import type { MistakeRecord } from '../models/mistake'

type Phase = 'select' | 'practice' | 'result' | 'review'

/** 回顾页缓存——挂在 window 下，确保任何情况下都不丢失 */
type ReviewCache = {
  questions: MistakeRecord[]
  results: { userAnswer: string; correct: boolean; timeMs: number }[]
  expandedSet: number[]
  reviewFilter: 'all' | 'wrong'
  timestamp: number
}
type PracticeWindow = Window & { __practiceReviewCache?: ReviewCache }

function getReviewCache(): ReviewCache | null {
  return (window as PracticeWindow).__practiceReviewCache || null
}
function readValidReviewCache(): ReviewCache | null {
  const c = getReviewCache()
  if (!c) return null
  if (Date.now() - c.timestamp > 30 * 60 * 1000) {
    clearReviewCache()
    return null
  }
  return c
}
function setReviewCache(c: ReviewCache) {
  ;(window as PracticeWindow).__practiceReviewCache = c
}
function clearReviewCache() {
  delete (window as PracticeWindow).__practiceReviewCache
}

const ALL_MODULES = Object.values(ExamModule) as ExamModule[]
const LETTERS = ['A', 'B', 'C', 'D', 'E']

// Fisher-Yates shuffle
function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function formatTime(ms: number): string {
  if (ms < 1000) return `${ms}ms`
  const sec = Math.floor(ms / 1000)
  if (sec < 60) return `${sec}秒`
  const min = Math.floor(sec / 60)
  const s = sec % 60
  return s > 0 ? `${min}分${s}秒` : `${min}分钟`
}

function formatTimeShort(ms: number): string {
  if (ms <= 0) return ''
  const sec = Math.floor(ms / 1000)
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  const s = sec % 60
  return `${min}m${s}s`
}

/** 筛选可用于练习的错题 */
function filterPracticeMistakes(
  mistakes: MistakeRecord[],
  filters: {
    module: string
    questionType: string
    dateRange: string
    includeMastered: boolean
    starredOnly: boolean
  },
): MistakeRecord[] {
  return mistakes.filter(m => {
    if (!m.questionStem || !m.correctAnswer) return false
    if (filters.module && m.module !== filters.module) return false
    if (filters.questionType === 'mistake' && m.questionType !== 'mistake') return false
    if (filters.questionType === 'doubtful' && m.questionType !== 'doubtful') return false
    if (filters.dateRange === '7') {
      const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
      if (new Date(m.createdAt).getTime() < weekAgo) return false
    }
    if (filters.dateRange === '30') {
      const monthAgo = Date.now() - 30 * 24 * 60 * 60 * 1000
      if (new Date(m.createdAt).getTime() < monthAgo) return false
    }
    if (!filters.includeMastered && m.mastered) return false
    if (filters.starredOnly && !m.starred) return false
    return true
  })
}

export function PracticePage() {
  const navigate = useNavigate()
  const allMistakes = useMistakes()

  const mistakeMap = useMemo(() => {
    const map = new Map<string, MistakeRecord>()
    for (const m of allMistakes) map.set(m.id, m)
    return map
  }, [allMistakes])

  // === 练习记录 ===
  const records = useLiveQuery(() => practiceRecordRepository.getAll(), []) ?? []
  const [savedRecordId, setSavedRecordId] = useState<string | null>(null)
  const savingRecordRef = useRef(false)

  // 初始化时检测回顾页缓存，避免在 useEffect 内同步 setState
  const [initialCache] = useState<ReviewCache | null>(() => readValidReviewCache())

  // === 阶段状态 ===
  const [phase, setPhase] = useState<Phase>(() => (initialCache ? 'review' : 'select'))
  const [mode, setMode] = useState<'practice' | 'exam'>('practice')

  // === 筛选状态 ===
  const [moduleFilter, setModuleFilter] = useState('')
  const [questionType, setQuestionType] = useState('')
  const [dateRange, setDateRange] = useState('')
  const [maxQuestions, setMaxQuestions] = useState(30)
  const [includeMastered, setIncludeMastered] = useState(false)
  const [starredOnly, setStarredOnly] = useState(false)
  const [prioritizeUnpracticed, setPrioritizeUnpracticed] = useState(false)

  // === 练习状态 ===
  const [questions, setQuestions] = useState<MistakeRecord[]>(() => initialCache?.questions ?? [])
  const [currentIdx, setCurrentIdx] = useState(0)

  // === 手写模式（矢量归一化笔画：支持撤销、清空与平板横竖屏缩放重绘） ===
  const [handwriting, setHandwriting] = useState(false)
  const [doodledIndices, setDoodledIndices] = useState<Set<number>>(() => new Set())
  const strokesByIdxRef = useRef<Map<number, { x: number; y: number }[][]>>(new Map())
  const activeStrokeRef = useRef<{ x: number; y: number }[] | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const canvasContainerRef = useRef<HTMLDivElement | null>(null)
  const isDrawing = useRef(false)

  const syncDoodleFlag = useCallback((forIdx: number) => {
    const hasStrokes = (strokesByIdxRef.current.get(forIdx)?.length ?? 0) > 0
    setDoodledIndices(prev => {
      if (prev.has(forIdx) === hasStrokes) return prev
      const next = new Set(prev)
      if (hasStrokes) next.add(forIdx)
      else next.delete(forIdx)
      return next
    })
  }, [])

  const redrawCanvas = useCallback((forIdx: number) => {
    const canvas = canvasRef.current
    const container = canvasContainerRef.current
    if (!canvas || !container) return
    const width = container.clientWidth
    const height = container.clientHeight
    if (width <= 0 || height <= 0) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.strokeStyle = '#C93B2B'
    ctx.lineWidth = 2.2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    const strokes = strokesByIdxRef.current.get(forIdx) || []
    for (const stroke of strokes) {
      if (stroke.length === 0) continue
      ctx.beginPath()
      ctx.moveTo(stroke[0].x * width, stroke[0].y * height)
      if (stroke.length === 1) {
        ctx.lineTo(stroke[0].x * width + 0.5, stroke[0].y * height + 0.5)
      } else {
        for (let i = 1; i < stroke.length; i++) {
          ctx.lineTo(stroke[i].x * width, stroke[i].y * height)
        }
      }
      ctx.stroke()
    }
  }, [])

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!handwriting) return
    const canvas = canvasRef.current
    if (!canvas) return
    e.currentTarget.setPointerCapture(e.pointerId)
    isDrawing.current = true
    const rect = canvas.getBoundingClientRect()
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    const normPt = { x: px / Math.max(rect.width, 1), y: py / Math.max(rect.height, 1) }

    const list = strokesByIdxRef.current.get(currentIdx) ?? []
    const stroke = [normPt]
    list.push(stroke)
    strokesByIdxRef.current.set(currentIdx, list)
    activeStrokeRef.current = stroke
    syncDoodleFlag(currentIdx)

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.beginPath()
    ctx.moveTo(px, py)
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!handwriting || !isDrawing.current || !activeStrokeRef.current) return
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    activeStrokeRef.current.push({ x: px / Math.max(rect.width, 1), y: py / Math.max(rect.height, 1) })

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.lineTo(px, py)
    ctx.stroke()
  }

  function handlePointerUp() {
    isDrawing.current = false
    activeStrokeRef.current = null
  }

  function undoStroke() {
    const list = strokesByIdxRef.current.get(currentIdx)
    if (!list || list.length === 0) return
    list.pop()
    if (list.length === 0) strokesByIdxRef.current.delete(currentIdx)
    syncDoodleFlag(currentIdx)
    redrawCanvas(currentIdx)
  }

  function clearCurrentCanvas() {
    strokesByIdxRef.current.delete(currentIdx)
    syncDoodleFlag(currentIdx)
    redrawCanvas(currentIdx)
  }

  useEffect(() => {
    if (!handwriting) return
    const frame = requestAnimationFrame(() => redrawCanvas(currentIdx))
    const container = canvasContainerRef.current
    if (!container || typeof ResizeObserver === 'undefined') {
      return () => cancelAnimationFrame(frame)
    }
    const ro = new ResizeObserver(() => redrawCanvas(currentIdx))
    ro.observe(container)
    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
    }
  }, [currentIdx, handwriting, redrawCanvas])

  function toggleHandwriting() {
    setHandwriting(prev => !prev)
  }

  function clearPractice() {
    strokesByIdxRef.current.clear()
    activeStrokeRef.current = null
    setDoodledIndices(new Set())
    setHandwriting(false)
    setPhase('select')
    setQuestions([])
    setResults([])
  }

  const [selectedAnswer, setSelectedAnswer] = useState('')
  const [showFeedback, setShowFeedback] = useState(false)
  const [examAnswers, setExamAnswers] = useState<Record<number, string>>({})
  const [results, setResults] = useState<{ userAnswer: string; correct: boolean; timeMs: number }[]>(() => initialCache?.results ?? [])

  // === 计时 ===
  const questionStartRef = useRef(0)
  const timingsRef = useRef<Map<number, number>>(new Map())

  // === 确认对话框 ===
  const [confirmType, setConfirmType] = useState<'exit' | 'submit' | null>(null)

  // === 回顾阶段状态 ===
  const [reviewFilter, setReviewFilter] = useState<'all' | 'wrong'>(() => initialCache?.reviewFilter ?? 'all')
  const [expandedSet, setExpandedSet] = useState<Set<number>>(() => new Set(initialCache?.expandedSet ?? []))

  // === 本地收藏状态 ===
  // 用 useMemo 而非 useState+useEffect，避免 setStarredSet 触发 allMistakes
  // 重新渲染 → 新数组引用 → effect 再触发 → 无限循环
  const [optimisticStars, setOptimisticStars] = useState<Set<string>>(new Set())
  const baseStarredSet = useMemo(() => {
    const s = new Set<string>()
    for (const m of allMistakes) {
      if (m.starred) s.add(m.id)
    }
    return s
  }, [allMistakes])
  const starredSet = useMemo(() => {
    const combined = new Set(baseStarredSet)
    for (const id of optimisticStars) {
      if (combined.has(id)) combined.delete(id)
      else combined.add(id)
    }
    return combined
  }, [baseStarredSet, optimisticStars])

  // 每题开始时重置计时器
  useEffect(() => {
    questionStartRef.current = Date.now()
  }, [currentIdx, phase])

  // === 筛选结果 ===
  const filtered = useMemo(() => filterPracticeMistakes(allMistakes, {
    module: moduleFilter,
    questionType,
    dateRange,
    includeMastered,
    starredOnly,
  }), [allMistakes, moduleFilter, questionType, dateRange, includeMastered, starredOnly])

  const moduleCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const m of filtered) {
      counts[m.module] = (counts[m.module] || 0) + 1
    }
    return counts
  }, [filtered])

  const getLatest = useCallback((id: string) => mistakeMap.get(id), [mistakeMap])

  // 进入结果页时自动保存练习记录
  useEffect(() => {
    if (phase !== 'result' || questions.length === 0 || results.length === 0) return
    if (savedRecordId || savingRecordRef.current) return
    savingRecordRef.current = true
    const id = crypto.randomUUID()
    practiceRecordRepository.create({
      questionIds: questions.map(q => q.id),
      results,
      mode,
      createdAt: new Date(),
    }).then(() => {
      setSavedRecordId(id)
    }).finally(() => {
      savingRecordRef.current = false
    })
  }, [phase, questions, results, mode, savedRecordId])

  // 恢复回顾页后清理一次性缓存
  useEffect(() => {
    if (initialCache) clearReviewCache()
  }, [initialCache])

  // === 处理函数 ===

  function startPractice() {
    let pool: MistakeRecord[]
    if (prioritizeUnpracticed) {
      const unpracticed = filtered.filter(m => !m.reviewCount)
      const practiced = filtered.filter(m => m.reviewCount)
      pool = [...shuffle(unpracticed), ...shuffle(practiced)].slice(0, maxQuestions)
    } else {
      pool = shuffle(filtered).slice(0, maxQuestions)
    }
    if (pool.length === 0) return
    setQuestions(pool)
    setCurrentIdx(0)
    setSelectedAnswer('')
    setShowFeedback(false)
    setExamAnswers({})
    setResults([])
    setSavedRecordId(null)
    timingsRef.current = new Map()
    questionStartRef.current = Date.now()
    setConfirmType(null)
    setPhase('practice')
  }

  async function submitAnswer() {
    if (!selectedAnswer || !questions[currentIdx]) return
    const q = questions[currentIdx]
    const timeMs = Date.now() - questionStartRef.current
    timingsRef.current.set(currentIdx, timeMs)
    const correct = selectedAnswer === q.correctAnswer?.trim()
    setResults(prev => [...prev, { userAnswer: selectedAnswer, correct, timeMs }])
    setShowFeedback(true)
    try { await mistakeRepository.recordPracticeResult(q.id, correct) } catch { /* ignore */ }
  }

  function prevQuestion() {
    if (currentIdx <= 0) return
    // 保存当前题计时
    const now = Date.now()
    const prev = timingsRef.current.get(currentIdx) || 0
    timingsRef.current.set(currentIdx, prev + (now - questionStartRef.current))
    // 回到上一题，从 results 恢复答题状态
    setCurrentIdx(currentIdx - 1)
    const r = results[currentIdx - 1]
    if (r) {
      setSelectedAnswer(r.userAnswer)
      setShowFeedback(true)
      if (mode === 'exam') {
        setExamAnswers(prev2 => ({ ...prev2, [currentIdx - 1]: r.userAnswer }))
      }
    } else {
      setSelectedAnswer('')
      setShowFeedback(false)
    }
  }

  function nextQuestion() {
    if (currentIdx + 1 >= questions.length) {
      setPhase('result')
      return
    }
    setCurrentIdx(i => i + 1)
    setSelectedAnswer('')
    setShowFeedback(false)
  }

  function goToQuestion(idx: number) {
    const newAnswers = { ...examAnswers }
    if (selectedAnswer) {
      newAnswers[currentIdx] = selectedAnswer
    }
    const now = Date.now()
    const prev = timingsRef.current.get(currentIdx) || 0
    timingsRef.current.set(currentIdx, prev + (now - questionStartRef.current))

    setExamAnswers(newAnswers)
    setCurrentIdx(idx)
    setSelectedAnswer(newAnswers[idx] || '')
  }

  function submitExam() {
    const finalAnswers = { ...examAnswers }
    if (selectedAnswer) {
      finalAnswers[currentIdx] = selectedAnswer
    }

    const now = Date.now()
    const prev = timingsRef.current.get(currentIdx) || 0
    timingsRef.current.set(currentIdx, prev + (now - questionStartRef.current))

    const allResults: { userAnswer: string; correct: boolean; timeMs: number }[] = []
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i]
      const userAnswer = finalAnswers[i] || ''
      const timeMs = timingsRef.current.get(i) || 0
      const correct = userAnswer === q.correctAnswer?.trim()
      allResults.push({ userAnswer, correct, timeMs })
      if (userAnswer) {
        try { mistakeRepository.recordPracticeResult(q.id, correct) } catch { /* ignore */ }
      }
    }
    setResults(allResults)
    setExamAnswers(finalAnswers)
    setConfirmType(null)
    setPhase('result')
  }

  function exitPractice() {
    setPhase('select')
    setQuestions([])
    setConfirmType(null)
  }

  async function toggleStar(id: string) {
    // 乐观更新：先切换本地状态，等 DB 同步后 useMemo 自动修正
    setOptimisticStars(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    try { await mistakeRepository.toggleStar(id) } catch { /* ignore */ }
  }

  async function markMastered(id: string) {
    try { await mistakeRepository.markMastered(id) } catch { /* ignore */ }
  }

  async function markAllCorrectMastered() {
    for (let i = 0; i < questions.length; i++) {
      if (results[i]?.correct) {
        try { await mistakeRepository.markMastered(questions[i].id) } catch { /* ignore */ }
      }
    }
  }

  // 进入回顾时初始化展开状态（错题默认展开）
  function enterReview() {
    const s = new Set<number>()
    results.forEach((r, i) => { if (!r.correct) s.add(i) })
    setExpandedSet(s)
    setReviewFilter('all')
    setPhase('review')
  }

  function toggleExpand(idx: number) {
    setExpandedSet(prev => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  // === 确认对话框 ===
  const confirmDialog = confirmType ? (
    <div className="fixed inset-0 z-50 bg-ink/40 backdrop-blur-[2px] flex items-center justify-center animate-fade-in">
      <div className="bg-paper rounded-xl p-6 mx-4 max-w-sm w-full border border-rule shadow-2xl">
        {confirmType === 'exit' ? (
          <>
            <p className="font-serif-cn text-base font-bold text-ink mb-1">确定退出吗？</p>
            <p className="text-xs text-ink-muted mb-5 tabular">
              {mode === 'practice'
                ? `已完成 ${results.length}/${questions.length} 题，已作答记录均已保存`
                : `已答 ${Object.keys(examAnswers).length}/${questions.length} 题`}
            </p>
            <div className="flex gap-2.5">
              <button onClick={() => setConfirmType(null)}
                className="flex-1 py-2.5 rounded-lg border border-rule bg-paper-card text-ink text-xs font-medium">继续{mode === 'practice' ? '练习' : '考试'}</button>
              <button onClick={exitPractice}
                className="flex-1 py-2.5 rounded-lg bg-vermilion text-paper text-xs font-semibold">退出</button>
            </div>
          </>
        ) : (
          <>
            <p className="font-serif-cn text-base font-bold text-ink mb-1">确定交卷吗？</p>
            <p className="text-xs text-ink-muted mb-1 tabular">已答 {Object.keys(examAnswers).length + (selectedAnswer && !examAnswers[currentIdx] ? 1 : 0)}/{questions.length} 题</p>
            {(() => {
              const answered = Object.keys(examAnswers).length + (selectedAnswer && !examAnswers[currentIdx] ? 1 : 0)
              const unanswered = questions.length - answered
              return unanswered > 0 ? (
                <p className="text-xs text-vermilion mb-5">还有 {unanswered} 题未答，未答的视为错误</p>
              ) : (
                <p className="text-xs text-pine mb-5">全部题目均已作答</p>
              )
            })()}
            <div className="flex gap-2.5">
              <button onClick={() => setConfirmType(null)}
                className="flex-1 py-2.5 rounded-lg border border-rule bg-paper-card text-ink text-xs font-medium">继续检查</button>
              <button onClick={submitExam}
                className="flex-1 py-2.5 rounded-lg bg-ink text-paper text-xs font-semibold">确定交卷</button>
            </div>
          </>
        )}
      </div>
    </div>
  ) : null

  // === 渲染 ===

  // ─── 阶段 1：选择 ───
  if (phase === 'select') {
    const hasStem = allMistakes.filter(m => m.questionStem && m.correctAnswer).length
    const noStemCount = allMistakes.length - hasStem

    return (
      <div className="space-y-5 animate-fade-in pb-4">
        {/* 模块筛选 */}
        <section className="pb-4 border-b border-rule">
          <p className="font-serif-cn text-xs font-bold text-ink tracking-[0.06em] mb-2.5">选择科目</p>
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => setModuleFilter('')}
              className={cn('px-3 py-1.5 rounded-md text-xs font-medium border transition-colors',
                !moduleFilter ? 'bg-ink text-paper border-ink' : 'bg-paper-card text-ink-muted border-rule')}
            >全部</button>
            {ALL_MODULES.map(m => {
              const count = moduleCounts[m]
              return (
                <button
                  key={m}
                  onClick={() => setModuleFilter(moduleFilter === m ? '' : m)}
                  className={cn('px-3 py-1.5 rounded-md text-xs font-medium border tabular transition-colors',
                    moduleFilter === m ? 'text-paper border-transparent' : 'bg-paper-card text-ink-muted border-rule')}
                  style={moduleFilter === m ? { backgroundColor: MODULE_COLORS[m] } : undefined}
                >
                  {MODULE_LABELS[m]}{count ? ` ${count}` : ''}
                </button>
              )
            })}
          </div>
        </section>

        {/* 类型与时间 */}
        <section className="grid grid-cols-1 gap-4 pb-4 border-b border-rule">
          <div>
            <p className="font-serif-cn text-xs font-bold text-ink tracking-[0.06em] mb-2">题目类型</p>
            <div className="flex gap-1.5">
              {[
                { v: '', label: '全部' },
                { v: 'mistake', label: '错题' },
                { v: 'doubtful', label: '存疑' },
              ].map(opt => (
                <button
                  key={opt.v}
                  onClick={() => setQuestionType(questionType === opt.v ? '' : opt.v)}
                  className={cn('px-3.5 py-1.5 rounded-md text-xs font-medium border transition-colors',
                    questionType === opt.v ? 'bg-ink text-paper border-ink' : 'bg-paper-card text-ink-muted border-rule')}
                >{opt.label}</button>
              ))}
            </div>
          </div>

          <div>
            <p className="font-serif-cn text-xs font-bold text-ink tracking-[0.06em] mb-2">时间范围</p>
            <div className="flex gap-1.5">
              {[
                { v: '', label: '全部' },
                { v: '7', label: '近7天' },
                { v: '30', label: '近30天' },
              ].map(opt => (
                <button
                  key={opt.v}
                  onClick={() => setDateRange(dateRange === opt.v ? '' : opt.v)}
                  className={cn('px-3.5 py-1.5 rounded-md text-xs font-medium border transition-colors',
                    dateRange === opt.v ? 'bg-ink text-paper border-ink' : 'bg-paper-card text-ink-muted border-rule')}
                >{opt.label}</button>
              ))}
            </div>
          </div>
        </section>

        {/* 练习模式与题量 */}
        <section className="space-y-4 pb-4 border-b border-rule">
          <div>
            <p className="font-serif-cn text-xs font-bold text-ink tracking-[0.06em] mb-2">作答模式</p>
            <div className="grid grid-cols-2 gap-2">
              {[
                { v: 'practice' as const, label: '刷题模式', desc: '逐题批改，即时看解析' },
                { v: 'exam' as const, label: '考试模式', desc: '整卷作答，交卷统一评分' },
              ].map(opt => (
                <button
                  key={opt.v}
                  onClick={() => setMode(opt.v)}
                  className={cn('px-3.5 py-2.5 rounded-lg text-left border transition-colors',
                    mode === opt.v ? 'bg-ink text-paper border-ink' : 'bg-paper-card text-ink border-rule')}
                >
                  <p className="text-xs font-semibold">{opt.label}</p>
                  <p className={cn('text-[11px] mt-0.5', mode === opt.v ? 'text-paper/70' : 'text-ink-faint')}>{opt.desc}</p>
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="font-serif-cn text-xs font-bold text-ink tracking-[0.06em] mb-2">题目上限</p>
            <div className="flex gap-2">
              {[10, 20, 30].map(n => (
                <button
                  key={n}
                  onClick={() => setMaxQuestions(n)}
                  className={cn('px-4 py-1.5 rounded-md text-xs font-medium border tabular transition-colors',
                    maxQuestions === n ? 'bg-ink text-paper border-ink' : 'bg-paper-card text-ink-muted border-rule')}
                >{n} 道</button>
              ))}
            </div>
          </div>
        </section>

        {/* 选项开关（细线列表） */}
        <section className="divide-y divide-rule border-b border-rule">
          <label className="flex items-center justify-between py-2.5 cursor-pointer">
            <span className="text-xs font-medium text-ink">包含已掌握的题</span>
            <button
              type="button"
              onClick={() => setIncludeMastered(!includeMastered)}
              className={cn('w-9 h-5 rounded-full transition-colors relative shrink-0',
                includeMastered ? 'bg-ink' : 'bg-rule')}
            >
              <span className={cn('absolute top-0.5 w-4 h-4 rounded-full bg-paper shadow-sm transition-all',
                includeMastered ? 'left-[18px]' : 'left-0.5')} />
            </button>
          </label>
          <label className="flex items-center justify-between py-2.5 cursor-pointer">
            <span className="text-xs font-medium text-ink flex items-center gap-1.5">
              <Star size={13} className="text-ochre" /> 仅抽收藏题
            </span>
            <button
              type="button"
              onClick={() => setStarredOnly(!starredOnly)}
              className={cn('w-9 h-5 rounded-full transition-colors relative shrink-0',
                starredOnly ? 'bg-ink' : 'bg-rule')}
            >
              <span className={cn('absolute top-0.5 w-4 h-4 rounded-full bg-paper shadow-sm transition-all',
                starredOnly ? 'left-[18px]' : 'left-0.5')} />
            </button>
          </label>
          <label className="flex items-center justify-between py-2.5 cursor-pointer">
            <span className="text-xs font-medium text-ink">优先未练习的题</span>
            <button
              type="button"
              onClick={() => setPrioritizeUnpracticed(!prioritizeUnpracticed)}
              className={cn('w-9 h-5 rounded-full transition-colors relative shrink-0',
                prioritizeUnpracticed ? 'bg-ink' : 'bg-rule')}
            >
              <span className={cn('absolute top-0.5 w-4 h-4 rounded-full bg-paper shadow-sm transition-all',
                prioritizeUnpracticed ? 'left-[18px]' : 'left-0.5')} />
            </button>
          </label>
        </section>

        {/* 统计 + 开始按钮 */}
        <div className="space-y-3 pt-1">
          <div className="flex items-baseline justify-between">
            <p className="text-xs text-ink-muted">
              当前匹配 <span className="font-serif-cn tabular text-lg font-bold text-ink mx-1">{filtered.length}</span> 道题
            </p>
            {noStemCount > 0 && (
              <span className="text-[11px] text-ink-faint">已排除 {noStemCount} 道缺原文/答案</span>
            )}
          </div>
          <button
            onClick={startPractice}
            disabled={filtered.length === 0}
            className="w-full py-3 rounded-lg text-paper text-[13px] font-semibold tracking-[0.04em] bg-ink disabled:opacity-35 active:scale-[0.98] transition-all flex items-center justify-center gap-2"
          >
            <Play size={14} fill="currentColor" />
            {filtered.length === 0 ? '没有可练习的题目' : `随机抽取 ${Math.min(maxQuestions, filtered.length)} 道，开始作答`}
          </button>
        </div>

        {/* 练习记录 */}
        {records.length > 0 && (
          <section className="pt-3 border-t border-rule space-y-2">
            <p className="font-serif-cn text-xs font-bold text-ink tracking-[0.06em] flex items-center gap-1.5">
              <History size={13} className="text-ink-muted" /> 历次练习 ({records.length})
            </p>
            <div className="divide-y divide-rule">
              {records.slice(0, 10).map((r) => {
                const correctCount = r.results.filter(res => res.correct).length
                const totalMs = r.results.reduce((s, res) => s + (res.timeMs || 0), 0)
                const rate = Math.round(correctCount / r.results.length * 100)
                return (
                  <div key={r.id} className="flex items-center -mx-2 px-2 hover:bg-paper-deep/50 rounded-md transition-colors">
                    <button
                      onClick={() => {
                        const qs = r.questionIds
                          .map(id => mistakeMap.get(id))
                          .filter(Boolean) as MistakeRecord[]
                        if (qs.length === 0) return
                        setQuestions(qs)
                        setResults(r.results)
                        setMode(r.mode)
                        setPhase('review')
                        setReviewFilter('all')
                        const s = new Set<number>()
                        r.results.forEach((res, i) => { if (!res.correct) s.add(i) })
                        setExpandedSet(s)
                      }}
                      className="flex-1 py-2.5 text-left min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-xs text-ink-muted tabular">
                            {new Date(r.createdAt).toLocaleDateString('zh-CN')} {new Date(r.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          <span className={cn('text-[10px] px-1.5 py-0.5 rounded border shrink-0',
                            r.mode === 'exam' ? 'border-indigoSeal/30 text-indigoSeal bg-indigoSeal/5' : 'border-rule text-ink-muted bg-paper-card')}>
                            {r.mode === 'exam' ? '考试' : '刷题'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-xs tabular shrink-0">
                          <span className="font-semibold text-ink">{correctCount}/{r.results.length}</span>
                          <span className={rate >= 80 ? 'text-pine font-semibold' : rate < 60 ? 'text-vermilion font-semibold' : 'text-ink-muted'}>{rate}%</span>
                          {totalMs > 0 && <span className="text-ink-faint">{formatTimeShort(totalMs)}</span>}
                        </div>
                      </div>
                    </button>
                    <button
                      onClick={async (e) => {
                        e.stopPropagation()
                        if (!window.confirm('确定删除这条练习记录？')) return
                        await practiceRecordRepository.delete(r.id)
                      }}
                      aria-label="删除记录"
                      className="pl-3 py-2.5 text-ink-faint hover:text-vermilion shrink-0"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )
              })}
            </div>
          </section>
        )}
      </div>
    )
  }

  // ─── 阶段 2：练习 ───
  if (phase === 'practice' && questions.length > 0) {
    const q = questions[currentIdx]
    const isLast = currentIdx + 1 >= questions.length
    const latest = getLatest(q.id)
    const practiceCount = latest?.reviewCount ?? q.reviewCount ?? 0
    const wrongCount = latest?.practiceWrongCount ?? q.practiceWrongCount ?? 0
    const statsText = practiceCount > 0 ? `历史做错 ${wrongCount}/${practiceCount} 次` : ''
    const isStarred = starredSet.has(q.id)
    const isMastered = latest?.mastered ?? q.mastered

    const answeredCount = Object.keys(examAnswers).length + (selectedAnswer && !examAnswers[currentIdx] ? 1 : 0)
    const unansweredCount = questions.length - answeredCount
    const onLastQuestion = isLast
    const progressPct = Math.round(((currentIdx + 1) / questions.length) * 100)

    return (
      <div className="space-y-4 animate-fade-in pb-4">
        {confirmDialog}

        {/* 考卷页眉 */}
        <div className="pb-2.5 border-b border-rule space-y-2">
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold" style={{ color: MODULE_COLORS[q.module] }}>{MODULE_LABELS[q.module]}</span>
              {doodledIndices.has(currentIdx) && !handwriting && (
                <span className="text-vermilion text-[10px] border border-vermilion/40 px-1.5 py-0.5 rounded">有批注</span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {handwriting && (
                <>
                  <button
                    onClick={undoStroke}
                    disabled={!doodledIndices.has(currentIdx)}
                    aria-label="撤销上一笔"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-rule bg-paper-card text-ink-muted hover:text-ink disabled:opacity-35"
                  >
                    <Undo2 size={11} /> 撤销
                  </button>
                  <button
                    onClick={clearCurrentCanvas}
                    disabled={!doodledIndices.has(currentIdx)}
                    aria-label="清空画板"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-rule bg-paper-card text-ink-muted hover:text-vermilion disabled:opacity-35"
                  >
                    <Eraser size={11} /> 清空
                  </button>
                </>
              )}
              <button
                onClick={toggleHandwriting}
                className={cn(
                  'inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors',
                  handwriting
                    ? 'bg-vermilion text-paper border-vermilion'
                    : 'bg-paper-card text-vermilion border-vermilion/40 hover:bg-vermilion/5'
                )}
              >
                <Pen size={11} /> {handwriting ? '结束' : '批注'}
              </button>
              <span className="font-serif-cn tabular text-sm font-bold text-ink ml-1">
                {String(currentIdx + 1).padStart(2, '0')} <span className="text-ink-faint font-normal">/ {String(questions.length).padStart(2, '0')}</span>
              </span>
            </div>
          </div>
          <div className="h-[2px] bg-rule overflow-hidden">
            <div className="h-full bg-indigoSeal transition-all duration-300" style={{ width: `${progressPct}%` }} />
          </div>
        </div>

        {/* 试卷题干与印刷横格选项 */}
        <div
          ref={canvasContainerRef}
          className={cn('relative rounded-lg', handwriting ? 'overflow-hidden bg-paper-card/70 p-3 border border-vermilion/30' : '')}
        >
          <div className={cn(handwriting && 'pointer-events-none select-none')}>
            {q.questionStem && <QuestionStemView stem={q.questionStem} className="mb-5" />}

            {/* 印刷横格选项 */}
            <div className="border-t border-rule divide-y divide-rule">
              {LETTERS.map(ch => {
                const isSelected = selectedAnswer === ch
                const isCorrect = showFeedback && ch === q.correctAnswer?.trim()
                const isWrong = showFeedback && isSelected && ch !== q.correctAnswer?.trim()
                const disabled = showFeedback
                return (
                  <button
                    key={ch}
                    onClick={() => !disabled && setSelectedAnswer(ch === selectedAnswer ? '' : ch)}
                    disabled={disabled}
                    className={cn(
                      'w-full text-left px-2.5 py-3 text-sm transition-colors flex items-center justify-between',
                      isCorrect ? 'bg-pine/[0.08] text-pine' :
                      isWrong ? 'bg-vermilion/[0.08] text-vermilion' :
                      isSelected ? 'bg-indigoSeal/[0.08] text-indigoSeal' :
                      'text-ink hover:bg-paper-deep/60'
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <span className={cn(
                        'font-serif-cn w-6 h-6 rounded-full border text-xs font-bold inline-flex items-center justify-center transition-colors',
                        isCorrect ? 'border-pine bg-pine text-paper' :
                        isWrong ? 'border-vermilion bg-vermilion text-paper' :
                        isSelected ? 'border-indigoSeal bg-indigoSeal text-paper' :
                        'border-ink-faint/60 text-ink-muted'
                      )}>
                        {ch}
                      </span>
                      <span className="text-xs font-medium">
                        {isCorrect ? '正确答案' : isWrong ? '你的选择' : isSelected ? '已选中' : `选择 ${ch}`}
                      </span>
                    </div>
                    {isCorrect && <CheckCircle2 size={16} className="text-pine" />}
                    {isWrong && <XCircle size={16} className="text-vermilion" />}
                  </button>
                )
              })}
            </div>

            {/* 刷题模式：朱砂/松绿侧边批注反馈 */}
            {showFeedback && mode === 'practice' && (
              <div className={cn(
                'mt-5 pl-3.5 py-1 border-l-[2.5px] space-y-1.5',
                results[results.length - 1]?.correct ? 'border-pine' : 'border-vermilion'
              )}>
                <div className="flex items-center gap-2">
                  {results[results.length - 1]?.correct
                    ? <CheckCircle2 size={15} className="text-pine" />
                    : <XCircle size={15} className="text-vermilion" />
                  }
                  <span className={cn('text-xs font-bold tracking-[0.04em]',
                    results[results.length - 1]?.correct ? 'text-pine' : 'text-vermilion')}>
                    {results[results.length - 1]?.correct ? '回答正确' : '批改纠错'} · 正确答案 {q.correctAnswer}
                  </span>
                </div>
                {q.quickDiagnosis?.rootCause && (
                  <p className="text-xs text-ink leading-relaxed">{q.quickDiagnosis.rootCause}</p>
                )}
                {q.quickDiagnosis?.solution && (
                  <p className="text-xs text-ink-muted leading-relaxed whitespace-pre-wrap">{q.quickDiagnosis.solution}</p>
                )}
              </div>
            )}
          </div>

          {/* 手写 Canvas 层 */}
          {handwriting && (
            <canvas
              ref={canvasRef}
              className="absolute inset-0 z-10"
              style={{ touchAction: 'none' }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={handlePointerUp}
            />
          )}
        </div>

        {/* 刷题模式操作 */}
        {mode === 'practice' ? (
          <div className="space-y-3 pt-2 border-t border-rule">
            {showFeedback && (
              <div className="flex gap-2">
                <button
                  onClick={() => toggleStar(q.id)}
                  className={cn('flex-1 py-2 rounded-lg text-xs font-medium border flex items-center justify-center gap-1.5 transition-colors',
                    isStarred ? 'bg-ochre/10 border-ochre/40 text-ochre' : 'bg-paper-card border-rule text-ink-muted')}
                >
                  <Star size={13} fill={isStarred ? 'currentColor' : 'none'} /> {isStarred ? '已收藏' : '收藏'}
                </button>
                <button
                  onClick={() => markMastered(q.id)}
                  disabled={isMastered}
                  className={cn('flex-1 py-2 rounded-lg text-xs font-medium border transition-colors',
                    isMastered ? 'bg-pine/10 border-pine/30 text-pine' : 'bg-paper-card border-rule text-ink-muted')}
                >
                  {isMastered ? '已掌握' : '标记已掌握'}
                </button>
              </div>
            )}
            {statsText && <p className="text-center text-[11px] text-ink-faint tabular">{statsText}</p>}
            <div className="flex gap-2">
              <button
                onClick={() => setConfirmType('exit')}
                className="py-2.5 px-4 rounded-lg border border-rule text-xs font-medium text-ink-muted bg-paper-card shrink-0"
              >退出</button>
              {showFeedback ? (
                <>
                  {currentIdx > 0 && (
                    <button onClick={prevQuestion}
                      className="flex-1 py-2.5 rounded-lg border border-rule text-xs font-medium text-ink bg-paper-card"
                    >上一题</button>
                  )}
                  <button onClick={nextQuestion}
                    className="flex-1 py-2.5 rounded-lg bg-ink text-paper text-xs font-semibold tracking-[0.04em]">
                    {isLast ? '完成交卷' : '下一题'}
                  </button>
                </>
              ) : (
                <button onClick={submitAnswer} disabled={!selectedAnswer}
                  className="flex-1 py-2.5 rounded-lg bg-ink text-paper text-xs font-semibold tracking-[0.04em] disabled:opacity-35">
                  确认作答
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3 pt-2 border-t border-rule">
            {/* 考试模式操作 */}
            <div className="flex gap-2">
              <button
                onClick={() => goToQuestion(currentIdx - 1)}
                disabled={currentIdx === 0}
                className="flex-1 py-2.5 rounded-lg border border-rule text-xs font-medium text-ink bg-paper-card disabled:opacity-30"
              >上一题</button>
              <button
                onClick={() => goToQuestion(currentIdx + 1)}
                disabled={onLastQuestion}
                className="flex-1 py-2.5 rounded-lg border border-rule text-xs font-medium text-ink bg-paper-card disabled:opacity-30"
              >下一题</button>
            </div>
            <div className="flex gap-2 items-center">
              <button
                onClick={() => setConfirmType('exit')}
                className="py-2 px-3 rounded-lg border border-rule text-xs text-ink-muted bg-paper-card"
              >退出</button>
              <span className="text-xs text-ink-muted tabular ml-1">已答 {answeredCount}/{questions.length}</span>
              {unansweredCount > 0 && (
                <span className="text-xs text-vermilion tabular">未答 {unansweredCount}</span>
              )}
              <div className="flex-1" />
              <button
                onClick={() => setConfirmType('submit')}
                className="py-2 px-5 rounded-lg bg-ink text-paper text-xs font-semibold tracking-[0.04em]"
              >交卷评分</button>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ─── 阶段 3：结果 ───
  if (phase === 'result' && questions.length > 0) {
    const correctCount = results.filter(r => r.correct).length
    const rate = results.length > 0 ? Math.round(correctCount / results.length * 100) : 0
    const totalMs = results.reduce((sum, r) => sum + (r.timeMs || 0), 0)
    const timesMs = results.map(r => r.timeMs || 0).filter(t => t > 0)
    const avgMs = timesMs.length > 0 ? totalMs / timesMs.length : 0
    const minMs = timesMs.length > 0 ? Math.min(...timesMs) : 0
    const maxMs = timesMs.length > 0 ? Math.max(...timesMs) : 0

    return (
      <div className="space-y-5 animate-fade-in pb-4">
        <div className="text-center py-6 border-b border-rule">
          <p className="text-xs text-ink-muted tracking-[0.1em]">本次作答成绩</p>
          <p className="font-serif-cn tabular text-[56px] font-bold text-ink leading-none mt-2">
            {rate}<span className="text-xl font-normal text-ink-muted ml-0.5">%</span>
          </p>
          <p className="tabular text-sm text-ink-muted mt-2">
            答对 <strong className="text-pine">{correctCount}</strong> / 共 {results.length} 题
          </p>
          {totalMs > 0 && (
            <div className="flex items-center justify-center gap-4 mt-4 text-xs text-ink-muted tabular">
              <span className="flex items-center gap-1"><Clock size={12} /> 总耗时 {formatTime(totalMs)}</span>
              <span>均速 {formatTimeShort(avgMs)}/题</span>
            </div>
          )}
          {minMs > 0 && maxMs > 0 && (
            <p className="text-[11px] text-ink-faint mt-1 tabular">最快 {formatTimeShort(minMs)} · 最慢 {formatTimeShort(maxMs)}</p>
          )}
        </div>

        <button
          onClick={markAllCorrectMastered}
          className="w-full py-2.5 rounded-lg border border-pine/40 text-xs font-semibold text-pine bg-pine/[0.06] active:bg-pine/10 flex items-center justify-center gap-1.5"
        >
          <CheckCircle2 size={14} /> 将所有做对的标记为已掌握
        </button>

        <div className="flex gap-2.5">
          <button onClick={enterReview}
            className="flex-1 py-2.5 rounded-lg bg-ink text-paper text-xs font-semibold tracking-[0.04em]">
            逐题回顾
          </button>
          <button onClick={clearPractice}
            className="flex-1 py-2.5 rounded-lg border border-rule text-xs font-medium text-ink bg-paper-card">
            再来一轮
          </button>
        </div>
        <button onClick={() => navigate('/')}
          className="w-full py-1.5 text-xs text-ink-faint hover:text-ink underline">返回概览</button>
      </div>
    )
  }

  // ─── 阶段 4：回顾 ───
  if (phase === 'review' && questions.length > 0) {
    const displayItems = results.map((r, i) => {
      const q = questions[i]
      const latest = getLatest(q.id)
      return { result: r, question: q, latest, index: i }
    }).filter(item => {
      if (reviewFilter === 'wrong' && item.result.correct) return false
      return true
    })

    const correctCount = results.filter(r => r.correct).length
    const totalMs = results.reduce((s, r) => s + (r.timeMs || 0), 0)

    return (
      <div className="space-y-3 animate-fade-in pb-4">
        {/* 顶部返回 + 成绩摘要 */}
        <div className="flex items-center justify-between pb-2.5 border-b border-rule">
          <button
            onClick={() => setPhase('result')}
            className="flex items-center gap-1 text-xs text-ink-muted hover:text-ink"
          >
            <ArrowLeft size={14} /> 返回成绩
          </button>
          <div className="flex items-center gap-3 text-xs text-ink-muted tabular">
            <span className="flex items-center gap-1 font-semibold text-ink">
              <Target size={13} className="text-indigoSeal" /> {correctCount}/{results.length}
            </span>
            {totalMs > 0 && (
              <span className="flex items-center gap-1"><Clock size={12} /> {formatTime(totalMs)}</span>
            )}
          </div>
        </div>

        {/* 文本下划线筛选 */}
        <div className="flex gap-5 border-b border-rule text-xs">
          {[
            { v: 'all' as const, label: `全部 (${results.length})` },
            { v: 'wrong' as const, label: `仅错题 (${results.filter(r => !r.correct).length})` },
          ].map(opt => (
            <button
              key={opt.v}
              onClick={() => setReviewFilter(opt.v)}
              className={cn(
                'pb-2 border-b-2 -mb-[1px] tabular transition-colors',
                reviewFilter === opt.v ? 'text-ink font-semibold border-vermilion' : 'text-ink-muted border-transparent'
              )}
            >{opt.label}</button>
          ))}
        </div>

        {/* 题目列表 */}
        <div className="divide-y divide-rule">
          {displayItems.length === 0 ? (
            <p className="text-center text-xs text-ink-faint py-10">没有需要回顾的题目</p>
          ) : (
            displayItems.map(({ result: r, question: q, latest, index }) => {
              const isExpanded = expandedSet.has(index)
              const isStarred = starredSet.has(q.id)
              const isMastered = latest?.mastered ?? q.mastered
              const practiceCount = latest?.reviewCount ?? q.reviewCount ?? 0
              const wrongCount = latest?.practiceWrongCount ?? q.practiceWrongCount ?? 0

              return (
                <div key={index} className="py-2.5">
                  {/* 折叠行 */}
                  <button
                    onClick={() => toggleExpand(index)}
                    className="w-full flex items-center gap-2 text-left py-1"
                  >
                    {r.correct
                      ? <CheckCircle2 size={15} className="text-pine shrink-0" />
                      : <XCircle size={15} className="text-vermilion shrink-0" />
                    }
                    <span className="text-xs font-semibold shrink-0" style={{ color: MODULE_COLORS[q.module] }}>
                      {MODULE_LABELS[q.module]}
                    </span>
                    <span className="text-xs text-ink-muted truncate flex-1">
                      {q.questionStem?.slice(0, 40)}{(q.questionStem?.length ?? 0) > 40 ? '...' : ''}
                    </span>
                    {r.timeMs > 0 && (
                      <span className="text-[11px] text-ink-faint tabular shrink-0">{formatTimeShort(r.timeMs)}</span>
                    )}
                    {isExpanded
                      ? <ChevronDown size={14} className="text-ink-faint shrink-0" />
                      : <ChevronRight size={14} className="text-ink-faint shrink-0" />
                    }
                  </button>

                  {/* 展开内容 */}
                  {isExpanded && (
                    <div className="mt-2.5 pl-3.5 border-l-2 space-y-2.5" style={{ borderColor: r.correct ? '#1F6E52' : '#C93B2B' }}>
                      {q.questionStem && <QuestionStemView stem={q.questionStem} compact />}
                      <div className={cn('text-xs font-semibold tabular', r.correct ? 'text-pine' : 'text-vermilion')}>
                        你的答案：{r.userAnswer || '未作答'} · 正确答案：{q.correctAnswer}
                        {r.timeMs > 0 && <span className="text-ink-faint font-normal ml-2">用时 {formatTimeShort(r.timeMs)}</span>}
                      </div>
                      {q.quickDiagnosis?.rootCause && (
                        <p className="text-xs text-ink leading-relaxed">错因：{q.quickDiagnosis.rootCause}</p>
                      )}
                      {q.quickDiagnosis?.solution && (
                        <p className="text-xs text-ink-muted leading-relaxed whitespace-pre-wrap">{q.quickDiagnosis.solution}</p>
                      )}
                      {practiceCount > 0 && (
                        <p className="text-[11px] text-ink-faint tabular">累计练习：做错 {wrongCount}/{practiceCount} 次</p>
                      )}
                      <div className="flex gap-2 pt-1">
                        <button
                          onClick={() => toggleStar(q.id)}
                          className={cn('flex-1 py-1.5 rounded-md text-xs font-medium border flex items-center justify-center gap-1',
                            isStarred ? 'bg-ochre/10 border-ochre/40 text-ochre' : 'bg-paper-card border-rule text-ink-muted')}
                        >
                          <Star size={12} fill={isStarred ? 'currentColor' : 'none'} /> {isStarred ? '已收藏' : '收藏'}
                        </button>
                        <button
                          onClick={() => markMastered(q.id)}
                          disabled={isMastered}
                          className={cn('flex-1 py-1.5 rounded-md text-xs font-medium border',
                            isMastered ? 'bg-pine/10 border-pine/30 text-pine' : 'bg-paper-card border-rule text-ink-muted')}
                        >{isMastered ? '已掌握' : '标记已掌握'}</button>
                        <button
                          onClick={() => {
                            setReviewCache({
                              questions,
                              results,
                              expandedSet: Array.from(expandedSet),
                              reviewFilter,
                              timestamp: Date.now(),
                            })
                            navigate(`/mistakes/${q.id}`)
                          }}
                          className="py-1.5 px-3 rounded-md text-xs font-medium border border-rule text-ink bg-paper-card"
                        >详情</button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>

        {/* 底部 */}
        <div className="flex gap-2.5 pt-2">
          <button onClick={clearPractice}
            className="flex-1 py-2.5 rounded-lg border border-rule text-xs font-medium text-ink bg-paper-card">
            退出
          </button>
          <button onClick={clearPractice}
            className="flex-1 py-2.5 rounded-lg bg-ink text-paper text-xs font-semibold">
            再来一轮
          </button>
        </div>
      </div>
    )
  }

  // 兜底：状态异常时显示恢复按钮而不是白屏
  return (
    <div className="text-center py-16 animate-fade-in">
      <p className="text-ink-muted text-sm mb-1">页面状态异常</p>
      <p className="text-xs text-ink-faint mb-4">phase={phase} q={questions.length} r={results.length}</p>
      <button
        onClick={() => { clearReviewCache(); clearPractice() }}
        className="px-5 py-2 rounded-lg bg-ink text-paper text-xs font-semibold"
      >返回练习首页</button>
    </div>
  )
}
