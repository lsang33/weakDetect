import { Component, lazy, Suspense, useEffect } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { MobileShell } from './components/layout/MobileShell'
import { DashboardPage } from './pages/DashboardPage'
import { db } from './db/database'

const BankPage = lazy(() => import('./pages/BankPage').then(m => ({ default: m.BankPage })))
const InboxPage = lazy(() => import('./pages/InboxPage').then(m => ({ default: m.InboxPage })))
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage').then(m => ({ default: m.AnalyticsPage })))
const PracticePage = lazy(() => import('./pages/PracticePage').then(m => ({ default: m.PracticePage })))
const BatchAnalysisPage = lazy(() => import('./pages/BatchAnalysisPage').then(m => ({ default: m.BatchAnalysisPage })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then(m => ({ default: m.SettingsPage })))
const MistakeLogPage = lazy(() => import('./pages/MistakeLogPage').then(m => ({ default: m.MistakeLogPage })))
const MistakeDetailPage = lazy(() => import('./pages/MistakeDetailPage').then(m => ({ default: m.MistakeDetailPage })))
const MistakeListPage = lazy(() => import('./pages/MistakeListPage').then(m => ({ default: m.MistakeListPage })))

/** 一次性补齐旧数据缺失的 updatedAt */
function useMigrateUpdatedAt() {
  useEffect(() => {
    const done = localStorage.getItem('updatedAtMigrationDone')
    if (done) return
    ;(async () => {
      const all = await db.mistakes.toArray()
      for (const m of all) {
        if (!m.updatedAt) {
          await db.mistakes.update(m.id, {
            updatedAt: m.reviewedAt || m.createdAt,
          })
        }
      }
      localStorage.setItem('updatedAtMigrationDone', '1')
    })()
  }, [])
}

class ErrorBoundary extends Component<{ children: React.ReactNode }, { error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { error: null }
  }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 40, fontFamily: 'monospace', fontSize: 14, color: '#dc2626', background: '#fff', minHeight: '100vh' }}>
          <h2 style={{ fontSize: 18, marginBottom: 12 }}>App Crashed</h2>
          <a href="/weakDetect/" className="underline">返回概览</a> · <a href="/weakDetect/settings" className="underline">前往备份</a>
          <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', background: '#fef2f2', padding: 12, borderRadius: 8, maxHeight: '80vh', overflow: 'auto' }}>
            {this.state.error.message}
            {'\n\n'}
            {this.state.error.stack}
          </pre>
        </div>
      )
    }
    return this.props.children
  }
}

export default function App() {
  useMigrateUpdatedAt()
  useEffect(() => {
    let closed = false
    let stop: (() => void) | undefined
    import('./services/worker').then(({ startWorker }) => { if (!closed) stop = startWorker() })
    return () => { closed = true; stop?.() }
  }, [])
  return (
    <ErrorBoundary>
      <BrowserRouter basename="/weakDetect">
        <Suspense fallback={<p className="text-center text-sm text-ink-muted py-16">正在加载…</p>}>
          <Routes>
            <Route element={<MobileShell />}>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/bank" element={<BankPage />} />
              <Route path="/inbox" element={<InboxPage />} />
              <Route path="/log" element={<MistakeLogPage />} />
              <Route path="/mistakes" element={<MistakeListPage />} />
              <Route path="/mistakes/:id" element={<MistakeDetailPage />} />
              <Route path="/analytics" element={<AnalyticsPage />} />
              <Route path="/review" element={<PracticePage />} />
              <Route path="/batch" element={<BatchAnalysisPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Route>
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ErrorBoundary>
  )
}
