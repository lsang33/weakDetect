# 数据、备份与指标

[交接首页](../HANDOVER.md) · [业务与源码](architecture.md) · [验证记录](verification.md)

适用于 1.6.0。本文记录实际计分、复习和导入规则。

## 先保护个人数据

**换机、改库、清理浏览器或回退版本前，先在原设备、原浏览器、原地址下载 JSON 并验证能恢复。** 代码仓库、静态部署、PWA 离线缓存和个人题库分别保存。重新拉代码或重新部署都不会找回本地错题。

### 备份与恢复操作单

1. 停止新增作答，等后台诊断的当前请求结束。记录概览总量、练习历史和报告数量。重新进入「设置与备份」，选择「下载备份到本地（JSON）」。下载与分享时读取十三张业务表快照。图像较多时请优先选择下载，并预留文件空间。
2. 在下载目录确认文件存在，保留一份不编辑的原件。核对 `version`、`exportedAt`、九个数组和各自数量，必要时执行下面的只读检查。文件含完整导入的 PDF、试卷成绩、原图、待整理草稿、题干、个人答案、笔记和分析结果，勿直接提交到 Git 或贴进问题报告。
3. 先用独立浏览器配置的空库验证「增量导入合并（JSON）」。核对新增、更新、跳过数量，再确认。预览列出全部十三张业务表。导入后重新打开设置，导出第二份 JSON 比较十三张业务表，抽查一条笔记、诊断、历史回顾和模块报告。
4. 迁入已有数据的设备时，先给目标端单独备份，比较两份文件。遇到相同 ID 在两端都修改过时，先人工核对需要保留的字段。不要通过反复互导尝试拼接两端的更改。
5. 确认目标端数据无误后，再处理旧环境。Key、模型和风格需另行配置。若导入中途失败，保留导入前后两份文件，先在隔离环境复查差异。导入原备份不会删除新增记录或自动覆盖更新过的错误记录。

### 只读检查 JSON

需要 Node.js。将第一行中的路径换成本地文件，在终端执行。仅输出版本、数量和异常计数，不连接数据库、不打印题干。检查适用于本版全量备份。异常计数用于定位，不应据此直接删除历史。

```bash
node - "/path/to/backup.json" <<'NODE'
const fs = require('node:fs')
const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const tables = ['mistakes', 'reviewPlans', 'analysisReports',
  'moduleAnalyses', 'practiceSessions', 'practiceRecords']
if (data.version >= 3) tables.push('originals', 'inbox')
if (data.version >= 4) tables.push('papers')
if (data.version >= 5) tables.push('bankQuestions','bankBooks','bankDrafts')
if (data.version >= 6) tables.push('bankAttempts')
console.log('备份格式', data.version, '导出时间', data.exportedAt)
for (const name of tables) {
  const rows = data[name]
  if (!Array.isArray(rows)) throw Error(name + ' 缺失或非数组')
  const ids = rows.map(r => r?.id).filter(id => typeof id === 'string' && id.length)
  console.log(name, rows.length, '无有效 ID', rows.length - ids.length,
    '重复 ID', ids.length - new Set(ids).size)
}
const known = new Set(data.mistakes.map(m => m?.id))
let mismatch = 0, missing = 0, malformed = 0
for (const r of data.practiceRecords) {
  if (!Array.isArray(r?.questionIds) || !Array.isArray(r?.results)) {
    malformed++
    continue
  }
  if (r.questionIds.length !== r.results.length) mismatch++
  missing += r.questionIds.filter(id => !known.has(id)).length
}
console.log('记录结构异常', malformed, '两数组不等长', mismatch, '找不到原题的引用', missing)
NODE
```

若记录格式正常但内容已错位，这个检查可能发现不了。对两道样题的 [示例备份](fixtures/two-questions.json)，预期 `mistakes` 为 2，其余表和异常计数均为 0。

## 存储边界和版本

| 位置 | 存放内容 | 生命周期 |
|---|---|---|
| IndexedDB · `ExamMistakeDB` | 十三张业务表和两张本机任务表 | 按浏览器配置与来源隔离，JSON 可迁移。来源由协议、主机和端口共同决定，URL 子路径不隔离同源数据 |
| localStorage | 服务 Key、偏好、迁移与下载标志 | 不包含在备份中。设置页清表后仍存在 |
| 内存 | 旧单题表单草稿、多轮诊断候选、手写、回顾缓存 | 刷新或关闭页面丢失 |
| Service Worker / Cache Storage | 应用页面、脚本、样式、图标等静态资源 | 支撑离线加载，不充当题库备份 |

[database.ts](../src/db/database.ts) 的 Dexie 模型版本为 **10**。[backupService.ts](../src/services/backupService.ts) 按内容导出 JSON 备份。分区、手写候选、补充答案和作答等新字段需要 **v6**，仅有旧文本题库为 v5，其余为 v4。应用版本和数据库版本各自演进。

| 表 | 首次声明 | 当前主键与二级索引声明 | 当前业务 |
|---|---|---|---|
| `mistakes` | v1 | `id`，module、errorType、knowledgePoint、createdAt、updatedAt、mastered、entryType、questionType、bankId | 题目主表。v2 增加录入方式与题目类型索引，v6 增加更新时间索引 |
| `reviewPlans` | v1 | `id`，date、completed | 保留计划数据。当前推荐直接按题目字段实时计算，不依赖此表 |
| `analysisReports` | v1 | `id`，createdAt | 保留旧综合报告。当前单科分析写入下方 `moduleAnalyses` |
| `moduleAnalyses` | v3 | `id`，module、createdAt | 单科分析归档，每次分析新增一条 |
| `practiceSessions` | v4 | `id`，module、createdAt | 保留按弱点生成的练习会话结构，当前专项练习不用此表 |
| `practiceRecords` | v5 | `id`，createdAt | 整轮练习历史，包括考试模式。按创建时间倒序，选择页只展示前 10 条 |
| `inbox` | v7 | `id`，createdAt、batch，v8 新增 pdf.id | 来源、缩略图、识别草稿、答案页内容、[扫描批次元数据](scanning.md) |
| `originals` | v7 | `id` | 原图或 PDF。1.4 新增记录存 ArrayBuffer 和 MIME 类型，兼容旧 Blob。备份时编码为 Data URL |
| `papers` | v8 | `id`，createdAt、updatedAt、*originalIds | [整卷归档](papers.md)，成绩、页序、原件引用和题号索引。导入时校验图片与 PDF 是否齐全 |
| `bankQuestions` | v9 | `id`，createdAt、module、*terms | 共享的文本题目，恢复时重建检索索引 |
| `bankBooks` | v9 | `id`，createdAt | 文本试卷和有序引用，含全卷号、原卷号、题型分区、补录答案和手写候选 |
| `bankDrafts` | v9 | `id`，createdAt | 文字校对草稿与待登记的题号，入库后删除 |
| `bankAttempts` | v10 | `id`，bookId、qid、createdAt | 单次作答快照与复盘文字，存疑独立于对错。删卷会移除本卷作答 |
| `jobs` | v7 | `id`，status、kind、createdAt、group、[status+createdAt] | 持久化进度，仅限本机 |
| `workSettings` | v7 | `id` | 本地调用计数、每日限额和暂停标志，不导出 |

`App.tsx` 的 `useMigrateUpdatedAt` 在启动时扫描缺少 `updatedAt` 的旧题，按 `reviewedAt` 再按 `createdAt` 回填，结束后写 `updatedAtMigrationDone`。这与 Dexie 版本声明分开执行。导入旧题时也会补全缺失的更新时间。查询待攻克题走 `filter(m => !m.mastered)`，不要把索引声明误读为所有查询都走索引。

### 关键字段

[题目定义](../src/models/mistake.ts) · [枚举和标签](../src/models/exam.ts) · [报告与练习定义](../src/models/analytics.ts) · [计划定义](../src/models/review.ts)

| 记录 | 重要字段与语义 |
|---|---|
| 题目标识 | `id` 默认由 `crypto.randomUUID()` 生成。`createdAt` 控制列表顺序和时间筛选。普通更新由 [mistakeRepository](../src/db/repositories/mistakeRepository.ts) 刷新 `updatedAt` |
| 分类 | `module` 为 verbal、quantitative、judgment、data_analysis、common_knowledge、political。`knowledgePoint`、`subCategory` 是自由文本。`judgmentSubType` 可选 |
| 错因与来源 | `errorType` 为 unclassified（待归因）、knowledge_gap、carelessness、time_pressure、misreading。`entryType` 为 manual 或 photo。`questionType` 为 mistake 或 doubtful。`source` 是可选来源 |
| 题面 | `questionStem` 可含选项和 Markdown 表格。`correctAnswer` 是标准答案，`myAnswer` 是收录时所选，练习作答另存。`difficulty` 为 1 至 5。定义了 `photoThumbnail`，新版收件箱用 `originalId` 引用原图，`extraOriginalIds` 关联本机拆题的续页或材料页，旧版录入方式不补图 |
| 学习状态 | `starred` 与 `mastered` 独立。`reviewCount`、`reviewedAt` 与 `practiceWrongCount` 是累计次数、最后一次时间与累计答错数。只有末次时间无法重建逐次作答日期 |
| 诊断和笔记 | `quickDiagnosis` 保存一份 AI 答案、是否匹配、解析、根因、建议、时间及部分首答字段。`notes` 存笔记。`improvementAttempts[]` 存方法、helped / not_sure / no_effect、时间与备注 |
| 模块报告 | `module`、`createdAt`、`summary`、`patterns[]`、`perQuestionAnalysis`。`relatedMistakeIds` 为 `#1` 等临时序号，新增 `range` 与有序 `questionIds` 用于还原题号 |
| 整轮记录 | `id`、`mode`、`createdAt`、`questionIds[]` 和 `results[]`。每个结果含 `userAnswer`、`correct`、`timeMs`，按同一索引与题目对应。新记录还保存 `plannedCount` 和逐题 `questionId`、`correctAnswer`、`answeredAt`，没有题干快照 |

**两个需要保持的关系。** 一轮 N 题应有 N 个题目 ID 和 N 个对应结果。即使删除其中一道题，后续结果也要保持原位置。报告中的第 K 题应对应发请求时的第 K 个 ID。旧数据保留原始内容，无法可靠配对时显示占位，见 [P1、P2 和 A1](verification.md)。

### localStorage 清单

| 键 | 写入者与用途 |
|---|---|
| `dashscope_key`、`deepseek_key` | 设置页保存的服务凭据，浏览器端可读，不写入业务备份 |
| `diag_model` | 单题及批量单题诊断，缺省 qwen，可选 deepseek |
| `ds_model` | DeepSeek 具体模型，单科分析也读取该值 |
| `diag_style` | compact、detailed、free。设置页保存，录入和详情切换风格时也直接写入 |
| `updatedAtMigrationDone` | 旧题时间戳补全标记 |
| `lastAutoBackup` | 首页最近触发下载的本地日期 |

## 导入合并的实际规则

实施位置为 [importService](../src/services/importService.ts) 和 [backupService](../src/services/backupService.ts)，预览及确认由 [SettingsPage](../src/pages/SettingsPage.tsx) 负责。

- `parseBackup` 支持格式 1 至 6 和未标版本的旧文件，至少要有一个已知表。逐表检查数组、ID 唯一性、日期及业务字段。仅转换已知时间键。笔记里的 ISO 文本和计划 `date` 保留字符串。
- `mergeBackup` 预览使用只读事务，确认时在一个读写事务内重新比对十三张业务表，任何一步失败会回滚。测试通过模拟后续表写入失败确认前面题目没有残留。预览后若其他标签页更改数据，最终数量以实际合并结果为准。
- `mistakes`、`papers`、`bankDrafts`、`bankAttempts` 与 `inbox` 按 ID 匹配。新 ID 插入，已有 ID 比较 `updatedAt`，旧版缺失时回退到记录时间。导入时间严格晚于本地时间才整条替换。保留旧合并语义，不按题干去重、不合并单独字段、不传播删除。
- 文本试卷仅补充缺失答案，题号、题目引用或答案冲突会中止合并。已有正式试卷时跳过同 ID 的草稿。备份中的作答必须关联对应卷号、题号和题目 ID。
- 其余表按 ID 只追加，唯一例外是可续写的未完成刷题。同一轮、同计划题量、历史前缀和答案一致时才接收更长的记录。
- 首页在至少三题且本地当天尚未触发时，延迟约一秒发起全量下载。`lastAutoBackup` 仅代表已触发。清空操作经两次确认，通过统一事务清空全部十五张表，保留 localStorage。删除单题不级联删历史。删除一轮历史不扣减题目累计次数。

**冲突示例。** 设备甲在 09:00 改了笔记，设备乙在未同步的旧题上于 10:00 点了收藏。将乙的备份导入甲会整条覆盖，甲的笔记可能消失。删除过的题若仍在另一设备的备份内，再导入时也可能作为新 ID 恢复。整轮历史可能已合并，两端的累计次数仍然不相加。

## 指标究竟在数什么

来源为 [analyticsService](../src/services/analyticsService.ts)、[statsCalculator](../src/services/statsCalculator.ts)、[日期函数](../src/lib/dateUtils.ts)、[首页](../src/pages/DashboardPage.tsx) 和 [练习页](../src/pages/PracticePage.tsx)。

| 页面指标 | 样本与算法 | 解读限制 |
|---|---|---|
| 整卷正确率 | 仅对总题数、答错数、未答数齐全的卷累计答对题数，再除以这些卷的总题数 | 未答计入分母，成绩由用户确认，未录入的题不会进入错题统计 |
| 总收录、掌握率 | 全部收录，已掌握数 ÷ 全部收录数，百分比四舍五入 | 含存疑，掌握靠手动标记 |
| 待攻克、各科柱状图 | 按科目的总收录减去已掌握数 | 含未掌握的存疑题 |
| 错因构成 | 非存疑题按 `errorType` 计数 | 含已掌握，批量录入使用表单选择的错因 |
| 八周新增、已复习 | 本地周一开始。新增按 `createdAt`。复习以有效作答 `answeredAt` 为准，旧历史回退至整轮时间并用 `reviewedAt` 补计，每周同题去重 | 没有历史明细时只能知道末次复习。考试空答不计 |
| 重练正确率、错题本、详情 | `practiceStatsById` 汇总能配对的非空作答。重练正确率按现存题目的答对次数除以实际作答次数 | 包含存疑题，无样本不显示。不代表整场考试表现 |
| 本轮正确率 | 本轮答对数除以结果数 | 交卷时考试空答算错。看历史不新增记录 |
| 练习中历史做错 | 单题 `practiceWrongCount / reviewCount` | 包含旧累计字段。删历史或跨设备合并后可能与明细有差异 |
| 首页薄弱处数 | `groupWeakPoints` 的所有有效组数量 | 分析页仅展示分数最高的 10 组，额外列出未标注的待攻克错题数量 |

### 薄弱排行的精确计算

筛出未掌握且非存疑的错题，按科目和规范化知识点分组。规范化包括 NFKC、首尾空白、连续空白和字母大小写。没有标签时单列，未做语义同义词合并。

```text
N = 组内错题数
R = 累计 reviewCount 之和
W = 累计 practiceWrongCount 之和
B = 2 × N + 近 7 天有新收录时加 3 + N 至少为 3 时加 5
S = B × (1 + W) / (1 + R) + 2 × log₂(1 + W)
```

最终四舍五入到一位小数。此分数是复习优先级启发式规则。今天收录一题，未练为 5，连续 3 次答错为 9，连续 10 次答错为 11.9，连续 10 次答对且未手动掌握为 0.5。历史累计次数不可靠时，排名也会受影响。

趋势比较近 0–13 个完整日与此前 14–27 个完整日的有效复错率。每段至少三次作答才比较，下降超过 10 个百分点为改善，上升超过 10 个百分点为恶化，其余稳定。样本量不足显示「样本少」。

### 今日复习

[dailyReview](../src/services/practice.ts) 在练习选择页按本地自然日计算。题目必须有原文和答案。未掌握、非存疑题按末次作答日或创建日排期。答对后 `correctStreak` 加一，答错归零，空答不变。

| 连续答对 | 0 或旧记录未知 | 1 | 2 | 3 | 4 次及以上 |
|---|---:|---:|---:|---:|---:|
| 间隔天数 | 1 | 3 | 7 | 14 | 30 |

到期后优先累计复错次数更多的题，再按逾期天数和题目 ID 排序。每日推荐 20 题，单科上限 12 题。当天已经练过的不同非存疑题占用额度，包括自主练习。自主练习和考试仍然可以自由抽题，不会额外调用 AI，也不会发送系统通知。

### 改动数据结构时

用 [v2 样本](fixtures/two-questions.json) 测试新版本导入，验证升级前后的数量、ID、日期和关联，再从新版本导出做第二次恢复。添加表时同步更新全量导出、合并、预览、清空和本页。保留原始备份直至验证完成。
