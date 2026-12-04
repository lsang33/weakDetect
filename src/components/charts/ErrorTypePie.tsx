import { useMemo } from 'react'
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts'
import { ERROR_TYPE_LABELS, ERROR_TYPE_COLORS } from '../../lib/constants'
import type { ErrorType } from '../../models/exam'

interface ErrorTypePieProps {
  data: Record<ErrorType, number>
}

export function ErrorTypePie({ data }: ErrorTypePieProps) {
  const chartData = useMemo(() => {
    const entries = Object.entries(data) as [ErrorType, number][]
    return entries
      .filter(([, count]) => count > 0)
      .map(([errorType, count]) => ({
        name: ERROR_TYPE_LABELS[errorType],
        value: count,
        color: ERROR_TYPE_COLORS[errorType],
      }))
  }, [data])

  if (chartData.length === 0) {
    return <div className="text-center text-ink-faint py-8 text-xs">暂无数据</div>
  }

  return (
    <div className="w-full">
      <ResponsiveContainer width="100%" height={200}>
        <PieChart>
          <Pie
            data={chartData}
            cx="50%"
            cy="50%"
            innerRadius={48}
            outerRadius={76}
            paddingAngle={3}
            dataKey="value"
          >
            {chartData.map((entry, index) => (
              <Cell key={`cell-${index}`} fill={entry.color} stroke="#F7F5F0" strokeWidth={2} />
            ))}
          </Pie>
          <Tooltip
            contentStyle={{ backgroundColor: '#FDFCF9', borderColor: '#E4DFD5', borderRadius: 8, fontSize: 12 }}
            formatter={(value, name) => [`${value} 次`, name]}
          />
        </PieChart>
      </ResponsiveContainer>
      {/* 图例 */}
      <div className="flex flex-wrap justify-center gap-x-4 gap-y-1.5 mt-1">
        {chartData.map(entry => (
          <div key={entry.name} className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-[2px]" style={{ backgroundColor: entry.color }} />
            <span className="text-xs text-ink-muted tabular">{entry.name} {entry.value}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
