// Only compare public shell metadata. A tab can still be running the previous
// bundle after a new worker claims it, even when update() finds no changes.
const base = import.meta.env.BASE_URL
const versionOf = (doc: Document) =>
  doc.querySelector<HTMLMetaElement>('meta[name="weakdetect-version"]')?.content
const entryOf = (doc: Document) =>
  doc.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src')
export const currentVersion = versionOf(document) ?? '开发版'

async function readShell(online: boolean, signal: AbortSignal) {
  // Workbox serves the canonical URL from the active precache. A unique,
  // non-tracking parameter bypasses that route for the network check.
  const query = online ? '?wd_update=' + Date.now() : ''
  const response = await fetch(base + 'index.html' + query, { cache: 'no-store', signal })
  if (!response.ok) throw new Error('无法读取版本信息，请稍后重试。')
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html')
  const version = versionOf(doc)
  const entry = entryOf(doc)
  if (!entry || !version) throw new Error('版本信息不完整，请稍后再检查。')
  return { version, entry }
}

function waitForControl(reg: ServiceWorkerRegistration, worker: ServiceWorker, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    function finish(error?: Error) {
      worker.removeEventListener('statechange', inspect)
      navigator.serviceWorker.removeEventListener('controllerchange', inspect)
      signal.removeEventListener('abort', cancel)
      if (error) reject(error)
      else resolve()
    }
    function cancel() { finish(signal.reason) }
    function inspect() {
      if (worker.state === 'redundant') {
        finish(new Error('新版安装失败，当前页面已保留。请检查网络和设备剩余空间后重试。'))
      } else if (worker.state === 'installed') {
        worker.postMessage({ type: 'SKIP_WAITING' })
      } else if (worker.state === 'activated' && reg.active === worker &&
                 navigator.serviceWorker.controller === worker) {
        finish()
      }
    }
    worker.addEventListener('statechange', inspect)
    navigator.serviceWorker.addEventListener('controllerchange', inspect)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    else inspect()
  })
}

export async function checkUpdate(signal: AbortSignal, report: (text: string) => void) {
  const sw = navigator.serviceWorker
  if (!sw || !import.meta.env.PROD) throw new Error('此环境不支持自动更新，请联网重新打开应用。')
  const online = await readShell(true, signal)
  signal.throwIfAborted()
  const current = entryOf(document)
  const versions = '线上 v' + online.version
  report(versions + ' · 正在检查离线资源…')
  const reg = await sw.getRegistration(base) ?? await sw.register(base + 'sw.js', { scope: base })
  signal.throwIfAborted()
  // Joining an existing install avoids restarting a slow download.
  if (!reg.installing && !reg.waiting && reg.active?.state !== 'activating') await reg.update()
  signal.throwIfAborted()
  const worker = reg.installing ?? reg.waiting ?? reg.active
  if (!worker) throw new Error('未能启用离线资源，请联网重试。')
  if (worker.state !== 'activated' || sw.controller !== worker) {
    report(versions + ' · 正在下载并安装，请保持页面打开…')
    await waitForControl(reg, worker, signal)
  }
  const active = await readShell(false, signal)
  if (active.version !== online.version || active.entry !== online.entry ||
      reg.active !== worker || sw.controller !== worker || reg.installing || reg.waiting) {
    throw new Error(versions + ' · 新版资源尚未同步完成，请稍后重试。')
  }
  // The hashed entry changes on rebuilds even if the release number is reused.
  return { version: online.version, reload: current !== active.entry || currentVersion !== active.version }
}
