import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Settings } from 'lucide-react'
import { BottomNav } from './BottomNav'
import { PageHeader } from './PageHeader'
import { FAB } from './FAB'
import { useMemo } from 'react'

interface PageMeta {
  title: string
  subtitle?: string
  showSeal?: boolean
  showFAB: boolean
  showSettings?: boolean
  showBack?: boolean
  wide?: boolean
}

const pageConfig: Record<string, PageMeta> = {
  '/': { title: '错题集', showSeal: true, showFAB: false, showSettings: true },
  '/bank': { title: '文本题库', showFAB: false, showSettings: true, wide: true },
  '/inbox': { title: '收录', showFAB: false, showSettings: true, wide: true },
  '/log': { title: '录入错题', subtitle: '以题溯因，逐项攻克', showFAB: false },
  '/mistakes': { title: '错题本', showFAB: true },
  '/analytics': { title: '统计分析', showFAB: false },
  '/review': { title: '专项练习', showFAB: false, wide: true },
  '/batch': { title: '综合分析', subtitle: '按模块跨题聚类共性弱点', showFAB: false, showBack: true },
  '/settings': { title: '设置与备份', showFAB: false, showBack: true },
}

export function MobileShell() {
  const location = useLocation()
  const navigate = useNavigate()
  const config = useMemo<PageMeta>(() => {
    if (location.pathname.startsWith('/mistakes/') && location.pathname !== '/mistakes') {
      return { title: '错题详情', showFAB: false, showSettings: false, wide: true }
    }
    return pageConfig[location.pathname] || { title: '错题集', showFAB: false }
  }, [location.pathname])

  return (
    <div className="min-h-screen">
      <PageHeader
        title={config.title}
        subtitle={config.subtitle}
        showSeal={config.showSeal}
        wide={config.wide}
        onBack={config.showBack ? () => navigate(-1) : undefined}
        actions={config.showSettings ? (
          <button
            onClick={() => navigate('/settings')}
            aria-label="设置"
            className="p-1.5 -mr-1 rounded-lg text-ink-muted hover:text-ink hover:bg-paper-deep transition-colors"
          >
            <Settings size={19} strokeWidth={1.8} />
          </button>
        ) : undefined}
      />
      <main className={config.wide ? 'pb-24 pt-3 max-w-lg md:max-w-2xl mx-auto px-4' : 'pb-24 pt-3 max-w-lg mx-auto px-4'}>
        <Outlet />
      </main>
      {config.showFAB && <FAB />}
      <BottomNav />
    </div>
  )
}
