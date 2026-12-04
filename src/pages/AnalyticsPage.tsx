import { useNavigate } from 'react-router-dom'
import { TrendingUp, TrendingDown, Minus, AlertTriangle, ArrowUpRight, Layers } from 'lucide-react'
import { useAnalytics } from '../hooks/useAnalytics'
import { ErrorTypePie } from '../components/charts/ErrorTypePie'
import { ModuleBarChart } from '../components/charts/ModuleBarChart'
import { TrendLineChart } from '../components/charts/TrendLineChart'
import { MODULE_SHORT_LABELS, MODULE_COLORS } from '../lib/constants'
import { cn } from '../lib/cn'
import type { WeakPoint } from '../models/analytics'

function TrendIcon({ trend }: { trend: WeakPoint['trend'] }) {
  switch (trend) {
    case 'improving': return <TrendingUp size={13} className="text-pine" />
    case 'worsening': return <TrendingDown size={13} className="text-vermilion" />
    default: return <Minus size={13} className="text-ink-faint" />
  }
}

export function AnalyticsPage() {
  const navigate = useNavigate()
  const analytics = useAnalytics()

  if (!analytics) {
    return (
      <div className="text-center py-16 animate-fade-in">
        <div className="w-14 h-14 mx-auto mb-4 rounded-xl border border-rule bg-paper-card flex items-center justify-center">
          <AlertTriangle size={24} className="text-ink-muted" strokeWidth={1.6} />
        </div>
        <h2 className="font-serif-cn text-lg font-bold text-ink mb-1">暂无分析数据</h2>
        <p className="text-xs text-ink-muted">录入错题后，这里会自动生成统计脉络</p>
      </div>
    )
  }

  const { moduleStats, topWeakPoints, errorTypeBreakdown, weeklyTrend, totalMistakes, activeMistakes, masteredMistakes } = analytics

  return (
    <div className="space-y-5 animate-fade-in pb-4">
      {/* 顶部核心数据栏 */}
      <section className="pb-5 border-b border-rule">
        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="py-1">
            <p className="font-serif-cn tabular text-3xl font-bold text-ink">{totalMistakes}</p>
            <p className="text-[11px] text-ink-muted mt-1">总收录</p>
          </div>
          <div className="py-1 border-x border-rule">
            <p className="font-serif-cn tabular text-3xl font-bold text-vermilion">{activeMistakes}</p>
            <p className="text-[11px] text-ink-muted mt-1">待攻克</p>
          </div>
          <div className="py-1">
            <p className="font-serif-cn tabular text-3xl font-bold text-pine">{masteredMistakes}</p>
            <p className="text-[11px] text-ink-muted mt-1">已掌握</p>
          </div>
        </div>

        {/* 综合分析入口 */}
        <button
          onClick={() => navigate('/batch')}
          className="mt-4 w-full py-3 px-4 rounded-lg bg-ink text-paper text-xs font-semibold tracking-[0.04em] flex items-center justify-between active:scale-[0.98] transition-transform"
        >
          <span className="flex items-center gap-2">
            <Layers size={15} /> AI 综合分析 · 跨题聚类共性弱点
          </span>
          <ArrowUpRight size={15} />
        </button>
      </section>

      {/* 各模块待攻克分布 */}
      <section className="pb-5 border-b border-rule">
        <h2 className="font-serif-cn text-sm font-bold text-ink tracking-[0.06em] mb-3">各科待攻克分布</h2>
        <ModuleBarChart moduleStats={moduleStats} />
      </section>

      {/* 每周趋势 */}
      {weeklyTrend.length > 0 && (
        <section className="pb-5 border-b border-rule">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="font-serif-cn text-sm font-bold text-ink tracking-[0.06em]">近八周走势</h2>
            <div className="flex items-center gap-3 text-[11px] text-ink-muted">
              <span className="flex items-center gap-1"><span className="w-2 h-[2px] bg-vermilion inline-block" /> 新增</span>
              <span className="flex items-center gap-1"><span className="w-2 h-[2px] bg-pine inline-block" /> 已复习</span>
            </div>
          </div>
          <TrendLineChart data={weeklyTrend} />
        </section>
      )}

      {/* 错误类型分布 */}
      <section className="pb-5 border-b border-rule">
        <h2 className="font-serif-cn text-sm font-bold text-ink tracking-[0.06em] mb-2">错因构成</h2>
        <ErrorTypePie data={errorTypeBreakdown} />
      </section>

      {/* 薄弱知识点 Top 10 */}
      {topWeakPoints.length > 0 && (
        <section>
          <div className="flex items-baseline justify-between mb-2">
            <h2 className="font-serif-cn text-sm font-bold text-ink tracking-[0.06em]">薄弱考点排行</h2>
            <span className="text-[11px] text-ink-faint">已排除存疑题</span>
          </div>
          <div className="divide-y divide-rule">
            {topWeakPoints.slice(0, 10).map((wp, index) => (
              <div key={wp.knowledgePoint} className="flex items-center gap-3 py-2.5">
                <span className={cn(
                  'font-serif-cn tabular w-5 text-center text-sm font-bold shrink-0',
                  index < 3 ? 'text-vermilion' : 'text-ink-faint'
                )}>
                  {String(index + 1).padStart(2, '0')}
                </span>
                <span
                  className="w-[2.5px] h-7 rounded-full shrink-0"
                  style={{ backgroundColor: MODULE_COLORS[wp.module] }}
                />
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-semibold text-ink truncate">{wp.knowledgePoint}</p>
                  <p className="text-[11px] text-ink-muted mt-0.5 tabular">
                    <span className="font-medium" style={{ color: MODULE_COLORS[wp.module] }}>{MODULE_SHORT_LABELS[wp.module]}</span>
                    <span className="mx-1.5 text-rule">|</span>
                    错误 {wp.mistakeCount} 次
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <TrendIcon trend={wp.trend} />
                  <span className="font-serif-cn tabular text-xs font-bold text-ink">{wp.score}分</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
