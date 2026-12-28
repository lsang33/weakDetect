/** Optional local check after npm test. Input: folder with the 10 sample mock papers. Prints no question text. */
import { getDocument, Util } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const { readLines, extractQuestions } = createRequire(import.meta.url)('../node_modules/.tmp/weakdetect-tests/src/services/localText.js')
const dir = process.argv[2]
if (!dir) throw new Error('请指定公基模拟卷目录')
const names = readdirSync(dir).filter(n=>n.endsWith('.pdf') && /全真模考|模考大赛/.test(n)).sort()
assert.equal(names.length,10)
let pageCount = 0, total = 0, resetCount = 0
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
  total += questions.length
  pageCount += pages.length
  if (reset) resetCount++
}
console.log({papers:names.length,pageCount,total,resetCount})
