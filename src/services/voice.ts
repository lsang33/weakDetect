// Decode the browser's container locally. Send only mono PCM, never persist
// a recording, an object URL, or the user's key in a draft or backup.
async function waveUri(blob:Blob) {
  const rate=16000
  const decoder=new OfflineAudioContext(1,1,rate)
  const audio=await decoder.decodeAudioData(await blob.arrayBuffer())
  const samples=audio.getChannelData(0)
  if (samples.length<rate/5 || samples.length>rate*65) throw new Error('请录制 1～60 秒的语音。')
  const bytes=new Uint8Array(44+samples.length*2)
  const view=new DataView(bytes.buffer)
  const tag=(pos:number,s:string)=>bytes.set(new TextEncoder().encode(s),pos)
  tag(0,'RIFF')
  view.setUint32(4,bytes.length-8,true)
  tag(8,'WAVEfmt ')
  view.setUint32(16,16,true)
  view.setUint16(20,1,true)
  view.setUint16(22,1,true)
  view.setUint32(24,rate,true)
  view.setUint32(28,rate*2,true)
  view.setUint16(32,2,true)
  view.setUint16(34,16,true)
  tag(36,'data')
  view.setUint32(40,bytes.length-44,true)
  for(let i=0;i<samples.length;i++) view.setInt16(44+i*2,Math.max(-1,Math.min(1,samples[i]))*32767,true)
  let encoded=''
  for(let i=0;i<bytes.length;i+=16384) encoded+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return 'data:audio/wav;base64,'+btoa(encoded)
}

export async function transcribeVoice(blob:Blob,signal:AbortSignal) {
  const key=localStorage.getItem('dashscope_key')?.trim()
  if (!key) throw new Error('请设置千问密钥，或使用键盘听写。')
  const audio=await waveUri(blob)
  signal.throwIfAborted()
  const response=await fetch('https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',{
    method:'POST',signal,redirect:'error',
    headers:{'Content-Type':'application/json','Authorization':'Bearer '+key},
    body:JSON.stringify({model:'qwen3-asr-flash',input:{messages:[{role:'user',content:[{audio}]}]},
      parameters:{asr_options:{language:'zh',enable_itn:true}}}),
  })
  if (!response.ok) throw new Error('千问转写失败（'+response.status+'），请检查密钥、权限或网络。')
  const data=await response.json()
  const text=data?.output?.choices?.[0]?.message?.content?.[0]?.text
  if (typeof text!=='string'||!text.trim()) throw new Error('没有听清，请使用键盘听写或重新录制。')
  return text.trim()
}
