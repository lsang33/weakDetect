import { bankPrompt, qwenRows } from './bankQwen'

const DASHSCOPE_URL = 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'

export interface OcrResult {
  number?: string
  questionStem: string
  module: string
  knowledgePoint: string
  subCategory: string
  correctAnswer: string
  myAnswer?: string
  difficulty: 1 | 2 | 3 | 4 | 5
  judgmentSubType?: string
  errorType?: string
  explanation?: string
}

// Re-encode locally so the upload contains no source filename or EXIF data.
async function fileToBase64(file: Blob, maxSize: number): Promise<string> {
  const url=URL.createObjectURL(file)
  const img=new Image()
  const canvas=document.createElement('canvas')
  try {
    img.src=url
    await img.decode()
    const ratio=Math.min(1,maxSize/Math.max(img.naturalWidth,img.naturalHeight))
    canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio))
    canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio))
    const ctx=canvas.getContext('2d')
    if (!ctx) throw new Error()
    ctx.fillStyle='#fff'
    ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.drawImage(img,0,0,canvas.width,canvas.height)
    const image=canvas.toDataURL('image/jpeg',0.9)
    if (!image.startsWith('data:image/jpeg;base64,')) throw new Error()
    return image
  } catch { throw new Error('图片转换失败，请检查原图') }
  finally {
    img.removeAttribute('src')
    URL.revokeObjectURL(url)
    canvas.width=canvas.height=0
  }
}

async function callVL(imageFile: Blob, apiKey: string, prompt: string, page = false, signal?:AbortSignal): Promise<string> {
  if (!apiKey.trim()) throw new Error('请先在设置中填写通义千问 API Key')
  signal?.throwIfAborted()
  const image = await fileToBase64(imageFile, page ? 2560 : 1440)
  signal?.throwIfAborted()
  const ctrl = new AbortController()
  const cancel=()=>ctrl.abort()
  signal?.addEventListener('abort',cancel,{once:true})
  const timeout=window.setTimeout(cancel,120000)
  try {
    const response = await fetch(DASHSCOPE_URL, {
      method: 'POST', signal:ctrl.signal, redirect:'error',
      headers: { 'Authorization': 'Bearer '+apiKey.trim(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'qwen-vl-max',
        input: { messages: [{role:'user',content:[{image},{text:prompt}]}] },
        parameters: { max_tokens: page ? 8000 : 4000 },
      }),
    })
    if (response.status===401 || response.status===403) throw new Error('千问授权失败，请检查 API Key 和视觉模型权限')
    if (response.status===429) throw new Error('千问请求受限，请稍后重试')
    if (!response.ok) throw new Error('千问识别失败（'+response.status+'）')
    const data=await response.json()
    const choice=data?.output?.choices?.[0]
    if (choice?.finish_reason==='length') throw new Error('千问返回内容被截断，请分区域拍摄')
    const text=choice?.message?.content?.[0]?.text
    if (typeof text!=='string' || !text.trim()) throw new Error('千问未返回识别结果')
    return text
  } catch (error) {
    signal?.throwIfAborted()
    if (ctrl.signal.aborted) throw new Error('千问识别超时，请检查网络后重试',{cause:error})
    if (error instanceof TypeError) throw new Error('无法连接千问，请检查网络',{cause:error})
    throw error
  } finally {
    window.clearTimeout(timeout)
    signal?.removeEventListener('abort',cancel)
  }
}

export async function transcribeBankPage(image:Blob,page:number,key:string,signal:AbortSignal) {
  return qwenRows(await callVL(image,key,bankPrompt,true,signal),page)
}

/** 从 JSON 字符串中提取并解析第一个对象/数组 */
function extractJsonArray<T>(text: string): T[] {
  let json = text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim()
  json = json.replace(/"([^"\\]|\\.)*"/g, (match: string) =>
    match.replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t'))
  try {
    const parsed = JSON.parse(json)
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    const m = json.match(/\[[\s\S]*\]/)
    if (m) { try { return JSON.parse(m[0]) as T[] } catch { /* fall */ } }
    const o = json.match(/\{[\s\S]*\}/)
    if (o) { try { return [JSON.parse(o[0]) as T] } catch { /* fall */ } }
    throw new Error('识别结果格式异常，请重试或手动整理')
  }
}

/** 调用通义千问 VL 提取题目信息（单题） */
export async function analyzeExamImage(imageFile: File, apiKey: string): Promise<OcrResult> {
  const prompt = `你是一位公务员考试辅导专家。请分析这道题目的图片，返回 JSON 格式（只返回 JSON，不要其他任何文字）：

{
  "questionStem": "题目完整原文，包括所有选项",
  "module": "言语理解与表达/数量关系/判断推理/资料分析/常识判断/政治理论",
  "knowledgePoint": "具体知识点，如：排列组合-分类讨论/主旨概括-转折关系/增长率计算-基期比重",
  "subCategory": "细分考点，如：容斥原理/工程问题/细节理解题",
  "correctAnswer": "正确答案（单个选项字母或数值）",
  "difficulty": 1-5的整数,
  "judgmentSubType": "仅判断推理模块填写：图形推理/定义判断/类比推理/逻辑判断，其他模块不填",
  "explanation": "简短解题思路（100字以内）"
}

注意：
- module 必须是六个选项之一，不要加其他文字
- 自动忽略图片中的手写草稿、铅笔/圆珠笔圈画、红蓝笔批注和刷题 App 的标红/标绿选项高亮，只还原干净的原始题干与选项
- 如果图片包含资料分析统计表格，请务必还原为标准 Markdown 表格格式（用 | 分隔列，并包含 |---|---| 表头分隔线），确保数字与单位准确无误
- correctAnswer 仅抄录明确印刷的正确答案或标准答案。不能依据手写批注、勾选、标绿或推理填写，未标明留空
- knowledgePoint 要具体到题型特征，不要笼统
- 保持题目原文完整，包括选项内容`

  const text = await callVL(imageFile, apiKey, prompt)
  return normalizeOcr(extractJsonArray<OcrResult>(text)[0])
}

function normalizeOcr(result: OcrResult): OcrResult {
  if (typeof result?.questionStem !== 'string' || !result.questionStem.trim()) {
    throw new Error('未识别到有效题干，请重新选择图片')
  }
  const field = (v: unknown) => typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''
  return {
    ...result, number: field(result.number), questionStem: formatQuestionStem(result.questionStem),
    difficulty: [1, 2, 3, 4, 5].includes(result.difficulty) ? result.difficulty : 3,
    module: field(result.module), correctAnswer: field(result.correctAnswer),
    knowledgePoint: field(result.knowledgePoint), subCategory: field(result.subCategory),
    myAnswer: field(result.myAnswer),
  }
}

/** 调用通义千问 VL 提取图片中所有题目（批量） */
export async function analyzeExamImageBatch(imageFile: Blob, apiKey: string): Promise<OcrResult[]> {
  const prompt = `你是一位公务员考试辅导专家。这张图片可能包含多道考试题目。请逐道提取每道题的完整信息，返回 JSON 数组（只返回 JSON，不要其他任何文字）：

{
  "number": "印刷题号，纯数字，没有就填空字符串",
  "myAnswer": "仅抄录页面明确写明的我的答案或你的选择。不能根据颜色、正误、手写或答案推断，未写明则留空",
  "questionStem": "题目完整原文，包括所有选项",
  "module": "言语理解与表达/数量关系/判断推理/资料分析/常识判断/政治理论",
  "knowledgePoint": "具体知识点，如：排列组合-分类讨论/主旨概括-转折关系/增长率计算-基期比重",
  "subCategory": "细分考点，如：容斥原理/工程问题/细节理解题",
  "correctAnswer": "只抄录图片明确标出的标准答案。不要自行解题或猜测，没有答案时填空字符串",
  "difficulty": 1-5的整数,
  "judgmentSubType": "仅判断推理模块填写：图形推理/定义判断/类比推理/逻辑判断，其他模块不填",
  "explanation": "简短解题思路（100字以内）"
}

注意：
- module 必须是六个选项之一，不要加其他文字
- 自动忽略图片中的手写草稿、圈画、批注和刷题 App 的标红/标绿高亮，只还原干净的原始题干与选项
- 如果包含资料分析统计表格，请还原为标准 Markdown 表格格式（用 | 分隔列并含 |---|---| 分隔线），确保数据准确
- 尽可能识别图片中所有题目，按顺序排列。共用材料要随每个小题保留，包含表格、选项。仅按印刷题号填写 number，不可自行编号。
- 如果某道题不完整或无法识别，跳过它
- 如果图片中只有一道题，仍然返回数组格式 [{...}]
- 保持题干原文完整，包括所有选项
- 如果图片有多个位置标注了答案，一一对应`

  const text = await callVL(imageFile, apiKey, prompt, true)
  const results = extractJsonArray<OcrResult>(text)
  if (!results.length) throw new Error('未识别到题目，请重新选择图片')
  return results.map(normalizeOcr)
}

/** 修复选项换行：确保每个 A. B. C. D. 前有换行（跳过 Markdown 表格行） */
function formatQuestionStem(stem: string): string {
  return stem
    .split('\n')
    .map(line => {
      if (line.trim().startsWith('|')) return line
      let fixed = line.replace(/([^、\n])([A-E]、)/g, '$1\n$2')
      fixed = fixed.replace(/([^.\n])([A-E]\.)\s*/g, '$1\n$2')
      fixed = fixed.replace(/([^)\n])(\([A-E]\))/g, '$1\n$2')
      return fixed
    })
    .join('\n')
}

/** 只读取原卷明确列出的题号和客观题答案。 */
export async function readAnswerSheet(image: Blob, key: string, personal = false, signal?: AbortSignal) {
  const task = personal ? '请只读取我在答题卡上明确填涂或标明的个人作答。忽略参考答案、未填和有涂改歧义的格子。'
    : '这是试卷答案页。请逐条抄录明确可见的题号和客观题标准答案。忽略个人作答。'
  const text = await callVL(image, key, task +
    '不要解题、猜测或补号。不清楚就略过。只返回 JSON 数组，例如 [{"number":1,"answer":"B"},{"number":2,"answer":"对"}]。', true,signal)
  const pairs = extractJsonArray<{ number: number; answer: string }>(text)
  const answers = new Map<number, string>()
  for (const pair of pairs) {
    const number = Number(pair?.number)
    const answer = String(pair?.answer ?? '').trim().toUpperCase()
    if (!Number.isSafeInteger(number) || number < 1 || answers.has(number) || !/^([A-E]+|对|错)$/.test(answer)) {
      throw new Error('答案页含重复或无效题号，请拆页或手工匹配')
    }
    answers.set(number, answer)
  }
  if (!answers.size) throw new Error('未识别到题号和答案')
  return Array.from(answers, ([n, a]) => n + a).join(' ')
}

/** Only a single explicitly chosen result screenshot is sent. Return a preview, never write scores. */
export async function readPaperReport(image: Blob, key: string) {
  const text = await callVL(image, key,
    '只抄录这张成绩单上明确标注的总题数 total、答错数 wrong（不含未答）、未答数 blank、答错题号 wrongNumbers、未答题号 blankNumbers。' +
    '不要抄分数或正确率，不根据相邻题号或未标明含义的颜色推测，不解题。题号用正整数数组，未知字段填 null。' +
    '只返回一个 JSON 对象，例如 {"total":100,"wrong":2,"blank":0,"wrongNumbers":[8,26],"blankNumbers":[]}。', true)
  const [report] = extractJsonArray<Record<string, unknown>>(text)
  function integer(value: unknown) {
    const input = String(value ?? '').trim()
    return /^\d{1,4}$/.test(input) ? input : ''
  }
  function numbers(value: unknown) {
    return Array.isArray(value) ? value.map(integer).filter(n => Number(n) > 0).join(',') : ''
  }
  const fields = { total: integer(report?.total), wrong: integer(report?.wrong), blank: integer(report?.blank),
    wrongNumbers: numbers(report?.wrongNumbers), blankNumbers: numbers(report?.blankNumbers) }
  if (!Object.values(fields).some(Boolean)) throw new Error('没有读到明确的成绩，请手动填写')
  return fields
}
