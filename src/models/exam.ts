/** 六大考试模块 */
export enum ExamModule {
  VERBAL = 'verbal',
  QUANTITATIVE = 'quantitative',
  JUDGMENT = 'judgment',
  DATA_ANALYSIS = 'data_analysis',
  COMMON_KNOWLEDGE = 'common_knowledge',
  POLITICAL = 'political',
}

/** 判断推理子类型 */
export enum JudgmentSubType {
  GRAPHIC = 'graphic',
  DEFINITION = 'definition',
  ANALOGY = 'analogy',
  LOGIC = 'logic',
}

/** 错误类型 */
export enum ErrorType {
  UNCLASSIFIED = 'unclassified',
  KNOWLEDGE_GAP = 'knowledge_gap',
  CARELESSNESS = 'carelessness',
  TIME_PRESSURE = 'time_pressure',
  MISREADING = 'misreading',
}

/** 录入方式 */
export enum EntryType {
  MANUAL = 'manual',
  PHOTO = 'photo',
}

/** 题目类型 */
export enum QuestionType {
  MISTAKE = 'mistake',
  DOUBTFUL = 'doubtful',
}

/** 难度 */
export type Difficulty = 1 | 2 | 3 | 4 | 5

/** 模块中文标签 */
export const MODULE_LABELS: Record<ExamModule, string> = {
  [ExamModule.VERBAL]: '言语理解与表达',
  [ExamModule.QUANTITATIVE]: '数量关系',
  [ExamModule.JUDGMENT]: '判断推理',
  [ExamModule.DATA_ANALYSIS]: '资料分析',
  [ExamModule.COMMON_KNOWLEDGE]: '常识判断',
  [ExamModule.POLITICAL]: '政治理论',
}

/** 模块短标签（用于图表等空间有限的场景） */
export const MODULE_SHORT_LABELS: Record<ExamModule, string> = {
  [ExamModule.VERBAL]: '言语',
  [ExamModule.QUANTITATIVE]: '数量',
  [ExamModule.JUDGMENT]: '判断',
  [ExamModule.DATA_ANALYSIS]: '资料',
  [ExamModule.COMMON_KNOWLEDGE]: '常识',
  [ExamModule.POLITICAL]: '政治',
}

/** 判断推理子类型中文标签 */
export const JUDGMENT_SUB_LABELS: Record<JudgmentSubType, string> = {
  [JudgmentSubType.GRAPHIC]: '图形推理',
  [JudgmentSubType.DEFINITION]: '定义判断',
  [JudgmentSubType.ANALOGY]: '类比推理',
  [JudgmentSubType.LOGIC]: '逻辑判断',
}

/** 错误类型中文标签 */
export const ERROR_TYPE_LABELS: Record<ErrorType, string> = {
  [ErrorType.UNCLASSIFIED]: '待归因',
  [ErrorType.KNOWLEDGE_GAP]: '知识点盲区',
  [ErrorType.CARELESSNESS]: '粗心大意',
  [ErrorType.TIME_PRESSURE]: '时间不足',
  [ErrorType.MISREADING]: '审题偏差',
}

/** 错误类型短标签 */
export const ERROR_TYPE_SHORT_LABELS: Record<ErrorType, string> = {
  [ErrorType.UNCLASSIFIED]: '待定',
  [ErrorType.KNOWLEDGE_GAP]: '盲区',
  [ErrorType.CARELESSNESS]: '粗心',
  [ErrorType.TIME_PRESSURE]: '时间',
  [ErrorType.MISREADING]: '审题',
}

/** 模块颜色映射（墨韵考卷 6 色板，拉开数量与政治色相） */
export const MODULE_COLORS: Record<ExamModule, string> = {
  [ExamModule.VERBAL]: '#1B3B6F',
  [ExamModule.QUANTITATIVE]: '#C93B2B',
  [ExamModule.JUDGMENT]: '#5B3E96',
  [ExamModule.DATA_ANALYSIS]: '#A15C07',
  [ExamModule.COMMON_KNOWLEDGE]: '#1F6E52',
  [ExamModule.POLITICAL]: '#8E2949',
}

/** 模块浅底色映射（用于柔和标签与选中态） */
export const MODULE_BG_COLORS: Record<ExamModule, string> = {
  [ExamModule.VERBAL]: '#EBF0F7',
  [ExamModule.QUANTITATIVE]: '#FAECEA',
  [ExamModule.JUDGMENT]: '#F1EEF8',
  [ExamModule.DATA_ANALYSIS]: '#F8F0E0',
  [ExamModule.COMMON_KNOWLEDGE]: '#E8F3EE',
  [ExamModule.POLITICAL]: '#F6EAEF',
}

/** 错误类型颜色映射 */
export const ERROR_TYPE_COLORS: Record<ErrorType, string> = {
  [ErrorType.UNCLASSIFIED]: '#6B6E70',
  [ErrorType.KNOWLEDGE_GAP]: '#C93B2B',
  [ErrorType.CARELESSNESS]: '#B4690E',
  [ErrorType.TIME_PRESSURE]: '#1B3B6F',
  [ErrorType.MISREADING]: '#5B3E96',
}

/** 录入方式标签 */
export const ENTRY_TYPE_LABELS: Record<EntryType, string> = {
  [EntryType.MANUAL]: '手录',
  [EntryType.PHOTO]: '拍照',
}

/** 题目类型标签 */
export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  [QuestionType.MISTAKE]: '错题',
  [QuestionType.DOUBTFUL]: '存疑',
}

/** 改进结果 */
export type ImprovementResult = 'helped' | 'not_sure' | 'no_effect'

export const IMPROVEMENT_RESULT_LABELS: Record<ImprovementResult, string> = {
  helped: '有帮助',
  not_sure: '不确定',
  no_effect: '没帮助',
}

/** 难度标签 */
export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  1: '很简单',
  2: '较简单',
  3: '中等',
  4: '较难',
  5: '很难',
}

/** 模型标签与数据库枚举共用一份映射，无法识别时留给用户确认。 */
export function mapModule(value: unknown): ExamModule | undefined {
  if (typeof value !== 'string') return
  const label = value.trim()
  return Object.values(ExamModule).find(m =>
    m === label || MODULE_LABELS[m] === label || MODULE_SHORT_LABELS[m] === label)
}
