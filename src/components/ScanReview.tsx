import { useState } from 'react'
import { ArrowLeft, RotateCcw, Trash2 } from 'lucide-react'
import type { Capture } from '../models/work'
import { db } from '../db'
import { discardCapture } from '../services/intake'
import { checkScan, locateGap, scanTime } from '../services/scanNumbers'
import { Photo } from './OriginalImage'

export function ScanReview({ pages, expected, numbered, paper, duration, onSeek, onRetake, onDelete, onBack, onFinish }: {
  pages: Capture[]; expected: number; numbered: boolean; paper: boolean; duration: number
  onSeek: (seconds: number) => void; onRetake: (page: Capture) => void; onDelete: () => void
  onBack: () => void; onFinish: () => void
}) {
  const [selected, select] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [correction, correct] = useState('')
  const { missing, flagged, difference } = checkScan(pages, expected, numbered)
  const item = pages.find(p => p.id === selected)
  const canSeek = !paper && duration > 0
  async function edit(remove: boolean) {
    if (!item || busy) return
    if (remove && !confirm('删除这张扫描图？')) return
    if (!remove && correction && !/^[1-9]\d{0,3}$/.test(correction)) {
      setNote('请填写 1 至 9999 的题号，或清空未知题号。')
      return
    }
    setBusy(true)
    try {
      if (remove) {
        await discardCapture(item.id)
        onDelete()
      } else {
        await db.inbox.update(item.id, { scan: { ...item.scan!, numbered: true, number: Number(correction) || undefined }, updatedAt: new Date() })
      }
      select('')
      setNote('')
    } catch { setNote('未能更新本页，请返回收件箱核对。') }
    finally { setBusy(false) }
  }

  return <section className="flex flex-col min-h-0 flex-1">
    <div className="overflow-auto p-4 flex-1 space-y-3">
      {item ? <>
        <button className="intake-btn" onClick={() => { select(''); setNote('') }}><ArrowLeft size={14}/>全部缩略图</button>
        <p className="font-semibold text-sm">{item.name}</p>
        <Photo key={item.id} id={item.id}/>
        {!paper && <div className="flex items-center gap-2">
          <label className="flex items-center gap-2">题号
            <input inputMode="numeric" className="intake-input w-20" value={correction} maxLength={4} onChange={e => correct(e.target.value)}/>
          </label>
          <button disabled={busy} className="intake-btn" onClick={() => edit(false)}>更新题号</button>
        </div>}
        <div className="flex gap-2 flex-wrap">
          {(paper || canSeek) && <button className="intake-btn dark" disabled={busy} onClick={() => onRetake(item)}>
            <RotateCcw size={14}/>{paper ? '重拍本页' : '重新选帧'}
          </button>}
          <button disabled={busy} className="intake-btn text-vermilion" onClick={() => edit(true)}><Trash2 size={14}/>删除本图</button>
        </div>
        {note && <p role="alert" className="text-vermilion">{note}</p>}
      </> : <>
        <div className="space-y-1.5 leading-relaxed">
          <h3 className="font-serif-cn text-base font-semibold">已存 {pages.length} 张{expected ? ` · 预计 ${expected} 张` : ''}</h3>
          {!!difference && <p className="text-ochre">比预计{difference > 0 ? '少' : '多'} {Math.abs(difference)} 张，请检查遗漏或重复。</p>}
          {numbered && !!missing.length && <div>
            <p className="text-vermilion">疑似缺少 {missing.length} 个题号{canSeek ? '，点题号回看附近画面。' : '，请核对。'}</p>
            <div className="flex flex-wrap gap-1 pt-1">{missing.slice(0, 30).map(n =>
              <button className="intake-chip" key={n} disabled={!canSeek}
                onClick={() => onSeek(locateGap(pages, n, duration))}>第 {n} 题</button>)}</div>
            {missing.length > 30 && <p>仅列前 30 个，建议重新核对题号区域。</p>}
          </div>}
          {!!flagged.length && <p className="text-ochre">{flagged.length} 张待查 · {paper ? '细节偏少或画面较暗' : '题号重复、超出范围或未读出'}</p>}
          <p className="text-ink-muted">{numbered ? '数字识别可能有误，请核对标记和图像内容。' : '当前只核对张数，无法确认题号是否齐全。'}点缩略图可查看和修正。</p>
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
          {pages.map((row, i) => <button className="scan-thumb" key={row.id}
            onClick={() => { correct(row.scan?.number?.toString() ?? ''); select(row.id) }}>
            <img src={row.thumb} alt={`查看第 ${i+1} 张扫描图`}/>
            <span>{paper ? `第 ${row.scan!.order} 页` : (row.scan?.number ? `题 ${row.scan.number} · ` : '') + scanTime(row.scan?.seconds ?? 0)}</span>
            {flagged.includes(row) && <b>待查</b>}
          </button>)}
        </div>
      </>}
    </div>
    <div className="flex gap-2 px-4 py-3 border-t border-rule">
      <button className="intake-btn" disabled={busy} onClick={onBack}>返回扫描</button>
      <button className="intake-btn dark flex-1" disabled={busy} onClick={onFinish}>完成并查看本卷</button>
    </div>
  </section>
}
