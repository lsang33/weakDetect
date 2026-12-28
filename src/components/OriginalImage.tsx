import { imageBlob } from '../db/originals'
import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Image as ImageIcon } from 'lucide-react'
import { db } from '../db'

export function Photo({ id }: { id: string }) {
  const source = useLiveQuery(() => db.originals.get(id), [id])
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (!source) return
    const next = URL.createObjectURL(imageBlob(source))
    const frame = requestAnimationFrame(() => setUrl(next))
    return () => { cancelAnimationFrame(frame); URL.revokeObjectURL(next) }
  }, [source])
  return url ? <div className="overflow-auto max-h-[65vh] border border-rule bg-white rounded-md">
    <a href={url} target="_blank" rel="noopener noreferrer" title="在新标签页查看原图">
      <img src={url} alt="题目原图" className="w-full" />
    </a>
  </div> : <p className="text-xs text-ink-muted">正在读取原图，若未显示请检查备份中是否含有图片。</p>
}

export function OriginalImage({ id, warning, more }: { id?: string; warning?: boolean; more?: string[] }) {
  const [open, setOpen] = useState(false)
  if (!id) return null
  return <div className="my-2">
    <button type="button" className="inline-flex items-center gap-1 text-xs text-indigoSeal py-1"
      onClick={() => setOpen(!open)} aria-expanded={open}>
      <ImageIcon size={14} />{open ? '收起原图' : warning ? '查看原图（可能含答案）' : '查看原图'}
    </button>
    {open && <><Photo id={id}/>{more?.map(next => <div key={next} className="mt-2"><p>关联页</p><Photo id={next}/></div>)}</>}
  </div>
}
