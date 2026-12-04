import { useMemo } from 'react'
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts'
import { format } from 'date-fns'
import type { WeeklyTrendPoint } from '../../models/analytics'

interface TrendLineChartProps {
  data: WeeklyTrendPoint[]
}

export function TrendLineChart({ data }: TrendLineChartProps) {
  const chartData = useMemo(() => {
    return data.map(d => ({
      week: format(d.weekStart, 'M/d'),
      logged: d.mistakesLogged,
      reviewed: d.mistakesReviewed,
    }))
  }, [data])

  if (chartData.length === 0) {
    return <div className="text-center text-ink-faint py-8 text-xs">暂无趋势数据</div>
  }

  return (
    <div className="w-full">
      <ResponsiveContainer width="100%" height={195}>
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke="#E4DFD5" vertical={false} />
          <XAxis dataKey="week" tick={{ fontSize: 11, fill: '#9B9890' }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 11, fill: '#9B9890' }} axisLine={false} tickLine={false} width={28} />
          <Tooltip
            contentStyle={{ backgroundColor: '#FDFCF9', borderColor: '#E4DFD5', borderRadius: 8, fontSize: 12 }}
          />
          <Line
            type="monotone"
            dataKey="logged"
            stroke="#C93B2B"
            strokeWidth={2}
            dot={{ r: 3, fill: '#C93B2B' }}
            name="新增错题"
          />
          <Line
            type="monotone"
            dataKey="reviewed"
            stroke="#1F6E52"
            strokeWidth={2}
            dot={{ r: 3, fill: '#1F6E52' }}
            name="已复习"
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
