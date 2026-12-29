import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { captureImage, fileId, parseNumbers } from './intake'
import { extractQuestions, readLines } from './localText'
import type { QuestionType } from '../models/exam'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

async function readPage(page: pdfjs.PDFPageProxy) {
  const viewport = page.getViewport({ scale: 1 })
  const items = (await page.getTextContent()).items.flatMap(item => {
    if (!('str' in item)) return []
    const transform = pdfjs.Util.transform(viewport.transform, item.transform)
    return [{ str: item.str, height: item.height, transform }]
  })
  return readLines(items, viewport.width, viewport.height)
}

async function layers(pdf: pdfjs.PDFDocumentProxy, numbers: number[]) {
  const result = []
  for (const [i, n] of numbers.entries()) {
    const page = await pdf.getPage(n)
    try {
      const text = await readPage(page).catch(() => '')
      result.push({ id: String(n), text, continuous: numbers[i-1] === n-1 })
    } finally { page.cleanup() }
  }
  return result
}

// Existing archives from 1.3 may have only the source PDF and rendered images.
export async function readPdfLayers(file: Blob, numbers: number[]) {
  const task = pdfjs.getDocument({ data: await file.arrayBuffer(), useSystemFonts: true })
  try { return await layers(await task.promise, numbers) }
  finally { await task.destroy() }
}

export async function importPdf(file: File, range: string, batch: string, type: QuestionType,
  starred: boolean, onPage: (page: number, total: number, added: boolean) => void) {
  const task = pdfjs.getDocument({ data: await file.arrayBuffer(), useSystemFonts: true })
  try {
    const pdf = await task.promise
    const pages = range.trim() ? parseNumbers(range, pdf.numPages) : Array.from({ length: pdf.numPages }, (_, i) => i + 1)
    const sourceId = range.trim() ? undefined : 'pdf-' + await fileId(file)
    const textPages = await layers(pdf, pages)
    const { questions, reset } = extractQuestions(textPages)
    for (const [i, number] of pages.entries()) {
      const page = await pdf.getPage(number)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: 2560 / Math.max(base.width, base.height) })
      const canvas = document.createElement('canvas')
      try {
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        await page.render({ canvas, viewport }).promise
        const image = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(b => b ? resolve(b) : reject(new Error('试卷页面转换失败')), 'image/jpeg', 0.92))
        const numbers = questions.filter(q => q.id === String(number)).map(q => q.draft.number)
        const added = await captureImage(image, `${file.name} · 第 ${number} 页`, batch, type, starred, undefined, undefined, {
          pdf: sourceId ? { id: sourceId, name: file.name, page: number, total: pdf.numPages } : undefined,
          file: sourceId ? file.slice(0, file.size, 'application/pdf') : undefined,
          suggestedNumbers: numbers.join(','), textLayer: textPages[i].text, renumbered: reset,
        })
        onPage(i+1, pages.length, added)
      } finally {
        canvas.width = canvas.height = 0
        page.cleanup()
      }
    }
  } finally { await task.destroy() }
}

// Text library import. Render only pages with no usable text layer, and
// release the temporary canvas before starting OCR. Never call captureImage.
export async function readBankPdf<T>(file:Blob,signal:AbortSignal,
  processPages:(pages:import('./bankImport').SourcePage[])=>Promise<T>,report:(s:string)=>void) {
  const task=pdfjs.getDocument({data:await file.arrayBuffer(),useSystemFonts:true})
  try {
    const pdf=await task.promise
    const texts:string[]=[]
    for (let n=1;n<=pdf.numPages;n++) {
      signal.throwIfAborted()
      report('读取文字 '+n+' / '+pdf.numPages+' 页')
      const page=await pdf.getPage(n)
      try { texts.push(await readPage(page).catch(()=>'')) }
      finally { page.cleanup() }
    }
    const mainlyText=texts.filter(s=>s.length>100).length>pdf.numPages/2
    // Find the exact upload set before rendering anything. Only the active
    // page has a canvas. Keeping the document open also permits a page retry.
    const pages=texts.map((text,i)=>{
      const n=i+1
      const lastBlank=mainlyText && n===pdf.numPages && !text.trim()
      if (lastBlank || (!text.includes('\uFFFD') && (text.match(/[\u3400-\u9fffA-Za-z0-9]/g)?.length ?? 0)>=6)) {
        return {n,text}
      }
      return {n,load:async()=>{
        signal.throwIfAborted()
        const page=await pdf.getPage(n)
        const canvas=document.createElement('canvas')
        try {
          const base=page.getViewport({scale:1})
          const viewport=page.getViewport({scale:2100/Math.max(base.width,base.height)})
          canvas.width=Math.ceil(viewport.width)
          canvas.height=Math.ceil(viewport.height)
          await page.render({canvas,viewport}).promise
          return await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b ? resolve(b) : reject(new Error('页面转换失败'))))
        } finally { canvas.width=canvas.height=0; page.cleanup() }
      }}
    })
    return await processPages(pages)
  } finally { await task.destroy() }
}
