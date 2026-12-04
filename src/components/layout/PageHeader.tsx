import type { ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'
import { cn } from '../../lib/cn'

interface PageHeaderProps {
  title: string
  subtitle?: string
  showSeal?: boolean
  onBack?: () => void
  actions?: ReactNode
  wide?: boolean
  className?: string
}

export function PageHeader({ title, subtitle, showSeal, onBack, actions, wide, className }: PageHeaderProps) {
  return (
    <header className={cn('sticky top-0 z-30 bg-paper/90 backdrop-blur-md border-b border-rule px-4 py-3 safe-area-top', className)}>
      <div className={cn('flex items-center justify-between mx-auto gap-2', wide ? 'max-w-lg md:max-w-2xl' : 'max-w-lg')}>
        <div className="flex items-center gap-2.5 flex-1 min-w-0">
          {onBack && (
            <button
              onClick={onBack}
              aria-label="返回"
              className="p-1 -ml-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-paper-deep transition-colors shrink-0"
            >
              <ChevronLeft size={20} strokeWidth={2} />
            </button>
          )}
          {showSeal && (
            <span
              className="font-serif-cn inline-flex items-center justify-center w-6 h-6 border-[1.5px] border-vermilion text-vermilion text-xs font-bold rounded-[4px] shrink-0 select-none"
              aria-hidden="true"
            >
              集
            </span>
          )}
          <div className="min-w-0">
            <h1 className="font-serif-cn text-[17px] font-bold tracking-[0.06em] text-ink truncate leading-tight">
              {title}
            </h1>
            {subtitle && (
              <p className="text-[11px] text-ink-muted mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
        </div>
        {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
      </div>
    </header>
  )
}
