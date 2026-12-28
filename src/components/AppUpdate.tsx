import { useEffect, useRef, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { checkUpdate, currentVersion } from '../services/appUpdate'

export function AppUpdate() {
  const pending = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  useEffect(() => () => { pending.current?.abort() }, [])

  async function check() {
    if (pending.current) return
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setStatus('正在查询线上版本…')
    const timeout = window.setTimeout(() => {
      setStatus('更新超时，可能仍在后台下载。请确认网络后再检查。')
      request.abort()
    }, 180_000)
    // Registration.update() itself cannot be cancelled. Stop waiting for it
    // when the user leaves this page or the network stalls.
    const aborted = new Promise<never>((_, reject) => {
      request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true })
    })
    try {
      const result = await Promise.race([checkUpdate(request.signal, setStatus), aborted])
      if (request.signal.aborted) return
      if (result.reload) {
        setStatus('v' + result.version + ' 已就绪，正在切换…')
        window.location.reload()
      } else {
        setStatus('线上 v' + result.version + ' · 已是最新版本')
      }
    } catch (error) {
      if (!request.signal.aborted) {
        setStatus(error instanceof Error && error.name === 'Error'
          ? error.message : '无法完成更新检查，请确认网络连接后重试。')
      }
    } finally {
      clearTimeout(timeout)
      pending.current = null
      setBusy(false)
    }
  }

  return <div>
    <button onClick={check} disabled={busy} aria-busy={busy}
      className="w-full flex items-center gap-3 py-3 text-xs font-medium text-ink hover:bg-paper-deep/50 disabled:opacity-50 px-1 transition-colors">
      {busy ? <Loader2 size={16} className="text-indigoSeal animate-spin" /> : <RefreshCw size={16} className="text-indigoSeal" />}
      检查应用更新
      <span className="ml-auto text-ink-muted tabular">当前 v{currentVersion}</span>
    </button>
    <div role="status" aria-live="polite" className="text-xs text-ink-muted leading-relaxed px-1">
      {status && <p className="pb-3">{status}</p>}
    </div>
  </div>
}
