import { db } from '../db'
import { mapModule, JudgmentSubType, JUDGMENT_SUB_LABELS } from '../models/exam'
import { batchDiagnosisQueue } from '../services/batchDiagnosisQueue'
import { useState } from 'react'
import { ArrowLeft, Save, ChevronDown, ChevronUp, CheckSquare, Square } from 'lucide-react'
import { useMistakeActions } from '../hooks/useMistakes'
import {
  ExamModule, ErrorType, EntryType, QuestionType,
  MODULE_LABELS, MODULE_COLORS,
} from '../lib/constants'
import { cn } from '../lib/cn'
import type { OcrResult } from '../services/ocrService'
import type { CreateMistakeInput } from '../models/mistake'

const ALL_MODULES = Object.values(ExamModule) as ExamModule[]

export function BatchConfirm({ results, failedCount = 0, onBack, questionType, errorType }: { questionType: QuestionType; errorType: ErrorType; results: OcrResult[]; failedCount?: number; onBack: () => void }) {
  const { create } = useMistakeActions()
  const [saving, setSaving] = useState(false)
  const [saveDone, setSaveDone] = useState(false)
  const [questions, setQuestions] = useState(
    results.map(r => ({
      ...r,
      myAnswer: r.myAnswer ?? '',
      selected: true,
      needDiag: false,
      expanded: !mapModule(r.module),
    }))
  )

  function toggleSelect(i: number) {
    setQuestions(prev => { const n = [...prev]; n[i] = { ...n[i], selected: !n[i].selected }; return n })
  }

  function toggleExpand(i: number) {
    setQuestions(prev => { const n = [...prev]; n[i] = { ...n[i], expanded: !n[i].expanded }; return n })
  }

  function updateField(i: number, field: 'questionStem' | 'correctAnswer' | 'myAnswer' | 'module' | 'knowledgePoint' | 'difficulty', value: string) {
    setQuestions(prev => {
      const n = [...prev]
      if (field === 'difficulty') {
        const num = Number(value)
        n[i] = { ...n[i], difficulty: (Number.isInteger(num) && num >= 1 && num <= 5 ? num : 3) as 1 | 2 | 3 | 4 | 5 }
      } else {
        n[i] = { ...n[i], [field]: value }
      }
      return n
    })
  }

  const selectedCount = questions.filter(q => q.selected).length

  async function handleSave() {
    const selected = questions.filter(q => q.selected)
    const invalid = questions.findIndex(q => q.selected && (!mapModule(q.module) || !q.questionStem.trim() ||
      (q.needDiag && !q.correctAnswer.trim())))
    if (invalid >= 0) {
      window.alert(`请补全第 ${invalid + 1} 题的科目、题干及诊断所需的正确答案`)
      return
    }
    setSaving(true)
    try {
      const records = await db.transaction('rw', db.mistakes, async () => {
        const created = []
        for (const q of selected) {
          const module = mapModule(q.module)!
          const input: CreateMistakeInput = {
            entryType: EntryType.PHOTO, questionType, module, errorType, questionNumber:q.number || undefined,
            knowledgePoint: q.knowledgePoint.trim(), subCategory: q.subCategory.trim(),
            questionStem: q.questionStem.trim(), correctAnswer: q.correctAnswer.trim() || undefined,
            difficulty: q.difficulty, myAnswer: q.myAnswer.trim() || undefined,
            judgmentSubType: module === ExamModule.JUDGMENT ? Object.values(JudgmentSubType).find(
              sub => sub === q.judgmentSubType || JUDGMENT_SUB_LABELS[sub] === q.judgmentSubType
            ) : undefined,
          }
          created.push(await create(input))
        }
        return created
      })
      setSaveDone(true)
      const targets = records.filter((_, i) => selected[i].needDiag)
      if (targets.length) {
        try { await batchDiagnosisQueue.start(targets) }
        catch { window.alert('题目已保存，诊断任务未加入。可从错题本重试。') }
      }
    } catch {
      window.alert('批量保存失败，请检查存储空间后重试')
    } finally {
      setSaving(false)
    }
  }

  if (saveDone) {
    return (
      <div className="text-center py-12 animate-fade-in">
        <div className="w-14 h-14 mx-auto mb-4 rounded-xl border border-pine/30 bg-pine/10 flex items-center justify-center">
          <Save size={26} className="text-pine" />
        </div>
        <p className="font-serif-cn text-lg font-bold text-ink mb-1">已保存 {selectedCount} 道题</p>
        <p className="text-xs text-ink-muted">可在错题本查看题目、诊断进度及失败提示</p>
        <div className="flex gap-2 mt-6 justify-center">
          <button onClick={onBack}
            className="px-5 py-2 rounded-lg bg-ink text-paper text-xs font-semibold">继续拍照</button>
        </div>
      </div>
    )
  }

  return (
    <div className="animate-fade-in space-y-3">
      <div className="flex items-center justify-between pb-2 border-b border-rule">
        <button onClick={onBack} className="flex items-center gap-1 text-xs text-ink-muted hover:text-ink">
          <ArrowLeft size={15} /> 返回
        </button>
        <span className="text-xs text-ink-muted tabular">
          识别成功 {results.length} 题{failedCount > 0 ? <span className="text-vermilion ml-1">（{failedCount} 张失败已跳过）</span> : ''}
        </span>
      </div>

      {/* 批量操作 */}
      <div className="flex gap-4">
        <button onClick={() => {
          const allSel = questions.every(q => q.selected)
          setQuestions(prev => prev.map(q => ({ ...q, selected: !allSel })))
        }} className="text-xs text-indigoSeal font-medium underline">
          {questions.every(q => q.selected) ? '取消全选' : '全选'}
        </button>
        <button onClick={() => {
          setQuestions(prev => prev.map(q => ({ ...q, needDiag: q.selected })))
        }} className="text-xs text-indigoSeal font-medium underline">
          勾选的标记诊断
        </button>
      </div>

      {/* 题目列表 */}
      <div className="divide-y divide-rule border-t border-b border-rule">
        {questions.map((q, i) => (
          <div key={i} className="py-2.5">
            {/* 摘要行 */}
            <div className="flex items-center gap-2">
              <button onClick={() => toggleSelect(i)}>
                {q.selected ? <CheckSquare size={17} className="text-ink" /> : <Square size={17} className="text-ink-faint" />}
              </button>
              <span className="text-xs font-serif-cn font-bold text-ink-faint shrink-0 tabular">#{i + 1}</span>
              <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded text-paper shrink-0"
                style={{ backgroundColor: MODULE_COLORS[mapModule(q.module)!] || '#946329' }}>
                {MODULE_LABELS[mapModule(q.module)!] || '请选择科目'}
              </span>
              <p className="text-xs text-ink truncate flex-1">{q.knowledgePoint || q.questionStem?.slice(0, 30)}</p>
              {q.correctAnswer && (
                <span className="text-[10px] font-bold text-pine shrink-0">答:{q.correctAnswer}</span>
              )}
              <button onClick={() => toggleExpand(i)} className="shrink-0 text-ink-faint">
                {q.expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            </div>

            {/* 快捷选「我的答案」行（免展开快速点选） */}
            <div className="flex items-center gap-1.5 mt-1.5 pl-6">
              <span className="text-[10px] text-ink-faint shrink-0">我选:</span>
              {['A', 'B', 'C', 'D'].map(ch => (
                <button
                  key={ch}
                  onClick={() => updateField(i, 'myAnswer', q.myAnswer === ch ? '' : ch)}
                  className={cn(
                    'w-6 h-5 rounded text-[10px] font-semibold border transition-colors',
                    q.myAnswer === ch
                      ? 'bg-vermilion text-paper border-vermilion'
                      : 'bg-paper-card text-ink-muted border-rule'
                  )}
                >
                  {ch}
                </button>
              ))}
              {q.needDiag && <span className="text-[10px] text-indigoSeal ml-auto">需诊断</span>}
            </div>

            {/* 展开编辑区 */}
            {q.expanded && (
              <div className="mt-2.5 pl-6 space-y-2.5">
                <div>
                  <label className="text-[10px] text-ink-faint">题目原文</label>
                  <textarea value={q.questionStem} rows={1}
                    ref={el => { if (el) requestAnimationFrame(() => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px' }) }}
                    onInput={e => { updateField(i, 'questionStem', e.currentTarget.value); e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = e.currentTarget.scrollHeight + 'px' }}
                    className="w-full mt-0.5 px-2.5 py-1.5 rounded-md border border-rule text-xs bg-paper-card text-ink font-serif-cn leading-relaxed resize-none overflow-hidden" />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[10px] text-ink-faint">正确答案</label>
                    <input value={q.correctAnswer} onChange={e => updateField(i, 'correctAnswer', e.target.value)}
                      className="w-full mt-0.5 px-2 py-1.5 rounded-md border border-rule text-xs bg-paper-card text-pine font-semibold" />
                  </div>
                  <div>
                    <label className="text-[10px] text-ink-faint">我的答案</label>
                    <input value={q.myAnswer || ''} onChange={e => updateField(i, 'myAnswer', e.target.value)}
                      placeholder="选填"
                      className="w-full mt-0.5 px-2 py-1.5 rounded-md border border-rule text-xs bg-paper-card text-vermilion font-semibold" />
                  </div>
                  <div>
                    <label className="text-[10px] text-ink-faint">难度</label>
                    <input value={q.difficulty} onChange={e => updateField(i, 'difficulty', e.target.value)}
                      className="w-full mt-0.5 px-2 py-1.5 rounded-md border border-rule text-xs bg-paper-card text-ink tabular" />
                  </div>
                </div>
                <div>
                  <label className="text-[10px] text-ink-faint">所属模块</label>
                  <div className="grid grid-cols-2 gap-1.5 mt-1">
                    {ALL_MODULES.map(m => (
                      <button key={m} onClick={() => updateField(i, 'module', MODULE_LABELS[m])}
                        className={cn('px-2 py-1.5 rounded-md text-xs font-medium border text-center',
                          mapModule(q.module) === m ? 'text-paper border-transparent' : 'bg-paper-card text-ink-muted border-rule')}
                        style={mapModule(q.module) === m ? { backgroundColor: MODULE_COLORS[m] } : undefined}>
                        {MODULE_LABELS[m]}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="text-[10px] text-ink-faint">知识点</label>
                  <input value={q.knowledgePoint} onChange={e => updateField(i, 'knowledgePoint', e.target.value)}
                    className="w-full mt-0.5 px-2.5 py-1.5 rounded-md border border-rule text-xs bg-paper-card text-ink" />
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => { const n = [...questions]; n[i] = { ...n[i], needDiag: !n[i].needDiag }; setQuestions(n) }}
                    className={cn('text-xs px-2.5 py-1 rounded-md border',
                      q.needDiag ? 'bg-indigoSeal text-paper border-indigoSeal' : 'bg-paper-card text-ink-muted border-rule')}>
                    {q.needDiag ? '需诊断' : '标记需诊断'}
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* 底部保存 */}
      <div className="sticky bottom-0 bg-paper/95 backdrop-blur rounded-lg p-3 border border-rule shadow-md">
        <div className="flex items-center justify-between mb-2 tabular">
          <span className="text-xs text-ink-muted">已选 {selectedCount} / {results.length} 道</span>
          <span className="text-[11px] text-indigoSeal">{questions.filter(q => q.selected && q.needDiag).length} 道需诊断</span>
        </div>
        <button onClick={handleSave} disabled={selectedCount === 0 || saving}
          className={cn('w-full py-2.5 rounded-lg font-semibold text-xs flex items-center justify-center gap-2',
            selectedCount && !saving ? 'bg-ink text-paper active:scale-[0.98]' : 'bg-rule text-ink-faint')}>
          <Save size={15} /> {saving ? '保存中...' : `保存所选（${selectedCount} 道）`}
        </button>
        <p className="text-[10px] text-ink-faint text-center mt-1.5">保存时，已标记的题将发送给当前 AI 服务进行诊断。进度见错题本。</p>
      </div>
    </div>
  )
}
