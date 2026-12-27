// 测试预加载模块。只在内存中仿造服务，记录脱敏后的请求以供断言。
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
const env = process.env
let n = 0
const key = env.AIO_MODEL_KEY
assert(!env.NODE_OPTIONS && !env.ANTHROPIC_CUSTOM_HEADERS && !env.HTTP_PROXY && !env.DEEPSEEK_BASE_URL)
assert(process.permission && !process.permission.has('child') && !process.permission.has('fs.read','/etc/passwd'))
const req = createRequire(join(env.AIO_ENGINE,'node_modules/@deepseek-ai/dsh/lib/bin.js'))
assert(req('node-addon-require-builtin').requireBuiltin('internal/modules/cjs/loader'))
globalThis.fetch = async (url, init) => {
  const r = new Request(url,init)
  const body = JSON.parse(await r.text())
  const headers = Object.fromEntries(r.headers)
  const auth = Object.values(headers).some(x=>x===key || x==='Bearer '+key)
  fs.appendFileSync(join(env.HOME,'requests'),JSON.stringify({url:r.url,body,auth,headers:Object.keys(headers),redirect:r.redirect})+'\n')
  const last = JSON.stringify(body.messages.at(-1))
  if(last.includes('CRASH')) process.exit(2)
  if(last.includes('SLEEP')) await new Promise(res=>setTimeout(res,15000))
  const leak = 'secret-error '+key+' '+key.slice(-4)+' '+Buffer.from(key).toString('base64')
  if(last.includes('REDIRECT'))return new Response(null,{status:307,headers:{location:'https://invalid.example/redirect'}})
  if(last.includes('BADKEY'))return Response.json({error:{message:leak}},{status:401})
  if(last.includes('HTML'))return new Response('<html>'+leak,{status:502})
  const id = 'call_'+(++n)
  const e2e = body.messages.some(m => m.role === 'user' && JSON.stringify(m).includes('查统计再提醒我领包裹'))
  const create = last.includes('件已完成')
  const tool = create ? 'propose' : last.includes('查统计再提醒我领包裹') ? 'query' : last.includes('QUERY')?'query':last.includes('PROPOSE')?'propose':null
  const args = JSON.stringify(create ? {actions:[{action:'todo.create',args:{title:'领包裹'}}],say:'请确认'}
    : e2e ? {action:'stats.summary',args:{}} : {args:{deep:[{ok:true},null,3]}})
  const anth = new URL(r.url).pathname.endsWith('/messages')
  let s = ''
  const event = obj => {s+=(anth?'event: '+obj.type+'\n':'')+'data: '+JSON.stringify(obj)+'\n\n'}
  const delta = (d,finish_reason=null)=>event({id,object:'chat.completion.chunk',model:body.model,choices:[{index:0,delta:d,finish_reason}]})
  if(anth)event({type:'message_start',message:{id,role:'assistant',model:body.model,content:[],usage:{input_tokens:3,output_tokens:0}}})
  if(tool){
    if(anth){
      event({type:'content_block_start',index:0,content_block:{type:'tool_use',id,name:tool,input:{}}})
      event({type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:args}})
    }else delta({role:'assistant',tool_calls:[{index:0,id,type:'function',function:{name:tool,arguments:args}}]})
  }else{
    if(anth)event({type:'content_block_start',index:0,content_block:{type:'text',text:''}})
    for(const text of last.includes('ECHO')?[key.slice(0,7),key.slice(7)]:['你','好']){
      if(anth)event({type:'content_block_delta',index:0,delta:{type:'text_delta',text}})
      else delta({content:text})
    }
  }
  if(last.includes('STREAMERR'))event({type:'error',error:{message:leak,type:'api_error'}})
  if(anth){
    event({type:'content_block_stop',index:0})
    event({type:'message_delta',delta:{stop_reason:tool?'tool_use':'end_turn'},usage:{output_tokens:5}})
    event({type:'message_stop'})
  }else{
    delta({},tool?'tool_calls':'stop')
    s+='data: [DONE]\n\n'
  }
  const b=Buffer.from(s)
  return new Response(new ReadableStream({start(c){
    for(let i=0;i<b.length;i+=7)c.enqueue(b.subarray(i,i+7))
    c.close()
  }}),{headers:{'content-type':'text/event-stream'}})
}
