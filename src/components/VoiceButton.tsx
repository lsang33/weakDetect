import { useEffect, useRef, useState } from 'react'
import { Mic, Square } from 'lucide-react'
import { transcribeVoice } from '../services/voice'

export function VoiceButton({append,label='语音输入'}:{append:(text:string)=>void;label?:string}) {
  const [opened,show]=useState(false)
  return <>
    <button type="button" className="bk-link" onClick={()=>show(true)}><Mic size={16}/>{label}</button>
    {opened && <Recorder append={append} close={()=>show(false)}/>}
  </>
}

function Recorder({append,close}:{append:(s:string)=>void;close:()=>void}) {
  const dlg=useRef<HTMLDialogElement>(null)
  const recorder=useRef<MediaRecorder|null>(null)
  const controller=useRef<AbortController|null>(null)
  const [phase,set]=useState<'start'|'opening'|'record'|'ready'|'sending'>('start')
  const [seconds,time]=useState(0)
  const [audio,keep]=useState<Blob>()
  const [error,warn]=useState('')
  const hasKey=!!localStorage.getItem('dashscope_key')?.trim()
  const supported=!!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder!=='undefined' && typeof OfflineAudioContext!=='undefined'
  useEffect(()=>{
    const d=dlg.current!
    d.showModal()
    const visibility=()=>{if(document.hidden) d.close()}
    document.addEventListener('visibilitychange',visibility)
    return ()=>{
      document.removeEventListener('visibilitychange',visibility)
      controller.current?.abort()
      const r=recorder.current
      if (r && r.state!=='inactive') r.stop()
      r?.stream.getTracks().forEach(t=>t.stop())
      if (d.open) d.close()
    }
  },[])
  useEffect(()=>{
    if(phase!=='record') return
    const started=Date.now()
    const timer=window.setInterval(()=>time(Math.floor((Date.now()-started)/1000)),250)
    const end=window.setTimeout(stop,60000)
    return ()=>{clearInterval(timer);clearTimeout(end)}
  },[phase])
  function stop(){
    const r=recorder.current
    if (r?.state==='recording') r.stop()
  }
  async function start(){
    const ctrl=new AbortController()
    controller.current=ctrl
    set('opening');time(0);warn('')
    let stream:MediaStream|undefined
    try {
      stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false})
      if(ctrl.signal.aborted){stream.getTracks().forEach(t=>t.stop());return}
      const r=new MediaRecorder(stream)
      recorder.current=r
      const parts:Blob[]=[]
      r.ondataavailable=e=>{if(e.data.size)parts.push(e.data)}
      r.onstop=()=>{
        r.stream.getTracks().forEach(t=>t.stop())
        if(ctrl.signal.aborted)return
        recorder.current=null
        if(!parts.length){warn('未录到声音，请重试或使用键盘听写。');set('start');return}
        keep(new Blob(parts,{type:r.mimeType}));set('ready')
      }
      r.onerror=()=>{r.stream.getTracks().forEach(t=>t.stop());warn('录音中断，请检查麦克风。')}
      r.start()
      set('record')
    } catch {
      stream?.getTracks().forEach(t=>t.stop())
      warn('麦克风不可用。请检查浏览器权限，或取消后使用键盘听写。')
      set('start')
    }
  }
  async function send(){
    if(!audio)return
    const ctrl=new AbortController()
    controller.current=ctrl
    const timer=window.setTimeout(()=>ctrl.abort(),45000)
    warn('');set('sending')
    try {
      const result=await transcribeVoice(audio,ctrl.signal)
      if(!ctrl.signal.aborted){append(result);close()}
    } catch(e) {
      set('ready')
      warn(ctrl.signal.aborted?'转写已停止。':e instanceof Error && !(e instanceof TypeError) && !(e instanceof DOMException)
        ?e.message:'转写失败，请检查网络或改用键盘听写。')
    } finally {clearTimeout(timer)}
  }
  return <dialog ref={dlg} className="bk-cloud" aria-label="语音转文字" onClose={e=>{if(!e.currentTarget.open)close()}}>
    <h2 className="bk-title">语音转文字</h2>
    {!hasKey || !supported ? <p>{hasKey?'此浏览器无法录音。':'未设置千问密钥。'}可在输入框使用键盘听写。</p> : <>
      <p className="bk-hint">每次最多 60 秒。点击发送后才会将本段录音交给千问，可能计费。应用只保留确认后的文字。</p>
      {phase==='start' && <button className="bk-action main w-full mt-4" onClick={start}><Mic size={18}/>开始录音</button>}
      {phase==='opening' && <p role="status">等待麦克风权限…</p>}
      {phase==='record' && <button className="bk-action w-full mt-4 text-vermilion" onClick={stop}><Square size={16}/>结束录音 · {seconds} 秒</button>}
      {phase==='ready' && <button className="bk-action main w-full mt-4" onClick={send}>发送给千问转写</button>}
      {phase==='sending' && <p role="status">正在转写…</p>}
      {error && <p role="alert">{error}</p>}
    </>}
    <button className="bk-link mx-auto" onClick={close}>取消</button>
  </dialog>
}
