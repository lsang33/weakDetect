# 业务与源码地图

[交接首页](../HANDOVER.md) · [数据与指标](data-and-metrics.md) · [复现与验收](verification.md)

`c138da6` 后本地修复版。函数名和相对路径用于在后续版本里定位实现。

## 一道题从哪里来，到哪里去

```text
手动输入 ────────────┐
单图识别 → 填表 ──────┼→ mistakeRepository.create → mistakes
多图或一图多题 → 勾选 ┘                              │
               ┌───────────────────────────────────┤
               │                                   │
         单题诊断或队列 → quickDiagnosis        useLiveQuery
                                              ├─ 本地汇总 → 首页、分析页
                                              ├─ 按模块 AI 归因 → moduleAnalyses
                                              └─ 筛选重练 → 逐题累计写回 mistakes
                                                           └─ 同轮记录 → practiceRecords
```

**排查时先确认页面读的是哪份数据。** 错题本和详情页的练习统计来自整轮记录，练习中的「历史做错」来自题目累计字段。后台诊断更新题目，综合分析另存报告。两组操作的显示结果和更新时间各不相同。

### 程序入口与边界

- [main.tsx](../src/main.tsx) 挂载 React StrictMode。[App.tsx](../src/App.tsx) 配置 BrowserRouter、初始时间戳补全和渲染错误边界。出现 `App Crashed` 时保留触发步骤和脱敏后的首个报错，刷新后仍可能读到同一条异常记录。
- [MobileShell](../src/components/layout/MobileShell.tsx) 决定标题、宽度、返回键、设置和录入悬浮按钮。[BottomNav](../src/components/layout/BottomNav.tsx) 有概览、错题本、收录、分析、练习五个入口。新增页面要同时检查路由、标题和导航选中逻辑。
- 页面通过 [useMistakes](../src/hooks/useMistakes.ts) 和 [useAnalytics](../src/hooks/useAnalytics.ts) 响应 IndexedDB 更新。列表、练习和综合分析还直接订阅各自的 Repository。设置页的导入操作由 [importService](../src/services/importService.ts) 校验和合并。
- [exam.ts](../src/models/exam.ts) 定义模块、错因、枚举和展示标签。[constants.ts](../src/lib/constants.ts) 生成选项列表。[index.css](../src/index.css) 与 [Tailwind 配置](../tailwind.config.js) 管理纸色、朱砂、字体和安全区。
- [services](../src/services) 中的统计函数可离线单测。OCR 使用 FileReader 和 Canvas，AI 服务使用 fetch，队列依赖 localStorage 和 Repository。替换接口时要按这些边界准备模拟输入。

### 路由速查

URL 前缀为 `/weakDetect`。定位某张页面时从路由表直接跟踪导入，`pages/index.ts` 未列全路由。

| 路由与源码 | 主要职责 | 首先查什么 |
|---|---|---|
| [`/` 概览](../src/pages/DashboardPage.tsx) | 总览、掌握比例、待攻克分布、最近 10 题、自动备份 | `useMistakes`、`groupWeakPoints`、`dailyReview`、`lastAutoBackup` |
| [`/bank` 文本题库](../src/pages/BankPage.tsx) | 底栏「收录」、整卷及局部选题、语音和点选、补答案与作答复盘 | [文字转换](../src/services/bankImport.ts)、[校对](../src/components/BankReview.tsx)、[作答入库](../src/services/bookAttempts.ts)、[使用指南](text-bank.md) |
| [`/inbox` 旧收件箱](../src/pages/InboxPage.tsx) | [扫描整卷](scanning.md)、先存图片、选 PDF 页、核对答案、管理任务 | `captureImage`、`applyNumbers`、`acceptCaptures`、[TaskPanel](../src/components/TaskPanel.tsx) |
| [`/log` 录入](../src/pages/MistakeLogPage.tsx) | 手录、粘贴图片、相机、OCR、保留资料、诊断后保存 | `handleOcrResult`、`handleSubmit`、`extractMaterialPrefix` |
| [`/mistakes` 错题本](../src/pages/MistakeListPage.tsx) | 多条件筛选、收藏、导出、诊断队列 | `filtered`、`pendingDiagnosis`、`practiceStats` |
| [`/mistakes/:id` 详情](../src/pages/MistakeDetailPage.tsx) | 补原文、改答案与分类、写笔记、重推、改进记录、删除 | `handleSave`、`saveNotes`、`handleDiagnose`、`handleStep1b` |
| [`/analytics` 统计](../src/pages/AnalyticsPage.tsx) | 三项数量、科目柱状图、八周走势、错因环图、薄弱排行 | `computeSummary` 与 [图表](../src/components/charts) |
| [`/batch` 综合分析](../src/pages/BatchAnalysisPage.tsx) | 按单科聚类、逐题归因、历史报告 | `perModule`、`ModuleCard`、`getMistake` |
| [`/review` 专项练习](../src/pages/PracticePage.tsx) | 抽题、作答、计时、手写、整轮评分与回顾 | `phase`、`mode`、`questions`、`results`、`answers` |
| [`/settings` 设置](../src/pages/SettingsPage.tsx) | Key、偏好、导入预览与合并、导出、更新与清空 | `saveKeys`、`parseBackup`、`mergeBackup`、`handleCheckUpdate` |

## 录入和编辑

### 可收录、可分析、可练习是三种条件

| 场景 | 当前条件 | 容易遗漏的细节 |
|---|---|---|
| 手动收录 | 选定模块，错因有默认值 | 题干、答案、知识点可以为空。默认「错题」「知识点盲区」、难度 3 |
| AI 单题诊断 | 题干、标准答案、对应服务 Key | 详情页有题干就会显示按钮，缺答案时处理函数直接返回。应先保存草稿 |
| 错题本一键诊断 | 还需没有有效解析 | 按当前筛选计算，旧的「解析异常」可以重试 |
| 综合分析 | 同科同一时间范围至少 3 道非空原文 | 标准答案可缺失。排除已掌握和存疑题 |
| 专项练习 | 题干和答案去空白后非空，并符合练习筛选 | 提供 A 至 E、对错按钮或自由输入。比较经全半角、大小写和选项说明规范化的文本 |
| 薄弱排行 | 未掌握且非存疑 | 不要求有题干或答案，空知识点单列待标注 |

### 试卷库和按需识别

[PaperShelf](../src/components/PaperShelf.tsx) 使用 `/inbox?tab=papers`，按批次新建或追加原件。[paperCore](../src/services/paperCore.ts) 负责数量校验、整卷统计和页码匹配。[papers](../src/services/papers.ts) 在事务中把原件引用写入试卷库，移走尚无草稿、答案和任务的收件页。仅在用户请求时将所选页恢复到收件箱，保留已有任务和草稿。指定题号只影响草稿勾选，识别服务收到的是用户确认的整页图。[删除引用检查](../src/db/originals.ts) 同时检查试卷、收件箱和错题。

### 本机提取

[本机提取](local-extraction.md) 由 [LocalExtract](../src/components/LocalExtract.tsx) 发起，与模型队列分开。[localText](../src/services/localText.ts) 对文字型 PDF 依据页面坐标恢复阅读顺序。图片在 [deviceOcr](../src/services/deviceOcr.ts) 中串行识别。[localIntake](../src/services/localIntake.ts) 按页写入草稿，已有任务或草稿的页不覆盖。

### 收件箱与原图

[intake.ts](../src/services/intake.ts) 对本机位图按文件内容去重。缩略图放 `inbox`，原件字节及类型或历史 Blob 单独放 `originals`。同图多题通过 `originalId` 共享。收录时先按规范化题干去重，重复或未勾选的题保留草稿。确认属于不同题时可在本页允许重复。删除最后一个引用时才清除原图。

[pdfIntake.ts](../src/services/pdfIntake.ts) 按需加载 PDF.js，按本地页码依次渲染到最长边 2560 像素。选页转图期间不要刷新。页码留空时按原 PDF 的内容摘要与页号区分页面，同一文件保存一份原件。显式选择页码时只存已选页面图片。利用 PDF 文本层行首编号建议题号，手动核对后再选页。缺字、跨页题、复杂表格仍需对照原图检查。导入页可单独识别答案页，只会提取匹配当前范围题号的答案，确认后再应用。

[分享接收脚本](../public/share-inbox.js) 通过 PWA 的 `share_target` 接收图片，Service Worker 暂存本机 Cache Storage 并跳转收件箱，处理后删掉临时交接数据。除页面级模拟外，还需真机检验系统分享菜单。

### 单题录入页的三条图片路径

[CameraCapture](../src/components/CameraCapture.tsx) 管理选图、裁剪、进度与取消。[ocrService](../src/services/ocrService.ts) 先将图像最长边限制为 单题 1440 像素、多题 2560 像素，转 JPEG，质量参数为 0.88，再传给视觉模型。

1. **单图单题。** 相机、相册或粘贴图片可裁剪或直接识别。`analyzeExamImage` 返回一个对象，录入页回填表单。详情页补图直接更新原文、标准答案、知识点、细分考点和录入方式。
2. **一图多题。** 录入页选择多题模式，单张图调用 `analyzeExamImageBatch`，解析数组后进入 [BatchConfirm](../src/components/BatchConfirm.tsx)。
3. **多图连选。** 逐张调用单题接口，默认跳过裁剪。单张失败计数并继续，停止操作在图片之间生效。选多张图且每张有多题时，不会对每张都使用多题接口。

批量确认在一个事务内保存所选题，沿用表单中的错题或存疑类别与错因。`needDiag` 为本次批次的临时标记，仅在保存成功后将标记的题送入队列。单题和批量共用 [mapModule](../src/models/exam.ts) 精确匹配科目标签，识别不到的科目需要手动选择。

资料分析题可以保留材料继续录入。`extractMaterialPrefix` 按首个 A 选项行和前置行截取，保留内容短于 20 个字符时可能回退到整题。下一次单图识别用前 20 个字符判断是否重复。每道题独立保存完整文本，没有共享的材料实体。[QuestionStemView](../src/components/QuestionStemView.tsx) 识别带分隔行的 Markdown 表格，其他内容按纯文本换行展示。

### 编辑、检索与导出

- 详情页原文和答案需要显式保存。笔记在失焦时保存。科目、错因、收藏、掌握和改进记录独立更新。改变题干、答案或科目后清除旧诊断。考点可单独编辑。
- 搜索覆盖知识点、细分考点、来源、题干、笔记。筛选包括模块、错因、掌握、无诊断、收藏、有笔记及日期。默认按创建时间倒序，修改后不按 `updatedAt` 重排。
- [exportService](../src/services/exportService.ts) 处理当前筛选结果的 TXT、复制和打印。打印会打开浏览器窗口，能否存成 PDF 取决于打印界面。设置页另有全库纯题干 TXT。恢复数据库请用 JSON。

## AI 请求与结果

以下模型名来自本次源码。模拟测试没有验证服务商当前是否接受这些模型名、参数或 Key。

| 操作 | 适配层与模型 | 请求内容和结果 |
|---|---|---|
| 云端图片识别 | [ocrService](../src/services/ocrService.ts) · DashScope `qwen-vl-max` | JPEG 数据与提取指令，读取 `output.choices[0].message.content[0].text`，单图单题上限 4000 tokens，整页上限 8000 tokens |
| 通义单题 | [diagnoseService](../src/services/diagnoseService.ts) · `qwen-max` | `input.messages`，开启 `enable_thinking`，读取 `output.text` |
| DeepSeek 单题 | [deepseekService](../src/services/deepseekService.ts) · 默认 `deepseek-v4-pro`，可选 `deepseek-v4-flash` | `messages`，读取 `choices[0].message.content`。旧值 `reasoner`、`chat` 分别转成 Pro、Flash |
| 单科综合分析 | [moduleAnalysisService](../src/services/moduleAnalysisService.ts) · DeepSeek | 模型读 `ds_model`，每次上限 8000 tokens。由任务执行器写入 `moduleAnalyses` |

**外发边界。** 两个服务均由浏览器直接发起带 Bearer Key 的请求。DashScope 主机为 `dashscope.aliyuncs.com`，DeepSeek 主机为 `api.deepseek.com`。配置页用文本请求 `hi` 校验 Key，校验失败保留原设置。DeepSeek 校验使用当前所选模型，通义文本校验无法保证视觉模型权限。排查时记录状态码、请求类型、模型和脱敏后的结构，避免转发鉴权头、题目图片、完整备份或录入页的原始响应日志。

### 单题诊断

[diagnosisCore](../src/services/diagnosisCore.ts) 集中处理两种模型的业务逻辑。

1. 系统消息拼接 `BASE_SYSTEM` 和 [风格文件](../src/prompts)。用户消息按科目附加 `MODULE_METHODOLOGY`，包含原题和可选的用户答案。首轮不显式提供标准答案，最多输出 8000 tokens。
2. `parseJson` 尝试去掉代码围栏、修复字符串中的换行并解析。`parseStep` 会拒绝缺失有效答案或解析的结果。`cleanAnswer` 清理选项，`deriveAnswer` 可根据解析中的 A 至 E 或组合判断覆盖模型返回的选项。`aiCorrect` 表示模型与录入答案是否一致。
3. 首答错误时，详情页和批量队列可保存 `step1Solution` 等信息。详情页在存在首次解析且没有成功纠正结果等条件下显示「按正确答案重新推演」。第二轮显式给出答案，最多 6000 tokens，校验返回答案与给定答案一致，但这不能独立证明解析正确。
4. 录入页、详情和批量队列共用 `toQuickDiag`，保存选中摘要和首次答错时的 `step1*` 信息。多轮候选保存在当前会话中。修改原题后不接受已过期的诊断响应。
5. 风格文件通过 `?raw` 导入。浏览器回归核验两个服务的三种系统消息均含正文。各请求有 120 秒超时。

### 后台诊断和综合分析

[后台队列](../src/services/batchDiagnosisQueue.ts) 把任务写入 IndexedDB。应用启动加载 [worker.ts](../src/services/worker.ts)，串行运行。优先使用 Web Locks 跨页互斥，缺少该能力时以事务和 150 秒租约恢复。每步先计次数，再发请求，成功时用事务同时写入结果和进度。暂停不会取消已发出的请求。网络错误、429、5xx 最多自动重试两次，凭证错误或持续限流后暂停队列。每天按本地日期重置次数，手动单题和原录入页的直接识别不计入限额。

[insights.ts](../src/services/insights.ts) 按考点、复错和最近一次改进结果汇总，选取最多 10 道代表题，限制首尾题干总量。快速模式只调用一次。逐题模式先复用单题根因和签名有效的 `insight`，余下每批最多 8 题，单题最多保留约 2400 个字符，批次按约 9600 个字符预算动态缩小。每批核对序号、结果数量和源题变更。轻量归因属于模型推测，不覆盖深度诊断。最终报告只把代表题编号映射到 `questionIds`，`population` 为全量题数。没有重新计算所需变化时复用报告，修改题干或答案会让相关题目缓存失效。

任务类型 `ocr`、`deep`、`report`。原图识别和单题任务按目标 ID 去重，报告按科目和时间范围去重。跨设备导入不会恢复取用密钥的任务。修改题库或复习进度可使报告不再符合发起时的数据，需要从综合分析重新发起，已完成的有效归因保留。

## 专项练习

[PracticePage](../src/pages/PracticePage.tsx) 在一个页面内管理四个阶段。题池来自 `mistakes`，无需 AI。`generatePractice` 虽已定义，未接入当前流程。

| 阶段 | 主要行为 | 数据影响 |
|---|---|---|
| `select` | 单科或全部、题目类型、时间范围、上限 10/20/30。默认 30，排除已掌握，可只抽收藏或优先未练 | `startPractice` 用 Fisher–Yates 洗牌。优先未练时分两组分别洗牌再截取 |
| `practice` 刷题 | 确认后即时批改，回看锁定本轮答案 | 每次确认将当前已答前缀与新增计数在同一事务写入。中途退出保留未完成记录 |
| `practice` 考试 | `answers` 按下标保存，取消时写空值 | `submitExam` 一次提交。空答在本轮算错，不参与重练统计 |
| `result` | 展示成绩、用时和手动批量掌握 | 进入结果页不会再次写入历史 |
| `review` | 支持只看错题、收藏、掌握和详情 | 按 ID 与结果原始位置还原，缺题显示占位。回顾缓存放在 `window`，最多 30 分钟，刷新丢失 |

[practice.ts](../src/services/practice.ts) 管理判分、历史配对、计数与今日复习。[practiceRecordRepository.save](../src/db/repositories/practiceRecordRepository.ts) 管理提交事务。新一轮分配一个 ID，回看不再触发提交。每日推荐独立于用户设置的随机抽题条件。

手写草稿用归一化点记录在内存中，按题号区分笔画。Canvas 和 ResizeObserver 负责尺寸变化后重绘。草稿不会写入练习历史或备份。维护时要同时检查 `clearPractice`、`exitPractice` 和下一轮开始，确认草稿不会跨轮显示。

## 修改范围建议

| 计划改动 | 一起核对的实现 |
|---|---|
| 增加考试科目 | 枚举、颜色与标签、首页硬编码计数、共享 OCR 映射、OCR 和诊断提示词、模块方法、过滤与历史数据 |
| 支持判断题或多选题 | 录入、批量确认、详情、练习按钮和判分、诊断答案提取、导出及历史记录兼容性 |
| 拆分练习页 | 已隔离判分和记录事务，后续可分离持久化、手写板和视图。用 P1 至 P5 保护已有行为 |
| 引入外部题库 | 先区分原题、个人收录和作答事件，保证稳定题号及来源。直接批量写入 `mistakes` 会把未做题算进错题统计 |
| 提升大库性能 | 先量化首页多次全表读取、列表与详情全量扫描练习记录、设置页全量序列化。再决定是否分页、建立索引或延迟加载图表 |
