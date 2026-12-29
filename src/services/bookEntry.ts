import type { BankAttempt, BankContent, BankRef, BookSection } from '../models/bank'

type Position=Pick<BankRef,'number'|'section'|'printed'>
export const labelOf=(r:Position)=>r.section ? r.section+(r.printed || r.number) : '全卷'+r.number
export const needsSection=(refs:Position[])=>refs.some(r=>r.printed && r.printed!==r.number)

const digits='零一二三四五六七八九'
function chinese(n:number):string {
  if (n<10) return digits[n]
  if (n<100) return (n<20?'':digits[Math.floor(n/10)])+'十'+(n%10?digits[n%10]:'')
  return digits[Math.floor(n/100)]+'百'+(n%100?(n%100<10?'零':'')+(n%100>=10&&n%100<20?'一':'')+chinese(n%100):'')
}
const numerals = new Map(Array.from({length:999},(_,i)=>[chinese(i+1),i+1] as const))

// Never discard unknown words, infer a section, or accept a partial transcript.
export function readList<T extends Position>(refs:T[],input:string,answers=false) {
  const selected=new Map<T,string>()
  const text=input.normalize('NFKC').toUpperCase()
    .replace(/判断题?|单项选择题?|单选题?|多项选择题?|多选题?|全卷/g,m=>m==='全卷'?m:m.startsWith('判')?'判断':m.startsWith('多')?'多选':'单选')
    .replace(/[零〇一二两三四五六七八九十百]+/g,s=>String(numerals.get(s.replaceAll('两','二').replaceAll('〇','零'))??s))
    .trim()
  if (!text) return selected
  let section:BookSection|'全卷'|undefined
  let waiting=false
  let rest=text
  const reset=needsSection(refs)
  function add(n:number,value='') {
    if (reset && !section) throw new Error('本卷分段编号。请写明判断、单选、多选，或在连续编号前加“全卷”。')
    const matches=refs.filter(r=>section && section!=='全卷' ?
      r.section===section && Number(r.printed || r.number)===n : Number(r.number)===n)
    if (matches.length!==1) throw new Error((section||'全卷')+n+' 缺失或重复，请核对原卷题型和题号。')
    if (selected.has(matches[0])) throw new Error(labelOf(matches[0])+' 重复，请核对。')
    selected.set(matches[0],value)
    waiting=false
  }
  while (rest) {
    const s=rest
    rest=rest.replace(/^[\s,;:、。.!！]+/,'')
    if (!rest) break
    const head=rest.match(/^(判断|单选|多选|全卷)/)
    if (head) {
      if (waiting) throw new Error(section+' 后缺少题号。')
      section=head[1] as typeof section
      waiting=true
      rest=rest.slice(head[0].length)
    }
    if (!answers) rest=rest.replace(/^\s*(?:错了|错题(?:是|有)?|错误的有|还有|以及|和|跟|及)\s*/,'')
    const m=rest.match(answers ?
      /^(?:\s*[:、,]?\s*第?\s*)([1-9]\d{0,3})\s*题?\s*[:.、]?\s*(?:我?选(?:的是|了)?|答案(?:是|为)?)?\s*([A-H]+|正确|错误|对|错|√|×)(?![A-Z])/ :
      /^(?:\s*[:、,]?\s*第?\s*)([1-9]\d{0,3})\s*题?(?:\s*[-–—~至到]\s*第?\s*([1-9]\d{0,3})\s*题?)?/)
    if (!m) throw new Error('无法辨认“'+(rest || s).slice(0,16)+'”，请用顿号分隔题号。')
    const first=Number(m[1]),last=answers?first:Number(m[2]??first)
    if (last<first || last-first>refs.length) throw new Error('范围无效，请核对 '+m[0])
    for (let n=first;n<=last;n++) add(n,answers?m[2]:'')
    rest=rest.slice(m[0].length)
    if (!answers && /^\d/.test(rest) && !/\s$/.test(m[0])) throw new Error('请用顿号分隔题号。')
  }
  if (!selected.size || waiting) throw new Error('请补全题号。')
  return selected
}

export function checkedAnswer(q:BankContent,ref:Position,input:string,standard=false) {
  if (!input) return ''
  const raw=input.trim().normalize('NFKC').toUpperCase()
  if (q.kind==='判断') {
    if (/^(正确|对|√)$/.test(raw)) return '对'
    if (/^(错误|错|×)$/.test(raw)) return '错'
    if (/^[AB]$/.test(raw)) return raw
  } else if (q.kind==='选择' && /^[A-H]+$/.test(raw) && new Set(raw).size===raw.length &&
    [...raw].every(c=>c.charCodeAt(0)-65<q.options.length) &&
    (ref.section!=='单选' || raw.length===1) && (!standard || ref.section!=='多选' || raw.length>1)) {
    return [...raw].sort().join('')
  } else if (q.kind==='其他' && /^(?:[A-H]{1,8}|对|错)$/.test(raw)) return raw
  throw new Error(labelOf(ref)+' 的'+(standard?'标准答案':'作答')+'与题型或选项不符。')
}

export interface EntryForm {
  wrong:string
  unsure:string
  mine:string
  key:string
}
export const blankForm:EntryForm={wrong:'',unsure:'',mine:'',key:''}
export type Outcome=Pick<BankAttempt,'mine'|'answer'|'outcome'|'doubtful'>
export interface Entry extends Outcome {
  ref:BankRef
  question:BankContent
  newKey:boolean
  record:boolean
}
export function planEntries(refs:BankRef[],questions:Map<string,BankContent>,form:EntryForm) {
  const wrong=readList(refs,form.wrong)
  const unsure=readList(refs,form.unsure)
  const personal=readList(refs,form.mine,true)
  const keys=readList(refs,form.key,true)
  const result:Entry[]=[]
  for(const ref of refs) {
    const record=wrong.has(ref)||unsure.has(ref)||personal.has(ref)
    if (!record && !keys.has(ref)) continue
    const q=questions.get(ref.qid)
    if(!q) throw new Error('未找到题目，请重新打开本卷。')
    const mine=checkedAnswer(q,ref,personal.get(ref) || '')
    const old=ref.key || q.answer
    const answer=checkedAnswer(q,ref,keys.get(ref) || old,true)
    if (old && checkedAnswer(q,ref,old,true)!==answer) throw new Error(labelOf(ref)+' 与已有标准答案冲突，未覆盖。')
    if (q.kind==='判断' && mine && answer && /^[AB]$/.test(mine)!==/^[AB]$/.test(answer))
      throw new Error(labelOf(ref)+' 请统一使用对错或 A/B，无法推断对应关系。')
    const graded=mine && answer && q.kind!=='其他'
    if (graded && mine===answer && wrong.has(ref)) throw new Error(labelOf(ref)+' 答案一致却标成错题，请核对。')
    const outcome=graded ? mine===answer?'correct':'wrong' : wrong.has(ref)?'wrong':'unknown'
    result.push({ref,question:q,record,newKey:!old && !!answer,mine,answer,outcome,doubtful:unsure.has(ref)})
  }
  if (!result.length) throw new Error('请先填写题号或答案。')
  return result
}

export function differences(row:Outcome) {
  if (row.outcome!=='wrong' || !/^[A-H]+$/.test(row.mine) || !/^[A-H]+$/.test(row.answer) ||
    Math.max(row.mine.length,row.answer.length)<2) return ''
  const missing=[...row.answer].filter(x=>!row.mine.includes(x)).join('')
  const extra=[...row.mine].filter(x=>!row.answer.includes(x)).join('')
  return [missing && '漏选 '+missing,extra && '多选 '+extra].filter(Boolean).join(' · ')
}

// Answer-only lines or explicit numbered labels. Never infer an answer from
// a line of analysis, option text or personal annotations.
export function answerLines(text:string) {
  const lines:string[]=[]
  let section=''
  for (let s of text.normalize('NFKC').toUpperCase().split(/\r?\n/)) {
    s=s.trim()
    const head=s.match(/^(?:[一二三四五六七八九十\d]+[.、]\s*)?(判断|单选|单项选择|多选|多项选择)题/)
    if (head) {
      section=head[1][0]==='单'?'单选':head[1][0]==='多'?'多选':'判断'
      s=s.slice(head[0].length).replace(/^\s*:\s*/,'')
    }
    const line=s.replace(/^(?:参考答案|标准答案|正确答案|答案)\s*:?\s*/,'')
      .replace(/(?:【(?:参考答案|正确答案|答案)】|(?:正确答案|标准答案|参考答案)\s*[:为])\s*/g,'')
      .replace(/[|]/g,' ').trim()
    if(!line || !/^(?:[1-9]\d{0,3}\s*[.、:]?\s*(?:[A-H]+|对|错|√|×)[\s,;、]*)+$/.test(line)) continue
    lines.push(section+line)
  }
  if(!lines.length) throw new Error('未找到成对的题号和答案，请粘贴答案串，或选择答案表照片。')
  return lines.join('\n')
}
