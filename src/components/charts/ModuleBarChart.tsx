import { useMemo } from 'react'
import { BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts'
import { MODULE_SHORT_LABELS, MODULE_COLORS } from '../../lib/constants'
import type { ModuleStats } from '../../models/analytics'

interface ModuleBarChartProps {
  moduleStats: ModuleStats[]
}

export function ModuleBarChart({ moduleStats }: ModuleBarChartProps) {
  const data = useMemo(() => {
    return moduleStats.map(ms => ({
      name: MODULE_SHORT_LABELS[ms.module],
      mistakes: ms.totalMistakes - ms.masteredCount,
      mastered: ms.masteredCount,
      fill: MODULE_COLORS[ms.module],
    }))
  }, [moduleStats])

  return (
    <div className="w-full">
      <ResponsiveContainer width="100%" height={210}>
        <BarChart data={data} barCategoryGap="30%">
          <CartesianGrid strokeDasharray="3 3" stroke="#E4DFD5" vertical={false} />
          <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#6B6E70' }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 11, fill: '#9B9890' }} axisLine={false} tickLine={false} width={28} />
          <Tooltip
            cursor={{ fill: 'rgba(24,26,27,0.04)' }}
            contentStyle={{ backgroundColor: '#FDFCF9', borderColor: '#E4DFD5', borderRadius: 8, fontSize: 12 }}
            formatter={(value, name) => [
              `${value} 题`,
              name === 'mistakes' ? '待攻克' : '已掌握',
            ]}
          />
          <Bar dataKey="mistakes" radius={[3, 3, 0, 0]}>
            {data.map((entry, index) => (
              <Cell key={`cell-${index}`} fill={entry.fill} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
