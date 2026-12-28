import{a as e,c as t,l as n,o as r,s as i,u as a}from"./deepseekService-BLqNhgxo.js";var o={compact:t+`

`+i,detailed:t+`

`+r,free:t+`

`+e},s=`https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation`;async function c(e,t,n=3e3){let r=await fetch(s,{method:`POST`,signal:AbortSignal.timeout(12e4),headers:{Authorization:`Bearer ${t}`,"Content-Type":`application/json`},body:JSON.stringify({model:`qwen-max`,input:{messages:e},parameters:{max_tokens:n,temperature:.3,enable_thinking:!0}})});if(!r.ok)throw Error(`Qwen API失败(${r.status})`);return(await r.json())?.output?.text||``}async function l(e){try{return await c([{role:`user`,content:`hi`}],e,1),!0}catch{return!1}}async function u(e,t,r,i,a,s=`compact`){return n(e,t,r,i,s,(e,t)=>c(e,a,t),o[s]||o.compact)}async function d(e,t,n,r,i,s=`compact`){return a(e,t,n,r,s,(e,t)=>c(e,i,t),o[s]||o.compact)}export{d as n,l as r,u as t};