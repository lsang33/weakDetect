import { NavLink, useLocation } from 'react-router-dom'
import { LayoutDashboard, BookOpen, ScanLine, BarChart3, Target } from 'lucide-react'
import { cn } from '../../lib/cn'

const tabs = [
  { to: '/', icon: LayoutDashboard, label: '概览' },
  { to: '/mistakes', icon: BookOpen, label: '错题本' },
  { to: '/bank', icon: ScanLine, label: '收录' },
  { to: '/analytics', icon: BarChart3, label: '分析' },
  { to: '/review', icon: Target, label: '练习' },
]

export function BottomNav() {
  const location = useLocation()

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 bg-paper/95 backdrop-blur-md border-t border-rule safe-area-bottom">
      <div className="flex items-center justify-around h-14 max-w-lg mx-auto">
        {tabs.map(({ to, icon: Icon, label }) => {
          const isActive = to === '/'
            ? location.pathname === '/'
            : location.pathname.startsWith(to) || (to === '/bank' && ['/inbox','/log'].includes(location.pathname)) || (to === '/analytics' && location.pathname.startsWith('/batch'))
          return (
            <NavLink
              key={to}
              to={to}
              className={cn(
                'relative flex flex-col items-center justify-center gap-0.5 w-16 h-full transition-colors',
                isActive ? 'text-ink' : 'text-ink-faint hover:text-ink-muted'
              )}
            >
              {isActive && (
                <span className="absolute top-0 left-1/2 -translate-x-1/2 w-5 h-[2px] bg-vermilion rounded-b-full" />
              )}
              <Icon size={19} strokeWidth={isActive ? 2.1 : 1.7} />
              <span className={cn('text-[10px] tracking-[0.04em]', isActive ? 'font-semibold' : 'font-normal')}>
                {label}
              </span>
            </NavLink>
          )
        })}
      </div>
    </nav>
  )
}
