import { test } from 'node:test'
import assert from 'node:assert/strict'
import { subDays } from 'date-fns'
import { readFileSync } from 'node:fs'
import { computeSummary } from '../src/services/analyticsService'
import { dailyReview, grade, historyQuestions, practiceStatsById, practiceUpdate } from '../src/services/practice'
import { diagnose, diagnoseStep1b } from '../src/services/diagnosisCore'
import { parseBackup } from '../src/services/importService'
import { ExamModule, MODULE_LABELS, mapModule, QuestionType } from '../src/models/exam'
import type { MistakeRecord } from '../src/models/mistake'
import type { PracticeRecord } from '../src/models/analytics'

const sample = readFileSync('docs/fixtures/two-questions.json', 'utf8')
const now = new Date()
const q: MistakeRecord = { ...parseBackup(sample).mistakes[0] as MistakeRecord, createdAt: now }

function round(days: number, correct: boolean): PracticeRecord {
  const date = subDays(now, days)
  return {
    id: String(days), createdAt: date, mode: 'practice', questionIds: [q.id],
    results: [{ ...grade(q, correct ? 'A' : 'B', 400), answeredAt: date }],
  }
}

test('M1 重复答错提高分数，重复答对降低分数', () => {
  const score = (attempts: number, wrong: number) => computeSummary([
    { ...q, reviewCount: attempts, practiceWrongCount: wrong },
  ]).topWeakPoints[0].score
  assert.ok(score(10, 10) > score(3, 3))
  assert.ok(score(3, 3) > score(0, 0))
  assert.ok(score(0, 0) > score(3, 0))
  assert.ok(score(3, 0) > score(10, 0))
})

test('M2 同名异科分组，空标签与存疑排除，概览不受前十截断', () => {
  const data = Array.from({ length: 11 }, (_, i) => ({ ...q, id: String(i), knowledgePoint: String(i) }))
  const result = computeSummary([...data,
    { ...q, knowledgePoint: ' ０ ' }, { ...q, module: ExamModule.VERBAL, knowledgePoint: '0' },
    { ...q, knowledgePoint: ' ' }, { ...q, questionType: QuestionType.DOUBTFUL }, { ...q, mastered: true },
  ])
  assert.equal(result.untaggedCount, 1)
  assert.equal(result.weakPointCount, 12)
  assert.equal(result.topWeakPoints.length, 10)
  assert.equal(result.topWeakPoints[0].mistakeCount, 2)
  assert.equal(result.moduleStats.find(m => m.module === q.module)?.masteredCount, 1)
})

test('M3 复习周按实际作答归属，同周去重，空答不计，旧记录回退至交卷时间', () => {
  const prior = round(7, true)
  delete prior.results[0].answeredAt
  const skipped = round(14, false)
  skipped.results[0].userAnswer = ''
  const trend = computeSummary([{ ...q, createdAt: subDays(now, 14), reviewedAt: now, reviewCount: 3 }],
    undefined, [prior, round(0, false), round(0, true), skipped]).weeklyTrend
  assert.deepEqual(trend.slice(-3).map(w => w.mistakesReviewed), [0, 1, 1])
  assert.deepEqual(trend.slice(-3).map(w => w.mistakesLogged), [1, 0, 0])
})

test('趋势比较两段实际复错率，少于三次不推断', () => {
  const trend = (history: PracticeRecord[]) => computeSummary([q], undefined, history).topWeakPoints[0].trend
  assert.equal(trend([round(1, true)]), 'unknown')
  assert.equal(trend([1, 2, 3, 15, 16, 17].map(i => round(i, i < 14))), 'improving')
})

test('P2 旧记录缺题保留索引，数组错位不计入单题统计', () => {
  const record = round(1, false)
  record.questionIds.unshift('removed')
  assert.equal(practiceStatsById([record]).size, 0)
  record.results.unshift({ userAnswer: 'A', timeMs: 150, correct: true })
  const questions = historyQuestions(record, new Map([[q.id, q]]))
  assert.deepEqual(questions.map(item => item?.id), [undefined, q.id])
  assert.equal(practiceStatsById([record]).get(q.id)?.correct, 0)
})

test('支持判断、数值、小写和带说明选项，空答案不计正确', () => {
  for (const [correctAnswer, answer] of [['A. 正确选项', 'a'], ['对', '正确'], ['错', '×'], ['1.2', '1.2']]) {
    assert.equal(grade({ ...q, correctAnswer }, answer, 30).correct, true)
  }
  assert.equal(grade({ ...q, correctAnswer: '1.2' }, '1.3', 30).correct, false)
  assert.equal(grade(q, '', 30).correct, false)
})

test('今日复习按间隔和连续正确次数排期，复错重置，单科与全日限额有效', () => {
  const yesterday = subDays(now, 1)
  const old = { ...q, createdAt: yesterday }
  const correct = { ...old, ...practiceUpdate(old, { ...grade(old, 'A', 10), answeredAt: yesterday }) }
  const wrong = { ...correct, ...practiceUpdate(correct, { ...grade(correct, 'B', 10), answeredAt: yesterday }) }
  assert.equal(dailyReview([old], now).due, 1)
  assert.equal(dailyReview([correct], now).due, 0)
  assert.equal(dailyReview([wrong], now).due, 1)
  const pool = Array.from({ length: 30 }, (_, i) => ({ ...old, id: String(i) }))
  assert.equal(dailyReview(pool, now).questions.length, 12)
  const mixed = pool.map((m, i) => i < 15 ? m : { ...m, module: ExamModule.VERBAL })
  assert.equal(dailyReview(mixed, now).questions.length, 20)
  assert.equal(dailyReview([...mixed, { ...q, reviewedAt: now }], now).questions.length, 19)
})

test('O1 六科中文标签按完整名称映射', () => {
  for (const module of Object.values(ExamModule)) assert.equal(mapModule(MODULE_LABELS[module]), module)
  assert.equal(mapModule('其他'), undefined)
})

test('A3 不接受缺答案、无解析或纠正结果仍有矛盾的响应', async () => {
  for (const value of ['oops', '{}', '{"aiAnswer":"A"}', '{"solution":"内容"}']) {
    await assert.rejects(diagnose('题目', 'A', undefined, '', '', async () => value, ''))
    await assert.rejects(diagnoseStep1b('题目', 'A', undefined, '', '', async () => value, ''))
  }
  const mismatch = async () => '{"aiAnswer":"B","solution":"答案是B"}'
  const result = await diagnose('题目', 'A', undefined, '', '', mismatch, '')
  assert.equal(result.aiCorrect, false)
  assert.equal(result.step1AiAnswer, 'B')
  await assert.rejects(diagnoseStep1b('题目', 'A', undefined, '', '', mismatch, ''))
})

test('导入拒绝重复、未知版本和非法日期，保留笔记文本及计划日期', () => {
  const data = JSON.parse(sample)
  const note = '2026-12-06T00:00:00.000Z'
  data.mistakes[0].notes = note
  data.reviewPlans = [{ id: 'plan', date: '2026-12-06', items: [] }]
  const restored = parseBackup(JSON.stringify(data))
  assert.equal((restored.mistakes[0] as MistakeRecord).notes, note)
  assert.equal(Reflect.get(restored.reviewPlans[0], 'date'), '2026-12-06')
  assert.throws(() => parseBackup(JSON.stringify({ ...data, version: 99 })))
  assert.throws(() => parseBackup(sample.replace('demo-2', 'demo-1')))
  assert.throws(() => parseBackup(sample.replace(data.mistakes[0].createdAt, 'invalid')))
})

test('重练正确率使用可关联的实际答案，空答不影响比例', () => {
  const empty = round(0, false)
  empty.results[0].userAnswer = ''
  const report = computeSummary([q], undefined, [round(0, true), round(1, false), empty])
  assert.equal(report.overallAccuracy, 50)
  assert.equal(report.moduleStats.find(m => m.module === q.module)?.attempted, 2)
  assert.equal(computeSummary([q]).overallAccuracy, null)
})

import { applyNumbers, draftFrom, parseKey, parseNumbers, stemKey } from '../src/services/intake'
import { insightOf, itemSignature, planBatches, summarizeLocally } from '../src/services/insights'

test('整卷题号匹配保留未选项，拒绝冲突或缺失的号码', () => {
  assert.deepEqual(parseNumbers('1、3,5-7，5'), [1, 3, 5, 6, 7])
  assert.throws(() => parseNumbers('1,3-300', 30))
  assert.throws(() => parseKey('1A 1B'))
  const row = { id: 'p', createdAt: now, updatedAt: now, type: QuestionType.MISTAKE,
    name: '模拟卷', starred: false, batch: 'a', thumb: '', drafts: ['1', '3', '4'].map(number => ({ ...draftFrom(), number })) }
  const [edited] = applyNumbers([row], '3-4', '3A 4错')
  assert.deepEqual(edited.drafts.map(d => d.selected), [false, true, true])
  assert.deepEqual(edited.drafts.map(d => d.correctAnswer), ['', 'A', '错'])
  assert.throws(() => applyNumbers([row, row], '3', ''))
  assert.throws(() => applyNumbers([row], '9', ''))
  assert.equal(stemKey('12、 相同 题干'), stemKey('相同题干'))
})

test('千题归因分批受限，代表题可定位，题面变化使缓存失效', () => {
  const items = Array.from({length: 1000}, (_, i) => ({ ...q, id: String(i), questionStem: '题'.repeat(3000) }))
  const batches = planBatches(items)
  assert.equal(batches.flat().length, 1000)
  assert.ok(batches.every(b => b.length <= 3))
  const { samples } = summarizeLocally(items)
  assert.equal(samples.length, 10)
  assert.equal(new Set(samples.map(s => s.id)).size, 10)
  const cached = { ...q, insight: { signature: itemSignature(q), tag: '单位', cause: '漏看', action: '检查' } }
  assert.equal(planBatches([cached]).length, 0)
  assert.equal(insightOf({ ...cached, reviewCount: 12 })?.tag, '单位')
  assert.equal(insightOf({ ...cached, questionStem: '改题' }), undefined)
  assert.equal(planBatches([{ ...cached, myAnswer: 'D' }]).length, 1)
})

import { PageDetector, sampleHeight, sampleWidth } from '../src/services/scanDetector'
import { checkScan, locateGap, scanOrder } from '../src/services/scanNumbers'
import { pickScanPages } from '../src/services/intake'
import type { Capture } from '../src/models/work'

function samplePage(seed: number) {
  const data = new Uint8ClampedArray(4 * sampleHeight * sampleWidth).fill(245)
  for (let y = 22; y < sampleHeight - 20; y += 6) for (let x = 14; x < sampleWidth - 14; x++) {
    seed = seed * 48271 % 2147483647
    const i = (y*sampleWidth+x)*4
    if (seed%10 < 6) data.fill(60, i, i+3)
  }
  return data
}

test('纸卷需稳定后拍摄，过滤暗帧、空帧、重复和时间跳跃', () => {
  const detector = new PageDetector('paper')
  const a = samplePage(33), b = samplePage(47)
  assert.equal(detector.inspect(a.map(() => 0), 0), 'dark')
  assert.equal(detector.inspect(a.map(() => 220), 100), 'empty')
  for (let i = 0; i < 10; i++) assert.notEqual(detector.inspect(i%2 ? b : a, 200+i*130), 'ready')
  assert.equal(detector.inspect(a, 2000), 'moving')
  assert.equal(detector.inspect(a, 2500), 'steady')
  assert.equal(detector.inspect(a, 3000), 'ready')
  detector.remember(a)
  assert.equal(detector.inspect(a, 3500), 'same')
  assert.equal(detector.inspect(b, 3700), 'moving')
  assert.equal(detector.inspect(b, 4100), 'steady')
  assert.equal(detector.inspect(b, 4600), 'ready')
})

test('录屏提取跳过过渡帧，题号变化可区分相似题面', () => {
  const detector = new PageDetector('recording')
  const a = samplePage(77)
  detector.remember(a, 8)
  assert.equal(detector.inspect(a, 0, 8), 'same')
  assert.equal(detector.inspect(a, 100, 9), 'moving')
  assert.equal(detector.inspect(a, 350, 9), 'steady')
  assert.equal(detector.inspect(a, 550, 9), 'ready')
  assert.equal(detector.inspect(a, 20, 9), 'moving')
})

function scanned(number: number, seconds: number, order: number): Capture {
  return { id: String(order), name: '扫描示例', createdAt: now, updatedAt: now, batch: '卷', thumb: '',
    type: QuestionType.MISTAKE, starred: false, drafts: [],
    scan: { kind: 'recording', title: '卷', number, seconds, order, numbered: true } }
}

test('核对只用读出的编号，漏号定位不改图，重复或已处理的页不发送', () => {
  const rows = [scanned(5, 5, 1), scanned(1, 1, 2), scanned(2, 2, 3), scanned(5, 6, 4)].sort(scanOrder)
  const check = checkScan(rows, 5, true)
  assert.deepEqual(check.missing, [3,4])
  assert.equal(check.flagged.length, 2)
  assert.deepEqual(checkScan(rows, 5, false).missing, [])
  assert.equal(locateGap(rows, 3, 10), 3)
  assert.equal(locateGap(rows, 4, 10), 4)
  assert.deepEqual(pickScanPages(rows, rows, '1,2').map(r => r.id), ['2','3'])
  assert.throws(() => pickScanPages(rows, rows, '5'))
  assert.throws(() => pickScanPages(rows, [], '2'))
  assert.throws(() => pickScanPages(rows, rows, '3'))
})

import { compareChoices } from '../src/services/intake'

test('答题卡比对忽略选择顺序，未知和不兼容答案留待核对', () => {
  assert.equal(compareChoices('ABC','cba'), true)
  assert.equal(compareChoices('错','对'), false)
  assert.equal(compareChoices('A',''), undefined)
  assert.equal(compareChoices('正确','错'), undefined)
  assert.equal(compareChoices('对','A'), undefined)
  const row = scanned(2, 5, 1)
  row.drafts = ['1','2','3'].map(number => ({...draftFrom(), number}))
  const [result] = applyNumbers([row], '', '1A 2B 3C', '1A 2C', true)
  assert.deepEqual(result.drafts.map(d => d.selected), [false,true,false])
  assert.equal(result.drafts[1].myAnswer,'C')
  assert.throws(() => applyNumbers([row], '', '3C', '1A', true))
  assert.throws(() => applyNumbers([row], '', '1A', '4A', true))
  assert.deepEqual(row.drafts.map(d => d.myAnswer), ['','',''])
})

test('扫描元数据可从 v3 恢复并拒绝无效的录屏位置和期望张数', () => {
  const backup = JSON.parse(sample)
  const row = scanned(2,1.5,3)
  row.thumb = 'data:image/jpeg;base64,YQ=='
  backup.version = 3
  backup.inbox = [row]
  const result = parseBackup(JSON.stringify(backup)).inbox[0] as Capture
  assert.equal(result.scan?.seconds, 1.5)
  row.scan!.expected = 1000000
  assert.throws(() => parseBackup(JSON.stringify(backup)))
  row.scan!.expected = 20
  row.scan!.seconds = -2
  assert.throws(() => parseBackup(JSON.stringify(backup)))
})

import { correctCount, draftPaper, pagesForNumbers, paperTotals, parseResults, resultFields } from '../src/services/paperCore'

test('整卷得分区分未知与零，未答计入分母，汇总按题量加权', () => {
  const paper = draftPaper([scanned(1,1,1)])
  const partial = parseResults({ ...resultFields(), total: '100', wrongNumbers: '9,11-13' })
  assert.equal(partial.wrong,4)
  assert.equal(correctCount(partial), undefined)
  const full = parseResults({ ...resultFields(), total: '130', wrong: '30', blank: '4', wrongNumbers: '1,3-6' })
  assert.equal(correctCount(full),96)
  const perfect = parseResults({ ...resultFields(), total: '10', wrong: '0', blank: '0' })
  assert.deepEqual(paperTotals([paper, {...paper,stats:full},{...paper,stats:perfect}]),{ total:140,correct:106,complete:2 })
  for (const wrong of [{total:'0'}, {total:'2',wrong:'2',blank:'1'}, {wrongNumbers:'1-5',blankNumbers:'3'},
    {wrongNumbers:'1,3',wrong:'1'}, {total:'10',blankNumbers:'11'}]) {
    assert.throws(()=>parseResults({...resultFields(),...wrong}))
  }
})

test('按需查找合并同页，排除报告，明确标出缺号和重复号码', () => {
  const order = [scanned(2,3,1),scanned(1,1,2),scanned(3,4,3)]
  const { pages } = draftPaper(order)
  assert.equal(pages[0].id,'2')
  pages[0].numbers='1-5'
  pages[1].numbers='5-9'
  pages[2].numbers='10-15'
  pages[2].role='report'
  assert.deepEqual(pagesForNumbers(pages,[1,4,5,10]), {ids:['2'],missing:[10],repeated:[5]})
  assert.throws(()=>draftPaper([order[0],{...order[1],batch:'另一套'}]))
})

test('v4 备份恢复试卷与原件，拒绝缺图、统计冲突或引用失效', () => {
  const paper=draftPaper([scanned(4, 5, 1)])
  paper.pages[0].thumb='data:image/jpeg;base64,YQ=='
  const raw={version:4,papers:[paper],originals:[{id:'1',image:'data:image/jpeg;base64,YQ=='}]}
  assert.equal(parseBackup(JSON.stringify(raw)).papers.length,1)
  assert.throws(()=>parseBackup(JSON.stringify({...raw,originals:[]})))
  paper.stats={total:4,wrong:3,blank:4,wrongNumbers:[],blankNumbers:[]}
  assert.throws(()=>parseBackup(JSON.stringify(raw)))
  paper.stats={wrongNumbers:[],blankNumbers:[]}
  paper.originalIds=[]
  assert.throws(()=>parseBackup(JSON.stringify(raw)))
})

import { mapPageStarts } from '../src/services/paperCore'

test('纸卷批量标注只处理试题页，拒绝少填、重复、越界和未知总数', () => {
  const { pages } = draftPaper([scanned(1,1,1),scanned(6,2,2),scanned(9,3,3)])
  pages[1].role='report'
  const updated=mapPageStarts(pages,'1，9',10)
  assert.deepEqual(updated.map(r=>r.numbers),['1-8','6','9-10'])
  assert.deepEqual(pagesForNumbers(updated,[6,8,10]).ids,['1','3'])
  for (const v of ['1','3,3','1,11','-1,8','4,1']) assert.throws(()=>mapPageStarts(pages,v,10))
  assert.throws(()=>mapPageStarts(pages,'1,9'))
})
import { extractQuestions, localAnswers, localScore, readLines } from '../src/services/localText'
import { imageBlob } from '../src/db/originals'

test('PDF 按坐标复位后置题号，保留年份、正文的 A、B 和小数', () => {
  const item = (str:string,x:number,y:number) => ({str,transform:[12,0,0,-12,x,y],height:12})
  const text=readLines([item('2025 年 A、B 两地相距多少？',68,100),item('20.',45,100.5),
    item('A. 1 B. 2 C. 3 D. 4',68,125),item('2.5% 是增长率',68,155),item('4 / 5',280,822)],595,842)
  const {questions}=extractQuestions([{id:'a',text}])
  assert.equal(questions.length,1)
  assert.equal(questions[0].draft.number,'20')
  assert.match(questions[0].draft.questionStem,/2025 年 A、B/)
  assert.ok(!questions[0].draft.local?.note)
  assert.ok(!text.includes('4 / 5'))
})

test('分题型重置时全卷编号，连续编号保持原样，缺号不猜', () => {
  const q=(n:string)=>extractQuestions([{id:'a',text:'一、判断题\n1. 甲（ ）\n2. 乙（ ）\n二、单项选择题\n'+n+'. 第三题\nA. 甲 B. 乙 C. 丙 D. 丁'}])
  assert.deepEqual(q('1').questions.map(i=>i.draft.number),['1','2','3'])
  assert.equal(q('1').questions.at(-1)?.draft.local?.printed,'1')
  assert.equal(q('1').reset,true)
  assert.equal(q('3').reset,false)
  assert.equal(q('4').questions.at(-1)?.draft.number,'4')
})

test('跨页归属、材料与下一题分别处理，不混入非连续页面', () => {
  const input = [
    {id:'a',text:'二、单项选择题\n1. 第一道题\nA. 甲 B. 乙'},
    {id:'b',text:'C. 丙 D. 丁\n阅读材料，作答下列问题\n钢材产量增加',continuous:true},
    {id:'c',text:'2. 根据上述资料，产量如何变化？\nA. 甲 B. 乙 C. 丙 D. 丁',continuous:true},
    {id:'e',text:'无关文本'},
  ]
  const {questions}=extractQuestions(input)
  assert.equal(questions.length,2)
  assert.deepEqual(questions[0].draft.local?.related,['b'])
  assert.equal(questions[0].draft.questionStem.includes('钢材'),false)
  assert.ok(questions[1].draft.questionStem.includes('钢材'))
  assert.ok(!questions[1].draft.questionStem.includes('无关文本'))
  assert.deepEqual(questions[1].draft.local?.related,['b'])
})

test('图片按印刷题号拆分，未读到题号保留待核对状态，不猜答案', () => {
  const sample=extractQuestions([{id:'a',image:true,text:'3， 一加一等于多少？\nA， 一 B， 二 C， 三 D， 四\n正确答案：B 我的答案：A\n4 下列哪项是正确的？\nA. 甲 B. 乙'}])
  assert.equal(sample.questions.length,2)
  const [first,second]=sample.questions
  assert.equal(first.draft.correctAnswer,'B')
  assert.equal(first.draft.myAnswer,'A')
  assert.equal(second.draft.correctAnswer,'')
  assert.match(second.draft.local!.note,/选项可能不全/)
  const one=extractQuestions([{id:'b',image:true,text:'已知甲比乙大，谁更大？'}])
  assert.equal(one.questions[0].draft.number,'')
  assert.equal(extractQuestions([{id:'b',image:true,text:'封面'}]).questions.length,0)
})

test('成绩与答案按明确标注提取，重复答案拒绝，空白不计零分', () => {
  assert.equal(localAnswers('参考答案：1A 2BC\n3. 对'), '1A 2BC 3对')
  assert.throws(()=>localAnswers('1.A 1.B'))
  assert.throws(()=>localAnswers('没有答案'))
  const result=localScore('总题数：130\n答错数：10\n错题号：5、11、18')
  assert.equal(result.total,'130')
  assert.equal(result.wrong,'10')
  assert.equal(result.blank,'')
  assert.deepEqual(parseResults(result).wrongNumbers,[5,11,18])
  assert.throws(()=>localScore('正确率 92.5%'))
})

test('原件兼容旧 Blob 与新字节记录，逐字节保持原样',async()=>{
  const old=new Blob(['hello'],{type:'image/png'})
  assert.equal(imageBlob({id:'old',image:old}),old)
  const fromBytes=imageBlob({id:'new',image:await old.arrayBuffer(),mime:old.type})
  assert.equal(fromBytes.type,'image/png')
  assert.equal(await fromBytes.text(),'hello')
})
