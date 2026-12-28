var e=`https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation`;function t(e,t){return new Promise((n,r)=>{let i=new FileReader;i.onload=()=>{let e=new Image;e.onload=()=>{let{width:i,height:a}=e;if(i>t||a>t){let e=Math.min(t/i,t/a);i=Math.round(i*e),a=Math.round(a*e)}let o=document.createElement(`canvas`);o.width=i,o.height=a;try{let t=o.getContext(`2d`);t.fillStyle=`#fff`,t.fillRect(0,0,i,a),t.drawImage(e,0,0,i,a),n(o.toDataURL(`image/jpeg`,.88))}catch{r(Error(`图片处理失败`))}},e.onerror=()=>r(Error(`图片无法解码，请重新选择`)),e.src=i.result},i.onerror=r,i.readAsDataURL(e)})}async function n(n,r,i,a=!1){let o=(await t(n,a?2560:1440)).split(`,`)[1],s=await fetch(e,{method:`POST`,signal:AbortSignal.timeout(12e4),headers:{Authorization:`Bearer ${r}`,"Content-Type":`application/json`},body:JSON.stringify({model:`qwen-vl-max`,input:{messages:[{role:`user`,content:[{image:`data:image/jpeg;base64,${o}`},{text:i}]}]},parameters:{max_tokens:a?8e3:4e3}})});if(!s.ok)throw Error(`图片识别失败 (${s.status})`);let c=(await s.json())?.output?.choices?.[0]?.message?.content?.[0]?.text;if(!c)throw Error(`识别结果为空`);return c}function r(e){let t=e.replace(/```json\s*/g,``).replace(/```\s*/g,``).trim();t=t.replace(/"([^"\\]|\\.)*"/g,e=>e.replace(/\n/g,`\\n`).replace(/\r/g,`\\r`).replace(/\t/g,`\\t`));try{let e=JSON.parse(t);return Array.isArray(e)?e:[e]}catch{let e=t.match(/\[[\s\S]*\]/);if(e)try{return JSON.parse(e[0])}catch{}let n=t.match(/\{[\s\S]*\}/);if(n)try{return[JSON.parse(n[0])]}catch{}throw Error(`识别结果格式异常，请重试或手动整理`)}}async function i(e,t){return a(r(await n(e,t,`你是一位公务员考试辅导专家。请分析这道题目的图片，返回 JSON 格式（只返回 JSON，不要其他任何文字）：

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
- 如果图片中有打钩、标绿、或"答案：C"等正确答案标识，填入 correctAnswer（单个字母或数值）
- knowledgePoint 要具体到题型特征，不要笼统
- 保持题目原文完整，包括选项内容`))[0])}function a(e){if(typeof e?.questionStem!=`string`||!e.questionStem.trim())throw Error(`未识别到有效题干，请重新选择图片`);let t=e=>typeof e==`string`||typeof e==`number`?String(e).trim():``;return{...e,number:t(e.number),questionStem:s(e.questionStem),difficulty:[1,2,3,4,5].includes(e.difficulty)?e.difficulty:3,module:t(e.module),correctAnswer:t(e.correctAnswer),knowledgePoint:t(e.knowledgePoint),subCategory:t(e.subCategory),myAnswer:t(e.myAnswer)}}async function o(e,t){let i=r(await n(e,t,`你是一位公务员考试辅导专家。这张图片可能包含多道考试题目。请逐道提取每道题的完整信息，返回 JSON 数组（只返回 JSON，不要其他任何文字）：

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
- 如果图片有多个位置标注了答案，一一对应`,!0));if(!i.length)throw Error(`未识别到题目，请重新选择图片`);return i.map(a)}function s(e){return e.split(`
`).map(e=>{if(e.trim().startsWith(`|`))return e;let t=e.replace(/([^、\n])([A-E]、)/g,`$1
$2`);return t=t.replace(/([^.\n])([A-E]\.)\s*/g,`$1
$2`),t=t.replace(/([^)\n])(\([A-E]\))/g,`$1
$2`),t}).join(`
`)}async function c(e,t,i=!1){let a=r(await n(e,t,(i?`请只读取我在答题卡上明确填涂或标明的个人作答。忽略参考答案、未填和有涂改歧义的格子。`:`这是试卷答案页。请逐条抄录明确可见的题号和客观题标准答案。忽略个人作答。`)+`不要解题、猜测或补号。不清楚就略过。只返回 JSON 数组，例如 [{"number":1,"answer":"B"},{"number":2,"answer":"对"}]。`,!0)),o=new Map;for(let e of a){let t=Number(e?.number),n=String(e?.answer??``).trim().toUpperCase();if(!Number.isSafeInteger(t)||t<1||o.has(t)||!/^([A-E]+|对|错)$/.test(n))throw Error(`答案页含重复或无效题号，请拆页或手工匹配`);o.set(t,n)}if(!o.size)throw Error(`未识别到题号和答案`);return Array.from(o,([e,t])=>e+t).join(` `)}async function l(e,t){let[i]=r(await n(e,t,`只抄录这张成绩单上明确标注的总题数 total、答错数 wrong（不含未答）、未答数 blank、答错题号 wrongNumbers、未答题号 blankNumbers。不要抄分数或正确率，不根据相邻题号或未标明含义的颜色推测，不解题。题号用正整数数组，未知字段填 null。只返回一个 JSON 对象，例如 {"total":100,"wrong":2,"blank":0,"wrongNumbers":[8,26],"blankNumbers":[]}。`,!0));function a(e){let t=String(e??``).trim();return/^\d{1,4}$/.test(t)?t:``}function o(e){return Array.isArray(e)?e.map(a).filter(e=>Number(e)>0).join(`,`):``}let s={total:a(i?.total),wrong:a(i?.wrong),blank:a(i?.blank),wrongNumbers:o(i?.wrongNumbers),blankNumbers:o(i?.blankNumbers)};if(!Object.values(s).some(Boolean))throw Error(`没有读到明确的成绩，请手动填写`);return s}export{l as i,o as n,c as r,i as t};