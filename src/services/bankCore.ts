import { MODULE_LABELS, type ExamModule } from '../models/exam'
import type { BookSection, BankContent, BankRow, TextDraft } from '../models/bank'
import { clean, imageLines, extractQuestions, type TextPage } from './localText'

export function normalize(text:string) {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/gu,'')
}

export function renderQuestion(q:BankContent) {
  return [q.material && '【共用材料】\n'+q.material+'\n【题目】',q.stem,
    ...q.options.map((s,i)=>String.fromCharCode(65+i)+'. '+s)].filter(Boolean).join('\n')
}

export function searchText(q:BankContent) {
  return normalize([q.material,q.stem,...q.options,q.topic,q.analysis,q.module && MODULE_LABELS[q.module]].join(' '))
}

// Use one adjacent character pair as an index, then verify the full phrase.
export function indexTerms(q:BankContent) {
  const value=searchText(q)
  const terms=new Set<string>()
  for (let i=1;i<value.length;i++) terms.add(value.slice(i-1,i+1))
  return [...terms]
}

export function parseRow(row:BankRow, subject?:ExamModule) {
  const options:string[]=[]
  const errors:string[]=[]
  const text=row.raw.trim()
  const material=text.match(/^【共用材料】\s*([\s\S]*?)\s*【题目】\s*/u)
  let stem=text.slice(material?.[0].length ?? 0).trim()
  if (row.kind==='选择') {
    const markers=[...stem.matchAll(/(?:^|\s)([A-HＡ-Ｈ])[ \t]*(?:[.．:：]|、(?![ \t]*[A-HＡ-Ｈ]))[ \t]*/g)]
    let labels=''
    for (const [i,m] of markers.entries()) {
      labels+=m[1].normalize('NFKC')
      options.push(stem.slice(m.index!+m[0].length,markers[i+1]?.index).trim())
    }
    stem=stem.slice(0,markers[0]?.index).trim()
    if (!/^ABCD(?:E(?:F(?:G(?:H)?)?)?)?$/.test(labels) || options.some(s=>!s))
      errors.push('请补齐选项并按 A. 至 D. 顺序分行，或调整题型')
  }
  if (!/[\u3400-\u9fff\w]/u.test(stem) || /^\d+[.、]?$/.test(stem)) errors.push('缺少题干文字')
  if (!/^[1-9]\d{0,3}$/.test(row.number)) errors.push('请填写题号')
  if(row.printed && !/^[1-9]\d{0,3}$/.test(row.printed)) errors.push('请修正原卷题号')
  const answer=row.kind==='选择' ? row.answer.trim().toUpperCase() : row.answer.trim()
  if (answer && row.kind==='选择' && (!/^[A-H]+$/.test(answer) || [...answer].some(c=>c.charCodeAt(0)-65>=options.length)
    || new Set(answer).size!==answer.length)) errors.push('答案与选项不匹配')
  if (answer && row.kind==='判断' && !/^(对|错|正确|错误|√|×|[AB])$/.test(answer)) errors.push('请核对判断题答案')
  const content:BankContent={stem,material:material?.[1] ?? '',options,kind:row.kind,answer,analysis:row.analysis.trim(),
    topic:row.topic.trim(),module:subject || row.module}
  if (row.section==='单选' && answer.length>1) errors.push('单选只允许一个选项')
  if (row.section==='多选' && answer.length===1) errors.push('请核对多选标准答案')
  return {content,errors}
}

export function inspectDraft(draft:TextDraft) {
  const seen=new Set<string>()
  return draft.rows.map(row=>{
    const {content,errors}=parseRow(row,draft.subject)
    if (!row.skip && seen.has(row.number)) errors.push('卷内题号重复')
    if (!row.skip) seen.add(row.number)
    const warnings=[...row.warnings]
    if (/\uFFFD|[A-Za-z]{1,3}\s+[A-Za-z]{1,3}\s+[A-Za-z]{1,3}\b|〔待核对〕/.test(row.raw)) warnings.push('疑似乱码')
    if (/如下图|下图|如图|图形推理|图中|下表/.test(row.raw)) warnings.push('可能缺少图表')
    if (content.material && content.material.length<70) warnings.push('共用材料过短，请检查遗漏的图表')
    if (row.kind==='其他' && !row.reviewed) warnings.push('核对题型和内容完整性')
    // Only a structurally complete text question with a single cross-page notice can
    // bypass mandatory review. Missing charts/material and OCR stay blocking.
    const completeChoice=content.kind==='选择' && !content.material && content.options.length>=4
    const completeJudgment=content.kind==='判断' && !content.material && /[。.)）]\s*$/.test(content.stem)
    const advisory=warnings.length===1 && warnings[0]==='跨页或共用材料' && !errors.length &&
      (completeChoice || completeJudgment) &&
      !/根据(?:上述|以下|所给|上[述面])?(?:资料|材料)|上图|下列图|图示|如表|图表|如图|下表|表中|上表|见图|待核对|数据如/.test(row.raw)
    const needsReview=!!errors.length || (!!warnings.length && !advisory && !row.reviewed)
    return {row,content,errors,warnings:[...new Set(warnings)],needsReview,advisory}
  })
}

export function emptyRow(n:number):BankRow {
  return {number:String(n),printed:'',page:1,kind:'其他',raw:'',answer:'',analysis:'',topic:'',warnings:[],reviewed:false,skip:false}
}

export function rowsFromPages(pages:TextPage[]):BankRow[] {
  const {questions}=extractQuestions(pages)
  const rows:BankRow[]=[]
  let previous=0
  const covered=new Set(questions.flatMap(q=>q.draft.local?.related ?? []))
  for (const page of pages) {
    const entries=questions.filter(q=>q.id===page.id)
    // Preserve an unnumbered first question that precedes a detected heading.
    // Never guess its number or silently discard the text above the heading.
    if (page.image && entries[0]?.draft.number) {
      const lines=imageLines(page.text.split(/\r?\n/).map(clean))
      const head=lines.findIndex(l=>l.startsWith(entries[0].draft.number+'.'))
      const lead=lines.slice(0,Math.max(0,head)).filter(l=>l && !/参考时间|第.部分|^[|丨]+$/.test(l))
      if (lead.join('').length>26 || lead.some(l=>/[A-D][.、]/.test(l))) {
        const row=emptyRow(1)
        row.number=''
        row.page=Number(page.id)
        row.raw=lead.join('\n')
        row.warnings=['页首文字未读到题号，确认是否为独立题目']
        row.kind='选择'
        rows.push(row)
      }
    }
    if (!entries.length) {
      if (!covered.has(page.id)) {
        const row=emptyRow(previous+1)
        row.raw=page.text.trim()
        row.page=Number(page.id)
        row.warnings=['未拆出独立题目，请补录或跳过此页']
        rows.push(row)
      }
      continue
    }
    for (const {draft:d} of entries) {
      const row=emptyRow(rows.length+1)
      row.page=Number(page.id)
      row.printed=d.local?.printed ?? ''
      row.section=(d.local?.section || undefined) as BookSection | undefined
      row.number=d.number || ''
      row.module=d.module
      row.answer=d.correctAnswer
      const [raw,...explanation]=d.questionStem.split(/【解析】|答案解析[:：]?/)
      row.raw=raw.trim()
      row.analysis=d.analysis ?? explanation.join('\n').trim()
      row.kind=d.local?.section==='判断' ? '判断' :
        d.local?.section || /(?:^|\n)[A-D][.、]/.test(row.raw) ? '选择' : '其他'
      if (page.image) {
        row.warnings.push('照片识别，请对照原题')
        if (row.kind==='其他') row.warnings.push('未找到完整选项，如有跨页请补全')
      }
      if (d.local?.related.length) row.warnings.push('跨页或共用材料')
      if (d.number && previous && +d.number!==previous+1) row.warnings.push('题号不连续')
      if (d.number) previous=+d.number
      rows.push(row)
    }
  }
  return rows
}
