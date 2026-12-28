import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { mergeBackup, parseBackup, tableNames, type Backup } from '../services/importService'
import { Download, Upload, Trash2, Info, Key, Eye, EyeOff, Save, CheckCircle, XCircle, Loader2, FileText, Share2, RefreshCw } from 'lucide-react'
import { useMistakes } from '../hooks/useMistakes'
import { db } from '../db/database'
import { MODULE_LABELS } from '../lib/constants'
import { validateQwenKey } from '../services/diagnoseService'
import { validateDeepseekKey, getDsModelName } from '../services/deepseekService'
import { buildFullBackup, clearAllDatabaseData } from '../services/backupService'

function ApiSettings() {
  const [dashScopeKey, setDashScopeKey] = useState(() => localStorage.getItem('dashscope_key') || '')
  const [deepseekKey, setDeepseekKey] = useState(() => localStorage.getItem('deepseek_key') || '')
  const [diagModel, setDiagModel] = useState(() => localStorage.getItem('diag_model') || 'qwen')
  const [diagStyle, setDiagStyle] = useState(() => localStorage.getItem('diag_style') || 'compact')
  const [dsModel, setDsModel] = useState(() => getDsModelName())
  const [showDash, setShowDash] = useState(false)
  const [showDS, setShowDS] = useState(false)
  const [msg, setMsg] = useState('')
  const [validating, setValidating] = useState(false)
  const [dashValid, setDashValid] = useState<boolean | null>(null)
  const [dsValid, setDSValid] = useState<boolean | null>(null)

  async function saveKeys() {
    setValidating(true)
    setMsg('')
    setDashValid(null)
    setDSValid(null)

    const dk = dashScopeKey.trim()
    const dsk = deepseekKey.trim()

    const results = await Promise.all([
      dk ? validateQwenKey(dk).then(ok => { setDashValid(ok); return ok }).catch(() => { setDashValid(false); return false }) : Promise.resolve(null),
      dsk ? validateDeepseekKey(dsk, dsModel).then(ok => { setDSValid(ok); return ok }).catch(() => { setDSValid(false); return false }) : Promise.resolve(null),
    ])

    if (results.includes(false)) {
      setValidating(false)
      setMsg('验证失败，原设置未更改。请检查网络、模型权限和密钥。')
      return
    }
    localStorage.setItem('dashscope_key', dk)
    localStorage.setItem('deepseek_key', dsk)
    localStorage.setItem('diag_model', diagModel)
    localStorage.setItem('diag_style', diagStyle)
    localStorage.setItem('ds_model', dsModel)

    setValidating(false)
    setMsg('API 设置已保存')
    setTimeout(() => setMsg(''), 2000)
  }

  return (
    <section className="pb-5 border-b border-rule">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Key size={15} className="text-indigoSeal" />
          <h2 className="font-serif-cn text-sm font-bold text-ink tracking-[0.06em]">AI 服务配置</h2>
        </div>
        <button
          onClick={saveKeys}
          disabled={validating}
          className="flex items-center gap-1 text-xs font-semibold text-paper bg-ink px-3 py-1.5 rounded-md disabled:opacity-50"
        >
          {validating ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
          {validating ? '验证中...' : '保存'}
        </button>
      </div>

      <div className="space-y-3.5">
        <div>
          <label className="text-xs font-medium text-ink-muted mb-1 block">
            通义千问 API Key（拍照识题）
            <span className="text-ink-faint ml-1">dashscope.aliyun.com</span>
          </label>
          <div className="relative">
            <input
              type={showDash ? 'text' : 'password'}
              value={dashScopeKey}
              onChange={e => setDashScopeKey(e.target.value)}
              placeholder="sk-xxxxxxxx"
              className="w-full pr-12 pl-3 py-2 rounded-md border border-rule bg-paper-card text-sm text-ink focus:outline-none focus:border-ink"
            />
            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
              {dashValid === true && <CheckCircle size={14} className="text-pine" />}
              {dashValid === false && <XCircle size={14} className="text-vermilion" />}
              <button onClick={() => setShowDash(!showDash)} className="text-ink-faint hover:text-ink">
                {showDash ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>
        </div>

        <div>
          <label className="text-xs font-medium text-ink-muted mb-1 block">
            DeepSeek API Key（AI 诊断与综合分析）
            <span className="text-ink-faint ml-1">platform.deepseek.com</span>
          </label>
          <div className="relative">
            <input
              type={showDS ? 'text' : 'password'}
              value={deepseekKey}
              onChange={e => setDeepseekKey(e.target.value)}
              placeholder="sk-xxxxxxxx"
              className="w-full pr-12 pl-3 py-2 rounded-md border border-rule bg-paper-card text-sm text-ink focus:outline-none focus:border-ink"
            />
            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
              {dsValid === true && <CheckCircle size={14} className="text-pine" />}
              {dsValid === false && <XCircle size={14} className="text-vermilion" />}
              <button onClick={() => setShowDS(!showDS)} className="text-ink-faint hover:text-ink">
                {showDS ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>
        </div>

        <div>
          <label className="text-xs font-medium text-ink-muted mb-1.5 block">诊断模型</label>
          <div className="flex gap-2">
            <button onClick={() => setDiagModel('qwen')}
              className={'flex-1 py-2 rounded-md text-xs font-medium border transition-colors ' + (diagModel === 'qwen' ? 'bg-ink text-paper border-ink' : 'bg-paper-card text-ink-muted border-rule')}>通义千问</button>
            <button onClick={() => setDiagModel('deepseek')}
              className={'flex-1 py-2 rounded-md text-xs font-medium border transition-colors ' + (diagModel === 'deepseek' ? 'bg-ink text-paper border-ink' : 'bg-paper-card text-ink-muted border-rule')}>DeepSeek</button>
          </div>
          {diagModel === 'deepseek' && (
            <div className="flex gap-2 mt-2">
              <button onClick={() => setDsModel('deepseek-v4-flash')}
                className={'flex-1 py-1.5 rounded-md text-xs font-medium border transition-colors ' + (dsModel === 'deepseek-v4-flash' ? 'bg-indigoSeal text-paper border-indigoSeal' : 'bg-paper-card text-ink-muted border-rule')}>
                Flash（快速）
              </button>
              <button onClick={() => setDsModel('deepseek-v4-pro')}
                className={'flex-1 py-1.5 rounded-md text-xs font-medium border transition-colors ' + (dsModel === 'deepseek-v4-pro' ? 'bg-indigoSeal text-paper border-indigoSeal' : 'bg-paper-card text-ink-muted border-rule')}>
                Pro（深度思考）
              </button>
            </div>
          )}
        </div>

        <div>
          <label className="text-xs font-medium text-ink-muted mb-1.5 block">诊断风格</label>
          <div className="flex gap-2">
            {[
              { k: 'compact', label: '精炼' },
              { k: 'detailed', label: '详细' },
              { k: 'free', label: '自由' },
            ].map(s => (
              <button key={s.k} onClick={() => setDiagStyle(s.k)}
                className={'flex-1 py-1.5 rounded-md border text-xs transition-colors ' + (diagStyle === s.k ? 'bg-ink text-paper border-ink font-medium' : 'bg-paper-card text-ink-muted border-rule')}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <p className="text-[11px] text-ink-muted mt-3 leading-relaxed">密钥保存在本机浏览器，不随备份导出。「本机提取」不上传图片。选择云端识别会将图片发送给通义千问，诊断会向所选服务发送题目和作答，综合分析使用 DeepSeek。</p>
      {msg && <p role="status" className="text-xs text-center text-ink font-medium mt-3">{msg}</p>}
    </section>
  )
}

export function SettingsPage() {
  const mistakes = useMistakes()
  const [message, setMessage] = useState('')
  const [sharing, setSharing] = useState(false)
  const [checking, setChecking] = useState(false)
  const [importPreview, setImportPreview] = useState<{
    data: Backup
    rows: Awaited<ReturnType<typeof mergeBackup>>
  } | null>(null)

  async function handleCheckUpdate() {
    setChecking(true)
    setMessage('')
    try {
      if (!navigator.serviceWorker) {
        setMessage('⚠️ 当前浏览器不支持 Service Worker')
        return
      }
      const reg = await navigator.serviceWorker.getRegistration()
      if (!reg) {
        setMessage('⚠️ 当前未安装 PWA，无需更新')
        return
      }
      await reg.update()
      // 等 SW 下载完成，移动网络可能较慢
      const hasUpdate = await new Promise<boolean>(resolve => {
        if (reg.waiting) return resolve(true)
        if (reg.installing) return resolve(true)
        reg.addEventListener('updatefound', () => {
          // 新 SW 开始安装，定期检查是否安装完成
          const check = setInterval(() => {
            if (reg.waiting) { clearInterval(check); resolve(true) }
          }, 500)
          // 最多再等 10 秒
          setTimeout(() => { clearInterval(check); resolve(false) }, 10000)
        }, { once: true })
        // 没有 updatefound，5 秒后判断无更新
        setTimeout(() => resolve(false), 5000)
      })
      if (hasUpdate) {
        reg.waiting?.postMessage({ type: 'SKIP_WAITING' })
        setMessage('✅ 发现新版本，即将刷新...')
        setTimeout(() => window.location.reload(), 500)
      } else {
        setMessage('✅ 已是最新版本')
      }
    } catch {
      setMessage('❌ 检查更新失败')
    } finally {
      setChecking(false)
      setTimeout(() => setMessage(''), 3000)
    }
  }

  const paperCount = useLiveQuery(() => db.papers.count(), []) ?? 0
  const originalCount = useLiveQuery(() => db.originals.count(), []) ?? 0
  const [downloading, setDownloading] = useState(false)

  async function handleShare() {
    setSharing(true)
    setMessage('')
    try {
      const data = await buildFullBackup()
      const { blob, fileName, summary } = data

      if (!navigator.share) {
        setMessage('❌ 浏览器不支持分享，请使用「下载到本地」')
        return
      }

      const file = new File([blob], fileName, { type: 'application/json' })
      await navigator.share({ files: [file], title: '错题数据备份' })
      setMessage(`✅ 已分享（${summary}）`)
      setTimeout(() => setMessage(''), 3000)
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return
      const errName = err instanceof Error ? err.name : 'unknown'
      const errMsg = err instanceof Error ? err.message : String(err)
      setMessage(`❌ 分享失败 [${errName}]: ${errMsg}`)
    } finally {
      setSharing(false)
    }
  }

  async function handleDownload() {
    setDownloading(true)
    try {
      const data = await buildFullBackup()
      const url = URL.createObjectURL(data.blob)
      const a = document.createElement('a')
      a.href = url
      a.download = data.fileName
      a.click()
      URL.revokeObjectURL(url)
      setMessage(`✅ 已发起下载，请核对文件（${data.summary}）`)
    } catch {
      setMessage('❌ 下载失败')
    } finally { setDownloading(false) }
    setTimeout(() => setMessage(''), 3000)
  }

  function handleImport() {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json'
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) return
      try {
        const data = parseBackup(await file.text())
        setImportPreview({ data, rows: await mergeBackup(data) })
      } catch (error) {
        setMessage(`文件格式错误，未导入。${error instanceof SyntaxError ? '请检查 JSON 格式' : String(error)}`)
        setTimeout(() => setMessage(''), 5000)
      }
    }
    input.click()
  }

  async function confirmImport() {
    if (!importPreview) return
    setImportPreview(null)
    try {
      const rows = await mergeBackup(importPreview.data, true)
      const changes = rows.filter(r => r.added || r.updated)
        .map(r => `${tableNames[r.name]}新增 ${r.added}，更新 ${r.updated}`)
      setMessage(changes.length ? `✅ ${changes.join('、')}` : '✅ 数据已是最新，无需合并')
    } catch {
      setMessage('合并失败，已回滚本次写入。请检查空间和备份文件。')
    }
    setTimeout(() => setMessage(''), 5000)
  }

  async function handleExportPrint() {
    const all = await db.mistakes.toArray()
    const withStem = all.filter(m => m.questionStem)
    if (withStem.length === 0) { setMessage('❌ 没有有原文的题目可导出'); setTimeout(() => setMessage(''), 2000); return }

    const lines: string[] = []
    lines.push('='.repeat(48))
    lines.push('错题练习卷')
    lines.push(`导出时间：${new Date().toLocaleDateString('zh-CN')}`)
    lines.push(`共 ${withStem.length} 道题${all.length !== withStem.length ? `（另有 ${all.length - withStem.length} 道缺少原文未导出）` : ''}`)
    lines.push('='.repeat(48))
    lines.push('')

    withStem.forEach((m, i) => {
      const stem = m.questionStem || ''
      lines.push(`${i + 1}. [${MODULE_LABELS[m.module]}] ${stem.replace(/\n{3,}/g, '\n\n').trim()}`)
      lines.push('')
    })

    lines.push('='.repeat(48))
    lines.push('（不含答案，仅供练习）')

    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `错题练习卷_${new Date().toISOString().slice(0, 10)}.txt`
    a.click()
    URL.revokeObjectURL(url)
    setMessage(`✅ 已导出 ${withStem.length} 道题`)
    setTimeout(() => setMessage(''), 2000)
  }

  async function handleClearAll() {
    if (window.confirm('确定要删除所有数据吗？此操作不可撤销！')) {
      if (window.confirm('再次确认：真的要删除全部数据吗？建议先导出备份。')) {
        await clearAllDatabaseData()
        setMessage('已清空所有数据')
        window.location.reload()
      }
    }
  }

  return (
    <div className="space-y-5 animate-fade-in pb-4">
      {/* 数据统计 */}
      <section className="pb-5 border-b border-rule">
        <div className="flex items-center gap-2 mb-3">
          <Info size={15} className="text-indigoSeal" />
          <h2 className="font-serif-cn text-sm font-bold text-ink tracking-[0.06em]">本地数据概览</h2>
        </div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs tabular">
          <div className="flex justify-between py-1 border-b border-dashed border-rule">
            <span className="text-ink-muted">总错题数</span>
            <span className="font-semibold text-ink">{mistakes.length}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-dashed border-rule">
            <span className="text-ink-muted">待攻克</span>
            <span className="font-semibold text-vermilion">{mistakes.filter(m => !m.mastered).length}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-dashed border-rule">
            <span className="text-ink-muted">已掌握</span>
            <span className="font-semibold text-pine">{mistakes.filter(m => m.mastered).length}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-dashed border-rule">
            <span className="text-ink-muted">题目文本估算（不含原图）</span>
            <span className="font-semibold text-ink">{Math.round(JSON.stringify(mistakes).length / 1024)} KB</span>
          </div>
        </div>
      </section>

      {/* 数据管理 */}
      <section className="pb-5 border-b border-rule">
        <h2 className="font-serif-cn text-sm font-bold text-ink tracking-[0.06em] mb-2">数据迁移与维护</h2>
        <div className="divide-y divide-rule border-t border-b border-rule">
          <button
            onClick={handleShare}
            disabled={sharing}
            className="w-full flex items-center gap-3 py-3 text-xs font-medium text-ink hover:bg-paper-deep/50 disabled:opacity-50 px-1 transition-colors"
          >
            {sharing ? <Loader2 size={16} className="text-indigoSeal animate-spin" /> : <Share2 size={16} className="text-indigoSeal" />}
            分享全量备份
          </button>
          <button
            onClick={handleDownload} disabled={downloading}
            className="w-full flex items-center gap-3 py-3 text-xs font-medium text-ink hover:bg-paper-deep/50 px-1 transition-colors"
          >
            <Download size={16} className="text-ink-muted" />
            {downloading ? '正在打包原件…' : '下载备份到本地（JSON）'}
          </button>
          <button
            onClick={handleImport}
            className="w-full flex items-center gap-3 py-3 text-xs font-medium text-ink hover:bg-paper-deep/50 px-1 transition-colors"
          >
            <Upload size={16} className="text-pine" />
            增量导入合并（JSON）
          </button>
          <button
            onClick={handleCheckUpdate}
            disabled={checking}
            className="w-full flex items-center gap-3 py-3 text-xs font-medium text-ink hover:bg-paper-deep/50 disabled:opacity-50 px-1 transition-colors"
          >
            {checking ? <Loader2 size={16} className="text-indigoSeal animate-spin" /> : <RefreshCw size={16} className="text-indigoSeal" />}
            检查应用更新
          </button>
          <button
            onClick={handleExportPrint}
            className="w-full flex items-center gap-3 py-3 text-xs font-medium text-ink hover:bg-paper-deep/50 px-1 transition-colors"
          >
            <FileText size={16} className="text-ochre" />
            导出纯题干练习卷（TXT）
          </button>
          <button
            onClick={handleClearAll}
            className="w-full flex items-center gap-3 py-3 text-xs font-medium text-vermilion hover:bg-vermilion/5 px-1 transition-colors"
          >
            <Trash2 size={16} />
            清空题库、试卷库、收件箱与任务（保留 AI 设置）
          </button>
        </div>
      </section>

      {/* 导入预览弹窗 */}
      {importPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 backdrop-blur-[2px] animate-fade-in p-4" onClick={() => { setImportPreview(null) }}>
          <div className="bg-paper rounded-xl p-5 max-w-sm w-full border border-rule shadow-2xl animate-fade-in max-h-[80vh] overflow-auto" onClick={e => e.stopPropagation()}>
            <p className="font-serif-cn text-base font-bold text-ink mb-1">导入合并预览</p>
            <p className="text-xs text-ink-faint mb-4 tabular">
              备份时间：{importPreview.data.exportedAt?.toLocaleString('zh-CN') ?? '未知'}
            </p>
            {importPreview.rows.map(r => (
              <div key={r.name} className="py-2 border-t border-rule text-xs tabular">
                <p className="font-semibold text-ink">{tableNames[r.name]}（共 {r.total} 条）</p>
                <p className="mt-1 text-ink-muted">新增 {r.added} · 更新 {r.updated} · 跳过 {r.skipped}</p>
                <p className="mt-1 text-ink-faint">合并后本地总量 {r.before} → {r.before + r.added}</p>
              </div>
            ))}
            <p className="text-xs text-ochre mb-3 leading-relaxed">同 ID 的较新题目会整条替换本地记录，合并前建议先备份。历史记录保留，未完成的同轮刷题可补全。</p>

            <div className="flex gap-2">
              <button
                onClick={() => { setImportPreview(null) }}
                className="flex-1 py-2 rounded-lg border border-rule text-xs font-medium text-ink-muted bg-paper-card"
              >取消</button>
              <button
                onClick={confirmImport}
                className="flex-1 py-2 rounded-lg bg-ink text-paper text-xs font-semibold"
              >确认合并</button>
            </div>
          </div>
        </div>
      )}

      {/* AI 服务配置 */}
      <ApiSettings />

      {/* 备份说明 */}
      <section className="pb-5 border-b border-rule">
        <h2 className="font-serif-cn text-sm font-bold text-ink tracking-[0.06em] mb-2">备份说明</h2>
        <div className="space-y-1.5 text-xs text-ink-muted leading-relaxed">
          <p>备份含收件箱、草稿、{paperCount} 套试卷和 {originalCount} 份图片或 PDF 原件。任务与密钥不导出，恢复后按需重新发起识别。</p>
          <p><strong className="text-ink">上次发起自动备份：</strong>{localStorage.getItem('lastAutoBackup') || '从未备份'}</p>
          <p><strong className="text-ink">自动备份机制：</strong>收录至少 3 题后，每天首次进入概览页会尝试下载，请核对下载目录。</p>
          <p className="text-vermilion">清除站点数据会丢失本地题库，建议定期转存备份文件至网盘或 iCloud。</p>
        </div>
      </section>

      {/* 提示消息 */}
      {message && (
        <div className="fixed top-4 left-4 right-4 max-w-lg mx-auto z-50 text-center text-xs font-medium py-3 px-4 bg-ink text-paper rounded-lg shadow-lg animate-fade-in">
          {message}
        </div>
      )}

      {/* 关于 */}
      <section className="text-xs text-ink-faint leading-relaxed space-y-1">
        <p className="font-serif-cn font-bold text-ink-muted">错题集 · v1.4</p>
        <p>题库由浏览器本地保存，离线可查看和练习，AI 服务需要网络。</p>
        <p className="tabular text-[11px]">构建时间：{typeof __BUILD_TIME__ === 'string' && __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</p>
      </section>
    </div>
  )
}
