import { useMemo } from 'react'
import { cn } from '../lib/cn'

interface QuestionStemViewProps {
  stem: string
  className?: string
  compact?: boolean
}

type Block =
  | { type: 'text'; content: string }
  | { type: 'table'; headers: string[]; rows: string[][] }

function parseTableRow(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|')) s = s.slice(0, -1)
  return s.split('|').map(cell => cell.trim())
}

function isSeparatorLine(line: string): boolean {
  const s = line.trim()
  if (!s.includes('-')) return false
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(s)
}

function parseStemBlocks(stem: string): Block[] {
  const lines = stem.split('\n')
  const blocks: Block[] = []
  let textBuf: string[] = []

  const flushText = () => {
    if (textBuf.length > 0) {
      const content = textBuf.join('\n')
      if (content.trim()) {
        blocks.push({ type: 'text', content })
      }
      textBuf = []
    }
  }

  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const nextLine = lines[i + 1]
    if (line.includes('|') && nextLine !== undefined && isSeparatorLine(nextLine)) {
      flushText()
      const headers = parseTableRow(line)
      const rows: string[][] = []
      i += 2
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(parseTableRow(lines[i]))
        i++
      }
      blocks.push({ type: 'table', headers, rows })
      continue
    }
    textBuf.push(line)
    i++
  }

  flushText()
  return blocks
}

/** 题干渲染器：普通文字用衬线阅读排版，自动把 Markdown 表格渲染为印刷细线表 */
export function QuestionStemView({ stem, className, compact = false }: QuestionStemViewProps) {
  const blocks = useMemo(() => parseStemBlocks(stem), [stem])
  const hasTable = blocks.some(b => b.type === 'table')

  if (!hasTable) {
    return (
      <p className={cn(
        'font-serif-cn text-ink whitespace-pre-wrap tracking-[0.01em]',
        compact ? 'text-[14px] leading-[1.8]' : 'text-[15.5px] leading-[1.85]',
        className
      )}>
        {stem}
      </p>
    )
  }

  return (
    <div className={cn('space-y-3', className)}>
      {blocks.map((block, idx) => {
        if (block.type === 'text') {
          return (
            <p
              key={idx}
              className={cn(
                'font-serif-cn text-ink whitespace-pre-wrap tracking-[0.01em]',
                compact ? 'text-[14px] leading-[1.8]' : 'text-[15.5px] leading-[1.85]'
              )}
            >
              {block.content}
            </p>
          )
        }

        return (
          <div
            key={idx}
            className="w-full overflow-x-auto rounded-md border border-rule bg-paper-card"
          >
            <table className="w-full border-collapse text-left tabular text-xs">
              <thead>
                <tr className="bg-paper-deep/80 border-b border-rule">
                  {block.headers.map((h, hi) => (
                    <th
                      key={hi}
                      className="px-2.5 py-2 font-semibold text-ink whitespace-nowrap border-r border-rule last:border-r-0"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {block.rows.map((row, ri) => (
                  <tr key={ri} className={ri % 2 === 1 ? 'bg-paper/50' : ''}>
                    {block.headers.map((_, ci) => (
                      <td
                        key={ci}
                        className="px-2.5 py-1.5 text-ink whitespace-nowrap border-r border-rule last:border-r-0"
                      >
                        {row[ci] ?? ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      })}
    </div>
  )
}
