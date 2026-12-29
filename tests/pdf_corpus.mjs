/** Optional local check after npm test. Input: folder with the 10 sample mock papers. Prints no question text. */
import { getDocument, Util } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const { readLines, extractQuestions } = createRequire(import.meta.url)('../node_modules/.tmp/weakdetect-tests/src/services/localText.js')
const { rowsFromPages, inspectDraft } = createRequire(import.meta.url)('../node_modules/.tmp/weakdetect-tests/src/services/bankCore.js')
const { readList } = createRequire(import.meta.url)('../node_modules/.tmp/weakdetect-tests/src/services/bookEntry.js')
const dir = process.argv[2]
if (!dir) throw new Error('请指定公基模拟卷目录')
const names = readdirSync(dir).filter(n=>n.endsWith('.pdf') && /全真模考|模考大赛/.test(n)).sort()
assert.equal(names.length,10)
let pageCount = 0, total = 0, resetCount = 0
const report=process.argv[3]?readFileSync(process.argv[3],'utf8'):''
const marks=[...report.matchAll(/^\|((?:金标尺|粉笔)\d+)\|(判断|单选|多选)(\d+)\|/gm)]
let pending=0, advisory=0, matched=0, pendingMarked=0
for (const name of names) {
  const doc = await getDocument({ data:new Uint8Array(readFileSync(join(dir,name))), useSystemFonts:true, verbosity:0 }).promise
  const pages = []
  try {
    for (let pn=1;pn<=doc.numPages;pn++) {
      const page = await doc.getPage(pn)
      const v = page.getViewport({ scale:1 })
      const items = (await page.getTextContent()).items.flatMap(item=>'str' in item ? [
        { str:item.str, height:item.height, transform:Util.transform(v.transform,item.transform) },
      ] : [])
      pages.push({ id:String(pn),text:readLines(items,v.width,v.height),continuous:pn>1 })
      page.cleanup()
    }
  } finally { await doc.destroy() }
  const { questions,reset } = extractQuestions(pages)
  assert.equal(questions.length,100)
  assert.equal(reset,name.includes('全真模考'))
  for (const [i,{draft}] of questions.entries()) {
    assert.equal(Number(draft.number),i+1)
    assert.equal(draft.local.section,i<40?'判断':i<90?'单选':'多选')
    assert.ok(!draft.local.note.includes('选项可能不全'))
    assert.ok(draft.questionStem.trim())
  }
  const rows=rowsFromPages(pages.filter((page,i)=>!((!i && page.text.length<80 && /模考|试卷|考试|真题/.test(page.text) && !/[？?]|[1-9][.、]/.test(page.text)) ||
    (i===pages.length-1 && !page.text.trim()))))
  assert.equal(rows.length,100)
  const checks=inspectDraft({rows})
  assert.equal(checks.filter(x=>x.errors.length).length,0)
  pending+=checks.filter(x=>x.needsReview).length
  advisory+=checks.filter(x=>x.advisory).length
  if(report) {
    const season='〇一二三四五六七八九十'.indexOf(name.match(/第(.)季/)[1])
    const wrong=marks.filter(m=>m[1]===(reset?'金标尺':'粉笔')+season)
    const input=['判断','单选','多选'].map(section=>{
      const numbers=wrong.filter(m=>m[2]===section).map(m=>m[3])
      return numbers.length?section+'题错了'+numbers.join('、'):''
    }).filter(Boolean).join('。')
    const found=readList(rows,input)
    const expected=wrong.map(m=>Number(m[3])+(reset?{判断:0,单选:40,多选:90}[m[2]]:0))
    assert.deepEqual([...found.keys()].map(r=>Number(r.number)).sort(),expected.sort())
    matched+=found.size
    pendingMarked+=checks.filter(x=>found.has(x.row) && x.needsReview).length
  }
  total += questions.length
  pageCount += pages.length
  if (reset) resetCount++
}
if(report) assert.equal(matched,marks.length)
console.log({papers:names.length,pageCount,total,resetCount,pending,advisory,matched,pendingMarked})
