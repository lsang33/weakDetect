import { photoFile, readablePhoto } from './heif'
import { db } from '../db/database'
import { imageBlob } from '../db/originals'
import type { BankRow, TextDraft } from '../models/bank'
import type { TextPage } from './localText'
import type { Paper } from '../models/work'
import { withDeviceReader } from './deviceOcr'
import { emptyRow, rowsFromPages } from './bankCore'

export function textDraft(title:string,pages:TextPage[],cloud:BankRow[]=[]):TextDraft {
  const now=new Date()
  const omitted:number[]=[]
  const actual=pages.filter((p,i)=>{
    if (pages.length>=3 && !p.image &&
      ((!i && p.text.length<80 && /模考|试卷|考试|真题/.test(p.text) && !/[？?]|[1-9][.、]/.test(p.text)) ||
       (i===pages.length-1 && !p.text.trim()))) {
      omitted.push(Number(p.id))
      return false
    }
    return true
  })
  const rows=rowsFromPages(actual)
  if (cloud.length) {
    rows.push(...cloud)
    rows.sort((a,b)=>a.page-b.page)
    const reset=new Set(rows.map(r=>r.number)).size<rows.length && rows.every((r,i)=>{
      const prev=rows[i-1]
      return !!r.section && (prev?.section===r.section ? +r.number===+prev.number+1 :
        r.number==='1' && !rows.slice(0,i).some(other=>other.section===r.section))
    })
    rows.forEach((row,i)=>{
      if (reset) row.number=String(i+1)
      const prev=rows[i-1]
      if (prev?.number && row.number && Number(row.number)!==Number(prev.number)+1 && !row.warnings.includes('题号不连续')) {
        row.warnings.push('题号不连续')
      }
    })
  }
  if (!rows.length) throw new Error('没有找到文字，请改用粘贴文本。')
  return {id:crypto.randomUUID(),title,rows,omitted,viaQwen:cloud.length>0,createdAt:now,updatedAt:now}
}

function imagePage(n:number,text:string):TextPage {
  return {id:String(n),image:true,text:text.replace(/^第\s*\d+\s*页\s*共\s*\d+\s*页\s*$/gm,'')}
}

export type SourcePage={n:number; text:string;load?:never}|{n:number;load:()=>Promise<Blob>;text?:never}
export type CloudChoice = {pages:number[]} | {failed:number; message:string}
export type Decision = 'send'|'skip'|'stop'
export type AskCloud = (request:CloudChoice)=>Promise<Decision>

export async function readSource(source:File[]|Paper,signal:AbortSignal,report:(s:string)=>void,ask?:AskCloud) {
  let prefix=''
  const title=Array.isArray(source) ? source[0].name.replace(/\.[^.]+$/,'') : source.title

  async function processPages(input:SourcePage[]) {
    const scans=input.filter(p=>p.load).map(p=>p.n)
    const pages:TextPage[]=[]
    const cloud:BankRow[]=[]
    const key=ask && scans.length ? localStorage.getItem('dashscope_key')?.trim() : ''
    if (ask && scans.length) {
      if (!key) throw new Error('请先在设置中填写通义千问 API Key，或选择本机识别。')
      if (await ask({pages:scans})!=='send') throw new DOMException('已取消发送','AbortError')
    }
    const status=(s:string)=>report(prefix+s)
    const missing=(n:number,message:string)=>{
      const row=emptyRow(1)
      row.page=n
      row.number=''
      row.warnings=[message]
      cloud.push(row)
    }
    let done=0
    await withDeviceReader(signal,status,async read=>{
      for (const [index,page] of input.entries()) {
        const {n}=page
        prefix='第 '+n+' 页 · '
        if (!page.load) {
          pages.push({id:String(n),text:page.text,continuous:pages.at(-1)?.id===String(n-1) && !pages.at(-1)?.image})
          continue
        }
        if (!key || !ask) {
          signal.throwIfAborted()
          status('准备本机识别')
          pages.push(imagePage(n,await read(await page.load())))
          continue
        }
        let retry=true
        while (retry && !signal.aborted) {
          retry=false
          try {
            status('千问识别 '+(done+1)+' / '+scans.length)
            const image=await page.load()
            signal.throwIfAborted()
            const {transcribeBankPage}=await import('./ocrService')
            const rows=await transcribeBankPage(image,n,key,signal)
            cloud.push(...rows)
            done++
          } catch (e) {
            if (signal.aborted) break
            const message=e instanceof Error ? e.message : '识别失败'
            const action=await ask({failed:n,message})
            if (action==='send') retry=true
            if (action==='skip') { missing(n,'本页识别失败，请补题或跳过');done++ }
          }
        }
        if (signal.aborted) {
          // Never restart a paid request. Preserve preceding pages as text,
          // with a blocking placeholder for the unfinished portion.
          if (!cloud.length && !pages.length) signal.throwIfAborted()
          missing(n,'已停止，余下 '+(input.length-index)+' 页未处理，请补题或跳过。')
          break
        }
      }
    },true)
    if (signal.aborted && !cloud.length) signal.throwIfAborted()
    return textDraft(title+(signal.aborted?'（未完成）':''),pages,cloud)
  }

  if (Array.isArray(source)) {
    const file=source[0]
    if (file.type==='application/pdf' || /\.pdf$/i.test(file.name)) {
      const {readBankPdf}=await import('./pdfIntake')
      return readBankPdf(file,signal,processPages,report)
    }
    return processPages(source.map((img,i)=>({n:i+1,load:async()=>{
      source[i]=await photoFile(img,signal,s=>report(prefix+s))
      return source[i]
    }})))
  }
  const input:SourcePage[]=[]
  for (const [i,p] of source.pages.entries()) {
    if (p.role!=='exam') continue
    const n=i+1
    if (p.textLayer?.trim() && !p.textLayer.includes('\uFFFD')) {
      input.push({n,text:p.textLayer})
    } else {
      input.push({n,load:async()=>{
        const original=await db.originals.get(p.id)
        if (!original) throw new Error('第 '+n+' 页原件缺失')
        return readablePhoto(imageBlob(original),signal,report)
      }})
    }
  }
  return processPages(input)
}
