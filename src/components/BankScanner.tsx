import { useEffect, useRef, useState } from 'react'
import { Camera, Check, Pause, Play, Trash2, X } from 'lucide-react'
import { ScanSession, type ScanStatus } from '../services/scanSession'

const hints={moving:'请停稳，保持整页在画面内',steady:'正在确认画面…',same:'已拍下，请翻页',
  empty:'请让试卷充满画面',dark:'光线较暗，请补光',ready:'正在拍摄'}

function Thumb({file}:{file:File}) {
  const img=useRef<HTMLImageElement>(null)
  useEffect(()=>{
    const url=URL.createObjectURL(file)
    img.current!.src=url
    return ()=>URL.revokeObjectURL(url)
  },[file])
  return <img ref={img} alt="待识别页面"/>
}

// This scanner deliberately has no connection to the legacy original archive.
export function BankScanner({finish}:{finish:(files:File[])=>void}) {
  const video=useRef<HTMLVideoElement>(null)
  const dialog=useRef<HTMLDialogElement>(null)
  const camera=useRef<ScanSession|null>(null)
  const strip=useRef<HTMLDivElement>(null)
  const [status,set]=useState<ScanStatus>({mode:'opening'})
  const [pages,keep]=useState<{file:File;weak:boolean}[]>([])
  const running=status.mode==='running'
  const active=running || status.mode==='preview'||status.mode==='paused'

  function connect() {
    camera.current?.close()
    set({mode:'opening'})
    const session=new ScanSession(video.current!,'paper',next=>{
      if(camera.current!==session)return
      set(next)
      if(next.mode==='preview') session.start()
    },async frame=>{
      if(camera.current!==session)return false
      const file=new File([frame.image],'纸卷 '+new Date().toLocaleDateString('zh-CN')+'.jpg',{type:'image/jpeg'})
      keep(prev=>[...prev,{file,weak:frame.weak}])
      return true
    })
    camera.current=session
    void session.open()
  }
  useEffect(()=>{
    const d=dialog.current!
    d.showModal()
    const task=window.setTimeout(connect,0)
    const close=()=>{
      const session=camera.current
      camera.current=null
      session?.close()
    }
    const hidden=()=>{if(document.hidden){close();set({mode:'closed',note:'已关闭摄像头，临时页还在。'})}}
    document.addEventListener('visibilitychange',hidden)
    window.addEventListener('pagehide',close)
    return ()=>{
      clearTimeout(task)
      document.removeEventListener('visibilitychange',hidden)
      window.removeEventListener('pagehide',close)
      close()
      d.close()
    }
  },[])
  useEffect(()=>{if(strip.current)strip.current.scrollLeft=strip.current.scrollWidth},[pages.length])
  function exit(save:boolean) {
    if(!save && pages.length && !confirm('放弃本次连拍的 '+pages.length+' 页？'))return
    camera.current?.close()
    camera.current=null
    finish(save?pages.map(p=>p.file):[])
  }
  return <dialog ref={dialog} className="bk-camera" aria-label="纸卷连拍" onCancel={e=>{e.preventDefault();exit(false)}}>
    <div className="bk-row justify-between">
      <b>纸卷连拍 · {pages.length} 页</b>
      <button className="p-2" onClick={()=>exit(false)} aria-label="退出连拍"><X/></button>
    </div>
    <video ref={video} playsInline muted autoPlay/>
    <p role="status">{status.note || (status.mode==='opening'?'等待相机权限…':status.saving?'正在拍摄…':
      status.mode==='paused'?'自动拍摄已暂停':status.hint?hints[status.hint]:'停稳自动拍摄，翻页后继续')}</p>
    <div className="bk-strip" ref={strip}>
      {pages.map(({file,weak},i)=><button key={i} disabled={status.saving} aria-label={'移除第'+(i+1)+'页'} onClick={()=>{
        if(!confirm('从本次连拍移除第 '+(i+1)+' 页？'))return
        keep(p=>p.filter(x=>x.file!==file))
        if(i===pages.length-1)camera.current?.forget()
      }}><Thumb file={file}/><span>{i+1}{weak?' · 检查清晰度':''}<Trash2 size={13}/></span></button>)}
    </div>
    <p className="text-xs opacity-80">页面仅在本次操作中暂存，离开前请完成识别。点击缩略图可移除。</p>
    <div className="bk-row">
      {active?<><button disabled={status.saving} onClick={()=>running?camera.current?.pause():camera.current?.start()}>
        {running?<Pause size={15}/>:<Play size={15}/>}{running?'暂停':'继续'}</button>
        <button disabled={status.saving} onClick={()=>void camera.current?.capture()}><Camera size={16}/>补拍</button></>:
        status.mode==='closed' && <button onClick={connect}>重连相机</button>}
      <button className="flex-1" disabled={status.saving||!pages.length} onClick={()=>exit(true)}><Check size={16}/>识别 {pages.length} 页</button>
    </div>
  </dialog>
}
