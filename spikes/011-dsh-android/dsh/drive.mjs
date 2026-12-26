import http from 'node:http'; import {spawn} from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'
const base=process.argv[2]; const home=process.argv[3]; const extra=process.argv.slice(4)
const log=(...a)=>console.log(...a); const T0=performance.now(); const t=()=>((performance.now()-T0)/1000).toFixed(2)
let calls=0
const srv=http.createServer((q,r)=>{let b='';q.on('data',d=>b+=d);q.on('end',()=>{ if(q.method!=='POST'){r.writeHead(404);return r.end()}
 const j=JSON.parse(b); calls++; log(t(),'LLM',q.url,'tools=',(j.tools||[]).map(x=>x.name).join(','),'reqBytes',b.length)
 if(calls===1)fs.writeFileSync(home+'/req1.json',b)
 r.writeHead(200,{'content-type':'text/event-stream'}); const s=e=>r.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
 s({type:'message_start',message:{id:'m'+calls,model:j.model,usage:{input_tokens:3,output_tokens:0}}})
 const last=JSON.stringify(j.messages.at(-1)); const tool=!last.includes('tool_result')
 if(tool){s({type:'content_block_start',index:0,content_block:{type:'tool_use',id:'c'+calls,name:'propose_draft',input:{}}}); s({type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:JSON.stringify({todos:[{title:'改完开题报告',planned_day:'2026-12-27'}]})}}); s({type:'content_block_stop',index:0})}
 else{s({type:'content_block_start',index:0,content_block:{type:'text',text:''}}); for(const x of ['帮你梳理好了，','看看对不对。'])s({type:'content_block_delta',index:0,delta:{type:'text_delta',text:x}}); s({type:'content_block_stop',index:0})}
 s({type:'message_delta',delta:{stop_reason:tool?'tool_use':'end_turn'},usage:{output_tokens:5}}); s({type:'message_stop'}); r.end()})})
await new Promise(r=>srv.listen(0,'127.0.0.1',r))
fs.mkdirSync(home+'/ws',{recursive:true})
const env={...process.env,DSH_HOME:home+'/dsh',HOME:home,TMPDIR:home,DEEPSEEK_API_KEY:'spike-not-a-real-key',DEEPSEEK_BASE_URL:`http://127.0.0.1:${srv.address().port}`}
const c=spawn(process.execPath,[...extra,base+'/node_modules/@deepseek-ai/dsh/lib/bin.js','--profile','sdk-minimal','--patch',base+'/drv/patch.yml'],{env,cwd:home+'/ws'})
c.on('error',e=>log('SPAWN',e.message)); c.stderr.on('data',d=>log('ERR',String(d).slice(0,3000))); c.on('exit',(k,s)=>{log(t(),'exit',k,s);process.exit()})
let id=0;const pend=new Map();const call=(m,p)=>new Promise((ok,no)=>{const i=++id;pend.set(i,[ok,no]);c.stdin.write(JSON.stringify({jsonrpc:'2.0',id:i,method:m,params:p})+'\n')})
let buf='';const kinds={};c.stdout.on('data',d=>{buf+=d;let n;while((n=buf.indexOf('\n'))>=0){const l=buf.slice(0,n);buf=buf.slice(n+1);let m;try{m=JSON.parse(l)}catch{log('RAW',l);continue}
 if(m.method){const k=m.method+(m.params?.event?':'+m.params.event.type:'');kinds[k]=(kinds[k]||0)+1; if(/aio\/stream|tool\/call|turn\/end|error/.test(k))log(t(),k,JSON.stringify(m.params).slice(0,420))}
 else{const p=pend.get(m.id);pend.delete(m.id);m.error?p[1](new Error(JSON.stringify(m.error))):p[0](m.result)}}})
const mem=()=>{try{const s=fs.readFileSync(`/proc/${c.pid}/smaps_rollup`,'utf8');return s.match(/^(Rss|Pss|Private_Dirty):.*$/gm).join(' ')}catch(e){try{return fs.readFileSync(`/proc/${c.pid}/status`,'utf8').match(/VmRSS.*/)[0]}catch{return ''}}}
try{
 const ir=await call('initialize',{cwd:home+'/ws',provider:'deepseek-official',model:'deepseek-flash',approvalRequests:true}); log(t(),"initialize",JSON.stringify(ir),mem())
 for(const text of ['明天下午三点前把开题报告改完','体检改到周六上午']){const a=performance.now(); await call('session/prompt',{sessionId:'spike-'+process.pid,contentBlocks:[{type:'text',text}],timeZone:'Asia/Shanghai'}); await call('session/wait',{sessionId:'spike-'+process.pid}); log(t(),'turn ms',(performance.now()-a).toFixed(0),mem())}
}catch(e){log('FAIL',e.message)}
if(+process.env.HOLD){let last=Date.now();for(let i=0;i<+process.env.HOLD;i++){await new Promise(r=>setTimeout(r,1000));const g=Date.now()-last;last=Date.now();if(g>2500)log('GAP',g)}; const a=performance.now(); try{await call('session/prompt',{sessionId:'spike-'+process.pid,contentBlocks:[{type:'text',text:'after hold'}]});await call('session/wait',{sessionId:'spike-'+process.pid});log('after-hold turn ms',(performance.now()-a).toFixed(0),mem())}catch(e){log('HOLD FAIL',e.message)}}
 log(JSON.stringify(kinds)); await Promise.race([call('shutdown').catch(()=>{}),new Promise(r=>setTimeout(r,4000))]); setTimeout(()=>c.kill('SIGKILL'),1500)
