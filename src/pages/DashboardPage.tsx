import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpRight, Plus, BookOpen } from 'lucide-react'
import { useMistakes } from '../hooks/useMistakes'
import { groupWeakPoints } from '../services/analyticsService'
import { formatDate, formatRelative } from '../lib/dateUtils'
import { dailyReview } from '../services/practice'
import { ALL_MODULES, MODULE_LABELS, MODULE_SHORT_LABELS, MODULE_COLORS, ERROR_TYPE_SHORT_LABELS } from '../lib/constants'
import { buildFullBackup } from '../services/backupService'
import type { ExamModule } from '../models/exam'

export function DashboardPage() {
  const navigate = useNavigate()
  const bankCount = useLiveQuery(() => db.bankQuestions.count(), []) ?? 0
  const inboxCount = useLiveQuery(() => db.inbox.count(), []) ?? 0
  const paperCount = useLiveQuery(() => db.papers.count(), []) ?? 0
  const inboxEntry = (<>
    <button onClick={() => navigate('/bank')} className="w-full flex justify-between text-xs text-pine py-3 border-y border-rule mt-4">
      <span className="font-semibold">文本题库 · 导入与检索</span><span>{bankCount} 题 →</span>
    </button>
    {inboxCount > 0 && <button onClick={() => navigate('/inbox')} className="w-full flex items-center justify-between text-xs text-indigoSeal py-3 border-y border-rule mt-4">
      <span className="font-semibold">收件箱 · 截图与试卷</span>
      <span>{inboxCount ? `${inboxCount} 页待整理` : '批量导入'} →</span>
    </button>}
    {paperCount > 0 && <button onClick={() => navigate('/inbox?tab=papers')}
      className="w-full flex justify-between text-xs text-indigoSeal py-3 border-b border-rule">
      <span className="font-semibold">试卷库 · 原卷与成绩</span><span>{paperCount} 套 →</span>
    </button>}
  </>)
  const mistakes = useMistakes()
  const activeMistakes = mistakes.filter(m => !m.mastered)
  const due = dailyReview(mistakes).questions.length

  const [autoMsg, setAutoMsg] = useState('')

  // 自动备份：每天首次打开时触发
  useEffect(() => {
    const lastBackup = localStorage.getItem('lastAutoBackup')
    const today = formatDate(new Date())
    if (lastBackup !== today && mistakes.length >= 3) {
      const timer = setTimeout(async () => {
        try {
          const backup = await buildFullBackup('错题集_自动备份')
          const url = URL.createObjectURL(backup.blob)
          const a = document.createElement('a')
          a.href = url
          a.download = backup.fileName
          a.click()
          URL.revokeObjectURL(url)
          localStorage.setItem('lastAutoBackup', today)
          setAutoMsg(`已发起备份下载（${backup.summary}），请核对文件`)
          setTimeout(() => setAutoMsg(''), 4000)
        } catch { /* 静默失败，不影响使用 */ }
      }, 1000)
      return () => clearTimeout(timer)
    }
  }, [mistakes.length])

  const totalMistakes = mistakes.length
  const masteredCount = mistakes.filter(m => m.mastered).length
  const masteredRate = totalMistakes > 0 ? Math.round((masteredCount / totalMistakes) * 100) : 0
  const weakPointCount = groupWeakPoints(mistakes).groups.size

  // 各模块待攻克分布
  const moduleCounts: Record<ExamModule, number> = {
    verbal: 0,
    quantitative: 0,
    judgment: 0,
    data_analysis: 0,
    common_knowledge: 0,
    political: 0,
  }
  for (const m of activeMistakes) {
    moduleCounts[m.module] = (moduleCounts[m.module] || 0) + 1
  }
  const maxModuleCount = Math.max(...Object.values(moduleCounts), 1)
  const sortedModules = [...ALL_MODULES].sort((a, b) => moduleCounts[b] - moduleCounts[a])

  const recentMistakes = mistakes.slice(0, 10)

  if (totalMistakes === 0) {
    return (
      <div className="py-16 px-2 text-center animate-fade-in">
        <div className="w-16 h-16 mx-auto mb-5 rounded-xl border border-rule bg-paper-card flex items-center justify-center">
          <BookOpen size={28} strokeWidth={1.6} className="text-ink-muted" />
        </div>
        <h2 className="font-serif-cn text-xl font-bold text-ink tracking-[0.04em] mb-1.5">
          {bankCount ? '文本题库已有 ' + bankCount + ' 题' : paperCount ? '已保存 ' + paperCount + ' 套试卷' : '错题集尚为空白'}
        </h2>
        <p className="text-xs text-ink-muted mb-7 leading-relaxed">
          {bankCount ? '打开试卷，挑选需要复习的题目加入错题本。' : paperCount ? '原卷和成绩已归档。需要复习时，从试卷库挑选错题。' : '可直接手动记错题，或在文本题库导入 PDF、拍照和粘贴文字。'}
        </p>
        <button
          onClick={() => navigate('/log')}
          className="inline-flex items-center gap-2 px-6 py-3 bg-ink text-paper rounded-lg text-sm font-semibold tracking-[0.04em] active:scale-[0.98] transition-transform"
        >
          <Plus size={16} strokeWidth={2.2} /> 手动记错题
        </button>
        {inboxEntry}
      </div>
    )
  }

  return (
    <div className="animate-fade-in pb-4">
      {/* 封面大字核心区 */}
      <section className="pt-1 pb-6 border-b border-rule">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="text-[11px] text-ink-muted tracking-[0.08em]">已攻克比例</p>
            <div className="font-serif-cn tabular text-[56px] font-bold leading-none tracking-[-0.03em] text-ink mt-1.5">
              {masteredRate}
              <span className="text-xl font-normal text-ink-muted ml-0.5">%</span>
            </div>
          </div>
          <div className="text-right pb-1.5">
            <p className="tabular text-sm font-semibold text-vermilion">
              {activeMistakes.length} 题待攻克
            </p>
            <p className="tabular text-xs text-ink-muted mt-1">
              共收录 {totalMistakes} 题 · {weakPointCount} 处薄弱
            </p>
          </div>
        </div>

        {/* 极细墨线进度条 + 朱砂节点 */}
        <div className="relative h-[2px] bg-rule my-5">
          <div
            className="h-full bg-indigoSeal transition-all duration-500"
            style={{ width: `${masteredRate}%` }}
          />
          <span
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-vermilion border-2 border-paper transition-all duration-500"
            style={{ left: `${masteredRate}%` }}
          />
        </div>

        {/* 主行动按钮 */}
        <div className="flex gap-2.5">
          <button
            onClick={() => navigate('/review')}
            className="flex-1 bg-ink text-paper px-4 py-3 rounded-lg text-[13px] font-semibold tracking-[0.04em] flex items-center justify-between active:scale-[0.98] transition-transform"
          >
            <span>{due ? `今日复习 · ${due} 题` : '开启今日刷题'}</span>
            <ArrowUpRight size={16} strokeWidth={2} />
          </button>
          <button
            onClick={() => navigate('/bank')}
            className="px-4 py-3 rounded-lg border-[1.2px] border-ink text-ink text-[13px] font-semibold flex items-center gap-1.5 hover:bg-paper-deep active:scale-[0.98] transition-all"
          >
            <Plus size={15} strokeWidth={2.2} /> 录题
          </button>
        </div>
      </section>

      {inboxEntry}
      {/* 各科遗漏（印刷目录式双列） */}
      <section className="py-5 border-b border-rule">
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="font-serif-cn text-[14px] font-bold tracking-[0.06em] text-ink">
            各科遗漏
          </h2>
          <span className="text-[11px] text-ink-faint">按待攻克计</span>
        </div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-2.5">
          {sortedModules.map(mod => {
            const count = moduleCounts[mod]
            const isHot = count > 0 && count === maxModuleCount && activeMistakes.length > 0
            return (
              <button
                key={mod}
                onClick={() => navigate('/mistakes', { state: { module: mod } })}
                className="flex items-center justify-between py-1.5 border-b border-dashed border-rule text-left group"
              >
                <span className="flex items-center gap-2 text-[13px] transition-colors group-hover:text-ink" style={{ color: count > 0 ? '#181A1B' : '#9B9890' }}>
                  <span
                    className="w-1.5 h-1.5 rounded-[1.5px] shrink-0"
                    style={{ backgroundColor: MODULE_COLORS[mod], opacity: count > 0 ? 1 : 0.35 }}
                  />
                  {MODULE_SHORT_LABELS[mod]}
                </span>
                <span className={`font-serif-cn tabular text-[15px] font-bold ${isHot ? 'text-vermilion' : count > 0 ? 'text-ink' : 'text-ink-faint'}`}>
                  {count}
                </span>
              </button>
            )
          })}
        </div>
      </section>

      {/* 近期摘录（细线装订清单流） */}
      {recentMistakes.length > 0 && (
        <section className="pt-5">
          <div className="flex items-baseline justify-between mb-2">
            <h2 className="font-serif-cn text-[14px] font-bold tracking-[0.06em] text-ink">
              近期摘录
            </h2>
            <button
              onClick={() => navigate('/mistakes')}
              className="text-xs text-indigoSeal font-medium hover:underline"
            >
              全部 {totalMistakes} 题
            </button>
          </div>
          <div className="divide-y divide-rule">
            {recentMistakes.map(m => (
              <div
                key={m.id}
                onClick={() => navigate(`/mistakes/${m.id}`)}
                className="py-3 flex items-start gap-3 cursor-pointer active:bg-paper-deep/60 transition-colors -mx-2 px-2 rounded-md"
              >
                <span
                  className="w-[2.5px] h-8 rounded-full mt-0.5 shrink-0"
                  style={{ backgroundColor: MODULE_COLORS[m.module] }}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[13.5px] font-semibold text-ink truncate">
                      {m.knowledgePoint || m.subCategory || '未标注考点'}
                    </p>
                    <span className="text-[11px] text-ink-faint shrink-0 tabular">
                      {formatRelative(m.createdAt)}
                    </span>
                  </div>
                  <p className="text-[11.5px] text-ink-muted mt-0.5 truncate">
                    <span className="font-medium" style={{ color: MODULE_COLORS[m.module] }}>
                      {MODULE_LABELS[m.module]}
                    </span>
                    <span className="mx-1.5 text-rule">|</span>
                    <span>{ERROR_TYPE_SHORT_LABELS[m.errorType]}</span>
                    {m.mastered && (
                      <>
                        <span className="mx-1.5 text-rule">|</span>
                        <span className="text-pine font-medium">已掌握</span>
                      </>
                    )}
                    {m.source && (
                      <>
                        <span className="mx-1.5 text-rule">|</span>
                        <span>{m.source}</span>
                      </>
                    )}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 自动备份提示 */}
      {autoMsg && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-20 z-50 bg-ink text-paper px-5 py-2.5 rounded-lg text-xs font-medium shadow-lg animate-fade-in whitespace-nowrap">
          {autoMsg}
        </div>
      )}
    </div>
  )
}
