import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useNavigate } from 'react-router-dom'
import { Pause, Play, RotateCcw, Trash2 } from 'lucide-react'
import { db } from '../db'
import type { Job } from '../models/work'
import { configure, currentSettings, retryJobs } from '../services/batchDiagnosisQueue'

const labels = { ocr: '识图', deep: '深度诊断', report: '综合分析' }
const states = { running: '处理中', waiting: '排队中', failed: '失败', done: '完成' }

export function TaskPanel({ jobs }: { jobs: Job[] }) {
  const navigate = useNavigate()
  const [show, setShow] = useState(30)
  const [filter, setFilter] = useState<'active' | 'failed' | 'done'>('active')
  const settings = currentSettings(useLiveQuery(() => db.workSettings.get('queue')))
  const active = jobs.filter(j => j.status === 'waiting' || j.status === 'running')
  const failed = jobs.filter(j => j.status === 'failed')
  const finished = jobs.filter(j => j.status === 'done')
  const lists = { active, failed, done: finished }
  const calls = active.reduce((sum, j) => sum + j.total - j.done, 0)
  return <section className="text-xs">
    <div className="border-b border-rule pb-4 space-y-3">
      <div className="flex justify-between items-center gap-3">
        <p className="text-ink font-serif-cn font-bold text-lg">{settings.paused ? '队列已暂停' : !navigator.onLine ? '等待联网' : settings.calls >= settings.limit ? '今日已达限额' : active.length ? '后台处理' : '没有排队任务'}</p>
        <button className="intake-btn dark" onClick={() => configure({ paused: !settings.paused })}>
          {settings.paused ? <Play size={14}/> : <Pause size={14}/>}{settings.paused ? '继续队列' : '暂停队列'}
        </button>
      </div>
      <div className="flex justify-between items-center gap-2">
        <span>今日已发起 <b className="tabular">{settings.calls}</b> 次 · 预计剩余 {calls} 次</span>
        <label>每日上限
          <select className="ml-1 py-1 bg-paper-card border border-rule rounded" value={settings.limit}
            onChange={e => configure({ limit: Number(e.target.value) })}>
            {[10, 20, 50, 100, 200, 500, 1000].map(n => <option key={n}>{n}</option>)}
          </select>
        </label>
      </div>
      <p className="text-ink-muted leading-relaxed">队列逐个调用，失败重试也计次数。暂停时当前请求会完成。关闭后下次打开继续，未收到响应的请求可能重发。手动单题操作不计入队列限额。</p>
      <button onClick={() => navigate('/settings')} className="text-indigoSeal underline">配置模型和密钥</button>
    </div>
    <div className="flex items-center justify-between mt-3 gap-1">
      {(['active','failed','done'] as const).map((k, i) => <button key={k} className="intake-chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>
        {['处理中','失败','已完成'][i]} {lists[k].length}
      </button>)}
    </div>
    {filter === 'failed' && failed.length > 0 && <button className="intake-btn my-3" onClick={() => retryJobs(failed.map(j => j.id))}><RotateCcw size={14}/>重试全部失败任务</button>}
    {filter === 'done' && finished.length > 0 && <button className="intake-btn my-3" onClick={() => db.jobs.where('status').equals('done').delete()}>清除完成记录</button>}
    {!lists[filter].length && <p className="text-ink-muted text-center py-12">此处暂无任务</p>}
    <div className="divide-y divide-rule">
      {lists[filter].slice(0, show).map(j => <div key={j.id} className="py-3">
        <div className="flex gap-2 items-center">
          <span className="text-ink-muted">{labels[j.kind]}</span>
          <button className="truncate flex-1 text-left font-semibold" onClick={() => navigate(j.kind === 'report' ? '/batch' : j.kind === 'deep' ? '/mistakes/' + j.target : '/inbox')}>{j.title}</button>
          <span>{states[j.status]} · {j.done}/{j.total}</span>
          {j.status === 'failed' && <button className="text-indigoSeal p-1" onClick={() => retryJobs([j.id])}>重试</button>}
          {j.status !== 'done' && <button aria-label="移除任务" className="text-vermilion p-1" onClick={() => {
            if (confirm('移除此任务？已保存的图片与处理结果将保留。')) void db.jobs.delete(j.id)
          }}><Trash2 size={14}/></button>}
        </div>
        {j.error && <p className="mt-1 text-vermilion break-words">{j.status === 'waiting' ? '即将重试 · ' : ''}{j.error}</p>}
      </div>)}
    </div>
    {show < lists[filter].length && <button className="intake-btn" onClick={() => setShow(show + 30)}>显示更多</button>}
  </section>
}
