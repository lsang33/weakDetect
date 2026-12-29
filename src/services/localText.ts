import { ExamModule } from '../models/exam'
import type { Draft } from '../models/work'

export interface TextItem {
  str: string
  transform: number[]
  height?: number
}

export interface TextPage {
  id: string
  text: string
  image?: boolean
  number?: string
  continuous?: boolean
}

export type LocalQuestion = { id: string; draft: Draft }
export type Section = '判断' | '单选' | '多选' | ''

// PDF writing order and reading order differ, especially where a separate text box
// is used for the question number. Use viewport coordinates, including page rotation.
export function readLines(items: TextItem[], width: number, height: number) {
  const sorted = items.filter(t => t.str.trim()).map(t => ({
    x: t.transform[4], y: t.transform[5], text: t.str.trim(), size: t.height || 10,
  })).sort((a,b) => a.y - b.y || a.x - b.x)
  const lines: (typeof sorted)[] = []
  for (const item of sorted) {
    const last = lines.at(-1)
    if (!last || item.y - last[0].y > Math.min(item.size, last[0].size) * .28) lines.push([item])
    else last.push(item)
  }
  const output: string[] = []
  for (const line of lines) {
    line.sort((a,b) => a.x-b.x)
    const text = clean(line.map(t => t.text).join(' '))
    const relY = line[0].y / height
    if ((relY < .1 || relY > .9) && (/本试卷由|第\s*\d+\s*页\s*[,，/]|Powered by TCPDF|^20\d\d年.*(模考|试卷)/i.test(text)
      || /^(?:第\s*)?\d+\s*(?:\/\s*\d+|页)?$/.test(text))) continue
    if (line[0].x > width*.45 && /^\d{1,3}\.$/.test(text)) continue
    output.push(text)
  }
  return output.join('\n')
}

export function clean(line: string) {
  return line.replace(/[\u2e80-\u2fdf\uff01-\uff5e]/g, ch => ch.normalize('NFKC')).replace(/\u00ad|\u200b|\ufeff/g, '')
    .replace(/[ \t]+/g, ' ').replace(/([\u3400-\u9fff]) +(?=[\u3400-\u9fff])/g,'$1').trim()
}

// OCR often sees a full stop as a comma or drops it entirely. Only repair
// a missing delimiter if the surrounding numbered lines support that reading.
export function imageLines(lines: string[]) {
  const marks = lines.map(s=>s.match(/^([1-9]\d{0,2})\s*(?:[.,、](?!\d)|,\s*|\s+(?=[“"《（(\u3400-\u9fff]))/))
  let previous = 0
  return lines.map((original,index) => {
    let line = original.replace(/(^|\s)([A-E])\s*[,、]\s*/g,'$1$2. ')
    const m = marks[index]
    if (!m) return line
    const n = Number(m[1])
    const next = marks.slice(index+1).find(Boolean)
    const supported = (previous>0 && previous+1===n) || Number(next?.[1])===n+1
    if (previous>0 && n<=previous && /[.,、]/.test(m[0]) && n!==1 && Number(next?.[1])===previous+1) {
      // A broken option may look like a number. Keep the original text in the
      // preceding draft and let its missing option warning surface the ambiguity.
      return '〔待核对〕'+line
    }
    if (/[.,、]/.test(m[0]) || supported) {
      previous = n
      line = m[1]+'. '+line.slice(m[0].length).replace(/^[.,、 ]+/,'')
    }
    return line
  })
}

function sectionOf(s: string): Section {
  const title = /^(?:第?[一二三四五六七八九十\d]+\s*[.、部分节]+)?\s*(判断|单项选择|单选|多项选择|多选)题(?:$|[\s:（(])/.exec(s)
  return title ? title[1].startsWith('单') ? '单选' : title[1].startsWith('多') ? '多选' : '判断' : ''
}

const headingNumber = /^(?:第\s*)?([1-9]\d{0,3})\s*(?:题\s*[.、:]?|[.、](?!\d))\s*(.*)$/

function guessModule(text: string) {
  if (/根据.*资料|根据.*统计|资料分析|同比增长率|环比增速/.test(text)) return ExamModule.DATA_ANALYSIS
  if (/依次填入|意在说明|主旨|语句排序|最恰当的一项|这段文字/.test(text)) return ExamModule.VERBAL
  if (/削弱|加强上述|最能支持|推论|图形推理|定义判断|最能解释/.test(text)) return ExamModule.JUDGMENT
  if (/行程问题|等差数列|求.*概率|相遇|追及|利润率/.test(text)) return ExamModule.QUANTITATIVE
  if (/党中央|马克思主义|中国特色社会主义|党的二十/.test(text)) return ExamModule.POLITICAL
  if (/民法典|宪法|行政处罚法|刑法|法律规定|公务员法|公文|地理常识/.test(text)) return ExamModule.COMMON_KNOWLEDGE
}

function answer(text: string, personal: boolean) {
  const token = personal ? /(?:我的答案|我的选择|你的答案|你的选择|我的作答)\s*[:为]?\s*([A-E]{1,5}|对|错)(?![A-Z])/i :
    /(?:正确答案|参考答案|标准答案)\s*[:为]?\s*([A-E]{1,5}|对|错)(?![A-Z])/i
  return text.match(token)?.[1]?.toUpperCase() ?? ''
}

interface Candidate {
  page: TextPage
  section: Section
  printed: string
  body: string[]
  continuation: string[]
  group: number
  material?: { lines: string[]; ids: string[] }
}

function makeDraft(q: Candidate, continuousNumber?: string): Draft | undefined {
  const raw = q.body.join('\n').trim()
  const analysis=raw.match(/(?:【解析】|答案解析)[:：]?\s*([\s\S]+)$/)?.[1]
  const body = raw.split(/(?:正确答案|参考答案|标准答案|我的答案|我的选择|你的答案|你的选择|我的作答|【解析】|答案解析)\s*[:为]?\s*(?=[A-E对错]|$)/)[0].trim()
  if (!body || !/[\u3400-\u9fffA-Za-z0-9]/.test(body)) return
  const formatted = body.split(/【解析】|答案解析/)[0].trim().replace(/[ \t]*([A-E])\s*(?:[.:]|、(?!\s*[A-E]))(?![a-z])\s*/g,'\n$1. ').replace(/\n{2,}/g,'\n').trim()
  const options = [...formatted.matchAll(/(?:^|\n)([A-E])\. +([^\n]*)/g)]
  const complete = ['ABCD','ABCDE'].includes(options.map(m=>m[1]).join('')) && options.every(m=>m[2].trim())
  const needsOptions = q.section === '单选' || q.section === '多选' || !!options.length
  const flags = [
    q.page.image && '图片识别，请校对',
    !q.printed && '未读到题号',
    needsOptions && !complete && '选项可能不全',
    q.material && '有共用材料，请核对图表',
    q.continuation.length && '跨页，请核对原图',
    /如下图|下图|上图|如图|表格|根据.*资料|[\uFFFD]/.test(body) && '需对照图表或材料',
  ].filter(Boolean).join(' · ')
  return {
    analysis, number: continuousNumber ?? q.printed, selected: false,
    questionStem: q.material ? `【共用材料】\n${q.material.lines.join('\n')}\n【题目】\n${formatted}` : formatted,
    module: q.material ? ExamModule.DATA_ANALYSIS : guessModule(formatted), subCategory: '', knowledgePoint: '',
    correctAnswer: answer(raw, false), myAnswer: answer(raw, true),
    local: { kind: q.page.image ? 'image' : 'pdf', printed: q.printed, section: q.section,
      note: flags, related: [...new Set([...(q.material?.ids ?? []),...q.continuation])].filter(id=>id!==q.page.id) },
  }
}

function ignoreLine(s: string) {
  return !s || /^(?:第\s*)?\d+\s*(?:\/\s*\d+|页)$|^Powered by TCPDF|^.*本试卷由.*生成/.test(s)
}

// Keep the printed number for review. Renumber only known section resets with
// uninterrupted sequences starting at 1. Never infer numbers in a partial run.
export function extractQuestions(pages: TextPage[]) {
  const found: Candidate[] = []
  let section: Section = '', group = 0, pending: Candidate | undefined
  let shared: Candidate['material']
  for (const page of pages) {
    if (!page.continuous || page.image) { pending = undefined; section = ''; shared = undefined }
    const raw = page.text.split(/\r?\n/).map(clean).filter(s=>!ignoreLine(s))
    const lines = page.image ? imageLines(raw) : raw
    const hasNumbers = lines.some(s => headingNumber.test(s))
    if (page.image && !hasNumbers && !page.number && !lines.some(s=>/[?？]|[A-D][.、]|[（(]\s*[）)]|答案/.test(s))) continue
    for (const line of lines) {
      const head = sectionOf(line)
      if (head) { section = head; pending = undefined; shared = undefined; group++; continue }
      const marker = /^(?:阅读(?:下列|以下)?材料[,，]?作答|根据(?:下列|以下)资料[,，]?回答\d+)/.test(line)
      const separate = /^\([一二三四五六]\)$/.test(line) && pending?.body.some(s=>/D[.、]/.test(s))
      if (marker || separate) {
        if (pending || !shared) shared = { lines:[],ids:[] }
        pending = undefined
      }
      const m = headingNumber.exec(line)
      if (m) {
        pending = { page, section, printed: m[1], body: [m[2]], continuation: [], group, material: shared }
        found.push(pending)
      } else if (shared && !pending) {
        shared.lines.push(line)
        if (!shared.ids.includes(page.id)) shared.ids.push(page.id)
      } else if (pending) {
        if (pending.page.id !== page.id && !pending.continuation.includes(page.id)) pending.continuation.push(page.id)
        pending.body.push(line)
      } else if (!hasNumbers && (page.image || page.number) && line.length >= 2) {
        pending = { page, section, printed: page.number ?? '', body: [line], continuation: [], group }
        found.push(pending)
      }
    }
  }
  const reset = new Set(found.map(q=>q.printed)).size < found.length && found.length > 1 &&
    found.every((q,i) => !!q.section && (i && q.group === found[i-1].group
      ? Number(q.printed) === Number(found[i-1].printed)+1 : q.printed === '1')) &&
    new Set(found.map(q=>q.group)).size === new Set(found.map(q=>q.section)).size
  const questions: LocalQuestion[] = []
  found.forEach((item,i) => {
    const draft = makeDraft(item, reset ? String(i+1) : undefined)
    if (draft) questions.push({ id: item.page.id, draft })
  })
  return { questions, reset }
}

export function localAnswers(text: string) {
  const entries = new Map<number,string>()
  for (const line of text.split(/\r?\n/)) {
    const s = clean(line).toUpperCase().replace(/^(?:参考答案|正确答案|答案|我的作答|我的答案)\s*[:：]?\s*/,'')
    if (!s) continue
    const pairs = [...s.matchAll(/([1-9]\d{0,3})\s*[.、:)]?\s*([A-E]{1,5}|对|错)/g)]
    if (!pairs.length || s.replace(/([1-9]\d{0,3})\s*[.、:)]?\s*([A-E]{1,5}|对|错)/g,'').replace(/[ ,;、|]/g,'')) continue
    for (const [,n,a] of pairs) {
      if (entries.has(+n) || new Set(a).size!==a.length) throw new Error('答案重复或题号有冲突，请手工核对')
      entries.set(+n,a)
    }
  }
  if (!entries.size) throw new Error('未读到清晰的题号与答案，如 1A 2B。可手填或查看原件。')
  return [...entries].map(([n,a])=>n+a).join(' ')
}

export function localScore(text: string) {
  const s = text.split(/\r?\n/).map(clean).join('\n')
  const result = {
    total: s.match(/(?:总题数|题目总数|共)\s*[:：]?\s*(\d{1,4})(?![\d.%])/u)?.[1] ?? '',
    wrong: s.match(/(?:答错(?:题数|数)?|错题数|错误题数)\s*[:：]?\s*(\d{1,4})(?![\d.%])/u)?.[1] ?? '',
    blank: s.match(/(?:未答(?:题数|数)?|未作答(?:题数|数)?)\s*[:：]?\s*(\d{1,4})(?![\d.%])/u)?.[1] ?? '',
    wrongNumbers: s.match(/(?:答错题号|错题号)\s*[:：]?\s*([\d ,、-]+)/)?.[1]?.trim() ?? '',
    blankNumbers: s.match(/(?:未答题号|未作答题号)\s*[:：]?\s*([\d ,、-]+)/)?.[1]?.trim() ?? '',
  }
  if (!Object.values(result).some(Boolean)) throw new Error('未找到明确标注的题数，请对照原图填写')
  return result
}
