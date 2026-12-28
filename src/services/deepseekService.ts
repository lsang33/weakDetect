import compactPrompt from '../prompts/compact.txt?raw'
import detailedPrompt from '../prompts/detailed.txt?raw'
import freePrompt from '../prompts/free.txt?raw'
import { diagnose, diagnoseStep1b, BASE_SYSTEM, type DiagnosisResult } from './diagnosisCore'

const DS_URL = 'https://api.deepseek.com/v1/chat/completions'

/** 兼容旧版模型名: reasoner→deepseek-v4-pro, chat→deepseek-v4-flash */
export function getDsModelName(): string {
  const raw = localStorage.getItem('ds_model')
  if (raw === 'reasoner') return 'deepseek-v4-pro'
  if (raw === 'chat') return 'deepseek-v4-flash'
  return raw || 'deepseek-v4-pro'
}

const SYSTEM_STYLES: Record<string, string> = {
  compact: BASE_SYSTEM + '\n\n' + compactPrompt,
  detailed: BASE_SYSTEM + '\n\n' + detailedPrompt,
  free: BASE_SYSTEM + '\n\n' + freePrompt,
}

async function callDS(messages: { role: string; content: string }[], apiKey: string, maxTokens = 3000, model = 'deepseek-v4-pro'): Promise<string> {
  const resp = await fetch(DS_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(120000),
    headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.3 }),
  })
  if (!resp.ok) { throw new Error(`DeepSeek API失败(${resp.status})`) }
  const data = await resp.json()
  return (data?.choices?.[0]?.message?.content || '').trim()
}

export async function validateDeepseekKey(apiKey: string, model = getDsModelName()): Promise<boolean> {
  try {
    await callDS([{ role: 'user', content: 'hi' }], apiKey, 1, model)
    return true
  } catch {
    return false
  }
}

export async function deepseekDiagnose(
  questionStem: string, correctAnswer: string, myAnswer: string | undefined,
  moduleName: string, apiKey: string, style = 'compact', dsModel = 'deepseek-v4-pro',
): Promise<DiagnosisResult> {
  return diagnose(
    questionStem, correctAnswer, myAnswer, moduleName, style,
    (messages, maxTokens) => callDS(messages, apiKey, maxTokens, dsModel),
    SYSTEM_STYLES[style] || SYSTEM_STYLES.compact,
  )
}

export async function deepseekDiagnoseStep1b(
  questionStem: string, correctAnswer: string, myAnswer: string | undefined,
  moduleName: string, apiKey: string, style = 'compact', dsModel = 'deepseek-v4-pro',
): Promise<DiagnosisResult> {
  return diagnoseStep1b(
    questionStem, correctAnswer, myAnswer, moduleName, style,
    (messages, maxTokens) => callDS(messages, apiKey, maxTokens, dsModel),
    SYSTEM_STYLES[style] || SYSTEM_STYLES.compact,
  )
}
