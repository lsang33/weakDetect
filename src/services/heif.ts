export const photoTypes = 'image/*,.heic,.heif,image/heic,image/heif'

interface Decoded {
  data: Uint8ClampedArray<ArrayBuffer>
  width: number
  height: number
  error?: 'size' | 'decode'
}

async function heifSource(file: Blob) {
  // File pickers may omit the MIME type, return octet-stream, or transcode a
  // HEIC to a JPEG while keeping the source name. Read the ISO BMFF brands.
  const bytes = new Uint8Array(await file.slice(0, 96).arrayBuffer())
  if (bytes.length < 12 || String.fromCharCode(...bytes.slice(4,8)) !== 'ftyp') return false
  const end = Math.min(new DataView(bytes.buffer).getUint32(0), bytes.length)
  for (let i = 8; i + 4 <= end; i += 4) {
    if (i === 12) continue
    const brand = String.fromCharCode(...bytes.slice(i, i+4))
    if (/^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/.test(brand)) return true
  }
  return false
}

function decode(file: Blob, signal?: AbortSignal): Promise<Decoded> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(import.meta.env.BASE_URL+'ocr/heif-worker.js')
    const timeout = window.setTimeout(()=>stop(new Error('HEIC 解码超时，请重试或选择较小的照片。')),60000)
    function stop(error?: Error) {
      worker.terminate()
      clearTimeout(timeout)
      signal?.removeEventListener('abort',abort)
      if (error) reject(error)
    }
    function abort() { stop(new DOMException('已停止解码','AbortError')) }
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort',abort,{once:true})
    worker.onerror = () => stop(new Error('无法启动 HEIC 解码器，请联网更新离线包后重试。'))
    worker.onmessage = ({data}:MessageEvent<Decoded>)=>{
      if (data.error==='size') return stop(new Error('照片尺寸过大，请选择较小的照片。'))
      if (data.error) return stop(new Error('无法读取 HEIC 内容，请检查照片是否完整。'))
      stop()
      resolve(data)
    }
    try { worker.postMessage(file) }
    catch { stop(new Error('无法打开照片，请重新选择。')) }
  })
}

// The returned JPEG is for the current preview and OCR only. No storage or
// network access is needed for the photo. Native HEIF readers keep the original.
export async function readablePhoto(file:Blob, signal?:AbortSignal, report?:(s:string)=>void):Promise<Blob> {
  if (!await heifSource(file)) return file
  signal?.throwIfAborted()
  const url=URL.createObjectURL(file)
  const img=new Image()
  try {
    img.src=url
    await img.decode()
    return file
  } catch {
    signal?.throwIfAborted()
  } finally {
    img.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
  report?.('正在本机解码 HEIC 照片…')
  const {width,height,data}=await decode(file,signal)
  signal?.throwIfAborted()
  const canvas=document.createElement('canvas')
  try {
    canvas.width=width
    canvas.height=height
    const ctx=canvas.getContext('2d')
    if (!ctx) throw new Error('解码照片时内存不足，请关闭其他页面重试。')
    ctx.putImageData(new ImageData(data,width,height),0,0)
    const jpeg=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b ? resolve(b) :
      reject(new Error('照片转换失败，请释放内存后重试。')),'image/jpeg',0.96))
    signal?.throwIfAborted()
    return jpeg
  } finally { canvas.width=canvas.height=0 }
}

export async function photoFile(file:File,signal?:AbortSignal,report?:(s:string)=>void) {
  const image=await readablePhoto(file,signal,report)
  if (image===file) return file
  return new File([image],file.name.replace(/\.[^.]+$/,'')+'.jpg',{type:image.type,lastModified:file.lastModified})
}
