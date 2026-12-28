import{S as e}from"./exam-Bptzzef_.js";function t(e,t){let n=e.replace(/```json\s*/g,``).replace(/```\s*/g,``).trim();n=n.replace(/"([^"\\]|\\.)*"/g,e=>e.replace(/\n/g,`\\n`).replace(/\r/g,`\\r`).replace(/\t/g,`\\t`));try{return JSON.parse(n)}catch{let e=n.match(/\{[\s\S]*\}/);if(e)try{return JSON.parse(e[0])}catch{return t}return t}}var n=e;function r(e){return!e.quickDiagnosis?.solution?.trim()||e.quickDiagnosis.solution===`解析异常`}function i(e){let{aiAnswer:t,aiCorrect:n,difficulty:r,examPoint:i,keyDifferentiator:a,solution:o,traps:s,userErrorStep:c,rootCause:l,fix:u,step1Solution:d,step1RootCause:f,step1AiAnswer:p}=e;return{aiAnswer:t,aiCorrect:n,difficulty:r,examPoint:i,keyDifferentiator:a,solution:o,traps:s,userErrorStep:c,rootCause:l,fix:u,step1Solution:d,step1RootCause:f,step1AiAnswer:p,analyzedAt:new Date}}function a(e,t){let n=e.match(/答案[是为：:]\s*([A-E])/);if(n)return n[1];let r=e.match(/[选应]为\s*([A-E])/);if(r)return r[1];let i=e.match(/[故应]选\s*([A-E])/);if(i)return i[1];let a=[],o=/([①-⑧])\s*(对|错)/g,s;for(;(s=o.exec(e))!==null;)a.push({num:s[1],correct:s[2]===`对`});if(a.length>=2){let e=a.filter(e=>e.correct).map(e=>e.num).join(``),n=/([A-E])\s*[.、]\s*([①②③④⑤⑥⑦⑧]+)/g,r;for(;(r=n.exec(t))!==null;)if(r[2]===e)return r[1]}return null}var o=`你是公务员考试解题专家。
禁止使用任何数学逻辑符号（¬∧∨⊃→←），写中文"非""且""或""推出"。
逻辑判断推导必须每步写清原因，推导链不能断。
输出必须是严格的JSON格式，solution字段按下方风格要求书写。`,s={资料分析:`【资料分析花生十三方法论】
- ABRX四要素：A=现期量 B=基期量 R=增长率 X=增长量，知二求二
- 速算三法：①截位直除（选项差距大截2位/差距小截3位）②415份数法（A÷(100+R) 每份×R得X）③假设分配法
- 比重/平均数变化：分子R>分母R则上升，差值单位百分点；平均数增长率=(总量R-份数R)/(1+份数R)
- 易错：增长率vs增长量混淆、比重差值单位是百分点非%、"是几倍"vs"多几倍"差1、时间/单位陷阱`,数量关系:`【数量关系花生十三方法论】
- 核心技巧：赋值法、方程法、代入排除、十字交叉法
- 工程问题：赋总量为时间的最小公倍数；效率比型直接赋值效率
- 行程问题：相遇路程和=速度和×时间；追及路程差=速度差×时间；等距离平均速度=2v1v2/(v1+v2)
- 排列组合：相邻捆绑、不相邻插空、相同元素隔板法C(n-1,m-1)
- 牛吃草：草生长量=(牛1×天1-牛2×天2)/(天1-天2)；原有草/(牛数-生长量)=天数
- 易错：利润率分母是成本非售价、1m/s=3.6km/h、容斥"只A"不含重叠、至少用1-都不`,言语理解与表达:`【言语理解花生十三方法论】
- 逻辑填空核心：找上下文暗示——反义对应（但/却）、并列对应（和/与）、递进对应（甚至）、解释对应（即/冒号）
- 语素差异法：近义词辨析从不同字入手找语义差异（如"制止"=stop vs"遏制"=restrain）
- 片段阅读中心句法：转折/递进/因果/对策词后是中心，优先级：对策>结论>论点
- 细节判断：检查概念/时态/范围/语气/有无/正反六个维度偷换
- 语句排序：代词（这/其/该）和配对关联词后半不能做首句；代词回指+同词配对形成捆绑
- 易错：凭语感选不看对应、转折后是重点、成语望文生义、程度轻重不匹配`,判断推理:`【判断推理花生十三方法论】
- 图形推理规律优先级："组成相同看位置，相似看样式，不同看数量，不行看属性"
- 一笔画判定：奇点数=0或2可一笔画；常见一笔画：圆、三角形、五角星
- 逻辑判断翻译公式：如果/就→前推后；只有/才→后推前；除非否则→¬A→B。仅逆否等价，肯后/否前无效
- 真假推理：找矛盾对（一真一假），矛盾外全确定
- 加强削弱力度链：削弱-否定论点>断开联系≈因果倒置>他因>举例；加强-补充论据>搭桥>排除他因>举例
- 定义判断：拆8要素（主体/客体/目的/方式/条件/原因/结果/性质），排除不合格项
- 类比推理：先找一级关系（语义/逻辑/语法），再做二级辨析（词性/感情色彩/程度）
- 易错：图形跳过位置样式直接数数、包含vs组成混淆、翻译推理肯后推肯前`,常识判断:`【常识判断花生十三方法论】
- 排除法优先：找绝对化词（"一切/都/必然"）的选项大概率错
- 关键词法：从题干提取核心词，匹配选项中的对应概念
- 时政题：最近一次重大会议/讲话的选项优先`,政治理论:`【政治理论花生十三方法论】
- 排除法优先：找绝对化词（"一切/都/必然"）的选项大概率错
- 关键词法：从题干提取核心词，匹配选项中的对应概念
- 时政题：最近一次重大会议/讲话的选项优先`},c=(e,t,n)=>{let r=s[e]||``;return`独立完成这道${e}题。如果是逻辑判断题，用中文写推导，每步解释原因——不是"由(2)假得"，而是完整说明为什么假。
${r?`\n## 参考方法论\n${r}\n`:``}
## 题目\n${t}${n?`\n（用户选择了${n}，分析时请针对这个错误选项说明错因）`:``}
输出JSON：
{"aiAnswer":"单个选项字母、对、错或数值","questionType":"题型","difficulty":"难度+说明","examPoint":"考什么","keyDifferentiator":"关键分辨点","knowledgePoint":"具体知识点","subCategory":"细分考点","module":"言语理解与表达/数量关系/判断推理/资料分析/常识判断/政治理论","traps":"最有诱惑力的错误选项及其原因（题目设计的客观陷阱）","userErrorCause":"做错这道题最可能的思维原因（从做题者角度）","improvementMethod":"针对这个错因的改进方法（30字内）","solution":"解析内容"}
只返回JSON。`},l=(e,t,n,r)=>{let i=s[e]||``;return`正确答案是${n}。基于此推导解法。${r?`用户选择了${r}，分析时请针对这个错误选项说明错因。`:``}
${i?`\n## 参考方法论\n${i}\n`:``}
## 题目\n${t}\n输出JSON：{"aiAnswer":"${n}","difficulty":"...","examPoint":"...","keyDifferentiator":"...","knowledgePoint":"...","subCategory":"...","module":"...","traps":"...","userErrorCause":"做错这道题最可能的思维原因（从做题者角度）","improvementMethod":"针对这个错因的改进方法（30字内）","solution":"解析内容"}`};function u(e){let n=t(e,null);if(n&&typeof n.aiAnswer==`number`&&Number.isFinite(n.aiAnswer)&&(n.aiAnswer=String(n.aiAnswer)),!n||typeof n.solution!=`string`||!n.solution.trim()||n.solution.trim()===`解析异常`||typeof n.aiAnswer!=`string`||!n.aiAnswer.trim()||n.aiAnswer.trim()===`?`)throw Error(`AI 未返回有效答案和解析，请重试`);let r=e=>typeof e==`string`||typeof e==`number`?String(e).trim():``;return{aiAnswer:n.aiAnswer,solution:n.solution.trim(),difficulty:r(n.difficulty),examPoint:r(n.examPoint),keyDifferentiator:r(n.keyDifferentiator),knowledgePoint:r(n.knowledgePoint),subCategory:r(n.subCategory),module:r(n.module),traps:r(n.traps),userErrorCause:r(n.userErrorCause),improvementMethod:r(n.improvementMethod),questionType:r(n.questionType)}}async function d(e,t,r,i,o,s,l){let d=await s([{role:`system`,content:l},{role:`user`,content:c(i,e,r)}],8e3),f=u(d),{solution:p,traps:m,userErrorCause:h,improvementMethod:g}=f,_=n(f.aiAnswer),v=_,y=a(f.solution,e);y&&y!==_&&(_=y);let b=_===n(t);return{aiAnswer:_,aiCorrect:b,style:o,step1bCalled:!1,originalAiAnswer:v,difficulty:f.difficulty,examPoint:f.examPoint,keyDifferentiator:f.keyDifferentiator,knowledgePoint:f.knowledgePoint,subCategory:f.subCategory,module:f.module,solution:p,traps:m,rootCause:h||``,fix:g||``,userErrorStep:`未知`,step1Solution:b?void 0:f.solution,step1RootCause:b?void 0:f.userErrorCause,step1AiAnswer:b?void 0:_,rawStep1:d}}async function f(e,t,r,i,a,o,s){let c=await o([{role:`system`,content:s},{role:`user`,content:l(i,e,t,r)}],6e3),d=u(c);if(n(d.aiAnswer)!==n(t))throw Error(`重推结果与标准答案不符，请核对题目和答案`);return{aiAnswer:n(t),aiCorrect:!0,style:a,step1bCalled:!0,originalAiAnswer:t,difficulty:d.difficulty===`未知`?``:d.difficulty,examPoint:d.examPoint===`未知`?``:d.examPoint,keyDifferentiator:d.keyDifferentiator===`未知`?``:d.keyDifferentiator,knowledgePoint:d.knowledgePoint||``,subCategory:d.subCategory||``,module:d.module||``,solution:d.solution===`解析异常`?``:d.solution,traps:d.traps===`解析异常`?``:d.traps,rootCause:d.userErrorCause||``,fix:d.improvementMethod||``,userErrorStep:`未知`,rawStep1b:c}}var p=`做题思路要短而关键。不逐空逐项。

重点写这几件事：
- 第一感觉是什么，后来怎么推翻的
- 哪个题干线索帮你把干扰项排除的
- 最终为什么选这个而不是那个
- 跳过的选项说明不值得纠结

用自然语气，像跟人讲题一样，不用任何标记符号。
`,m=`逐空详析，用自然语言，不标✅❌。

结构：
第一空
题干线索：（引用关键词）
逐个揣摩：（按ABCD顺序，每个选项的词义和搭配都写）
被排除的原因是：
最终选这个因为：

第二空
（同上）

结论：两空搭配最合理的选项是X。

区分关键要具体——不说"侧重点不同"，说"胸怀偏抱负、胸襟偏容量，后文河纳百溪是容量意象所以选胸襟"。
`,h=`用最自然的方式写出完整做题过程。不要模板、不用"题感""结论"等套话。

每个判断都必须有依据——不写数学符号（¬∧∨⊃），用中文表达（"除非""并且""或者"）。
不是"B不对"，而是"题干哪个条件告诉你B不对"。

如果是逻辑判断题：把你的推理链完整写出来——先看哪个条件、为什么它和其他条件矛盾、矛盾怎么推出真假、每步排除的依据是什么。不能跳过任何一步，不能只说"由此可得"而不解释为什么可得。

如果是选词填空：像跟人讲题一样自然说，不强制逐项。

字数不限，想清楚就写清楚。
`,g=`https://api.deepseek.com/v1/chat/completions`;function _(){let e=localStorage.getItem(`ds_model`);return e===`reasoner`?`deepseek-v4-pro`:e===`chat`?`deepseek-v4-flash`:e||`deepseek-v4-pro`}var v={compact:o+`

`+p,detailed:o+`

`+m,free:o+`

`+h};async function y(e,t,n=3e3,r=`deepseek-v4-pro`){let i=await fetch(g,{method:`POST`,signal:AbortSignal.timeout(12e4),headers:{Authorization:`Bearer ${t}`,"Content-Type":`application/json`},body:JSON.stringify({model:r,messages:e,max_tokens:n,temperature:.3})});if(!i.ok)throw Error(`DeepSeek API失败(${i.status})`);return((await i.json())?.choices?.[0]?.message?.content||``).trim()}async function b(e,t=_()){try{return await y([{role:`user`,content:`hi`}],e,1,t),!0}catch{return!1}}async function x(e,t,n,r,i,a=`compact`,o=`deepseek-v4-pro`){return d(e,t,n,r,a,(e,t)=>y(e,i,t,o),v[a]||v.compact)}async function S(e,t,n,r,i,a=`compact`,o=`deepseek-v4-pro`){return f(e,t,n,r,a,(e,t)=>y(e,i,t,o),v[a]||v.compact)}export{h as a,o as c,r as d,t as f,b as i,d as l,S as n,m as o,i as p,_ as r,p as s,x as t,f as u};