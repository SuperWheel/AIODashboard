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
  if(last.includes('模拟断网')) throw new TypeError('offline')
  const denied = 'This model DOES NOT SUPPORT IMAGE input'
  const status = Number(last.match(/模拟响应(\d{3})/)?.[1])
  if(status) return Response.json({error:{message:last.includes('格式错误')?'Invalid image format':denied}},{status})
  if(last.includes('CRASH')) process.exit(2)
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
  if(last.includes('SLEEP') || (last.includes('每项至少三句话') && !last.includes('用一句话说就行'))) await delay(15000)
  if(body.messages.some(m => m.role === 'user' && JSON.stringify(m).includes('慢查询QUERY'))) await delay(3000)
  const leak = 'secret-error '+key+' '+key.slice(-4)+' '+Buffer.from(key).toString('base64')
  if(last.includes('REDIRECT'))return new Response(null,{status:307,headers:{location:'https://invalid.example/redirect'}})
  if(last.includes('BADKEY'))return Response.json({error:{message:leak}},{status:401})
  if(last.includes('HTML'))return new Response('<html>'+leak,{status:502})
  const id = 'call_'+(++n)
  const slowClose = body.messages.some(m => m.role === 'user' && JSON.stringify(m).includes('迟关连接'))
  const failure = last.match(/工具模拟(\w+)/)?.[1]
  const interrupted = failure === 'disconnect' || last.includes('中途断流') || last.includes('流中停止')
  const e2e = last.includes('查统计再提醒我领包裹') || last.includes('迟关连接查统计')
  const create = (!slowClose && last.includes('件已完成')) || last.includes('迟关连接提草稿')
  const birthday = last.includes('妈妈的生日是 3 月 12 日')
  // 模拟第二轮错误地重提原草稿，只有工具没有结束本轮时才能继续给出文件答案。
  const course = last.includes('把这张课表里周一的课建成日程') || last.includes('这个文件里提到了哪几件事？只回答，不要建待办')
  const swimming = last.includes('记下周末游泳')
  const classify = last.includes('帮我给练琴和读谱归类')
  const music = last.includes('练琴') && last.includes('读谱') && last.includes('s1') && last.includes('s2')
  const tool = failure ? 'propose' : classify ? 'query' : swimming || music || birthday || create || course ? 'propose' : e2e ? 'query' : last.includes('QUERY')?'query':last.includes('PROPOSE')?'propose':null
  const args = JSON.stringify(classify ? {action:'todo.list',args:{}}
    : course ? {actions:[{action:'todo.create',args:{title:'周一的课',schedule:{start:{day:'2027-01-04'}}}}],say:'周一 1 月 4 日只有 1 项，已放进卡片；周二到周五的没建。'}
    : swimming ? {actions:[{action:'todo.create',args:{title:'游泳',tag:'运动'}}],say:'请确认'}
    : music ? {actions:['s1','s2'].map(target=>({action:'todo.update',args:{target,tag:'音乐'}})),say:'请确认'}
    : birthday ? {actions:[{action:'special_day.create',args:{kind:'birthday',name:'妈妈',day:'2027-03-12',repeat:'yearly'}}],say:'请确认'}
    : create ? {actions:[{action:'todo.create',args:{title:'领包裹'}}],say:'请确认'}
    : e2e ? {action:'stats.summary',args:{}} : {args:{deep:[{ok:true},null,3]}})
  const anth = new URL(r.url).pathname.endsWith('/messages')
  let s = ''
  const event = obj => {s+=(anth?'event: '+obj.type+'\n':'')+'data: '+JSON.stringify(obj)+'\n\n'}
  const delta = (d,finish_reason=null)=>event({id,object:'chat.completion.chunk',model:body.model,choices:[{index:0,delta:d,finish_reason}],
    ...(slowClose && finish_reason ? {usage:{prompt_tokens:3,completion_tokens:5,total_tokens:8}} : {})})
  if(anth)event({type:'message_start',message:{id,role:'assistant',model:body.model,content:[],usage:{input_tokens:3,output_tokens:0}}})
  const brief = last.includes('短思考')
  const thinking = brief || last.includes('慢思考')
  const heartbeat = last.includes('纯心跳')
  const index = thinking ? 1 : 0
  const chunks = []
  if(thinking || heartbeat){
    if(thinking && anth) event({type:'content_block_start',index:0,content_block:{type:'thinking',thinking:''}})
    const fragments = brief ? ['推理', key.slice(0,5), key.slice(5,12), key.slice(12)] : Array(10).fill('推理')
    for(const part of fragments){
      if(heartbeat) s+=': keep-alive '+key+'\n\n'
      else if(anth) event({type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:part}})
      else if (brief && !last.includes('reasoning_content')) delta({reasoning:part})
      else delta({reasoning_content:part})
      if (brief) continue
      chunks.push(Buffer.from(s))
      s=''
    }
    if(thinking && anth) event({type:'content_block_stop',index:0})
  }
  if(tool){
    if(anth){
      event({type:'content_block_start',index:0,content_block:{type:'tool_use',id,name:tool,input:{}}})
      event({type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:args}})
    }else {
      if(slowClose)delta({reasoning_content:'正在整理'})
      let input = args
      if(failure) {
        delta({reasoning_content:'正在整理'})
        delta({content:'周六上午 10 点看牙医，先按默认 1 小时排，设为日程，确认后就保存。'})
        input = {
          missing: '{}', unknown: '{}',
          action: '{"actions":[{"action":"event.create","args":{}}]}',
          valid: JSON.stringify({ actions: [{ action: 'todo.create', args: {
            kind: 'event', title: '看牙医', schedule: { start: { day: '2027-01-02', time: '10:00' } },
          } }] }),
        }[failure] ?? '{"actions":['
      }
      delta({role:'assistant',tool_calls:[{index:0,id,type:'function',function:{name:failure === 'unknown' ? 'event' : tool,arguments:input}}]})
      if(failure === 'frame') event({error:{message:'failed'}})
      if(failure === 'partial') s+='data: {"choices":['
    }
  }else{
    if(anth)event({type:'content_block_start',index,content_block:{type:'text',text:''}})
    const answer = last.includes('原卡片已保留') ? ['周三前整理数据、','周五交给组长、带学生证续借。'] : ['你','好']
    for(const text of last.includes('ECHO')?[key.slice(0,7),key.slice(7)]:answer){
      if(anth)event({type:'content_block_delta',index,delta:{type:'text_delta',text}})
      else delta({content:text})
    }
  }
  if(last.includes('无状态码流中错误')) event({type:'error',error:{message:denied}})
  if(last.includes('流中拒图')) event({type:'error',error:{status:422,message:'不支持图像'}})
  if(last.includes('STREAMERR'))event({type:'error',error:{message:leak,type:'api_error'}})
  if(!interrupted && anth){
    event({type:'content_block_stop',index})
    event({type:'message_delta',delta:{stop_reason:tool?'tool_use':'end_turn'},usage:{output_tokens:5}})
    event({type:'message_stop'})
  }else if(!interrupted && !['eof','partial'].includes(failure)){
    delta({},failure === 'length' ? 'length' : tool?'tool_calls':'stop')
    s+='data: [DONE]\n\n'
  }
  const b=Buffer.from(s)
  // 模拟结束事件已发出但连接还未关闭。只记录分类，不写入中断原文。
  let timer
  const trace = kind => fs.appendFileSync(join(env.HOME,'body-events'),kind+'\n')
  const release = () => {
    clearTimeout(timer)
    r.signal.removeEventListener('abort',abort)
  }
  let abort
  return new Response(new ReadableStream({
    async start(c) {
      for(const chunk of chunks) {
        c.enqueue(chunk)
        await delay(1000)
      }
      for(let i=0;i<b.length;i+=7)c.enqueue(b.subarray(i,i+7))
      if(!slowClose && !interrupted) return c.close()
      abort = () => {
        release()
        trace(r.signal.reason === 'pi-ai stream consumer stopped' ? 'pi-ai' : 'abort')
        c.error(r.signal.reason)
      }
      if(r.signal.aborted) return abort()
      r.signal.addEventListener('abort',abort,{once:true})
      timer = setTimeout(() => {
        release()
        if(interrupted) {
          trace('disconnect')
          c.error(new Error(leak))
        } else {
          trace('close')
          c.close()
        }
      }, last.includes('流中停止') ? 15000 : 200)
    },
    cancel() {
      release()
      trace('cancel')
    },
  }),{headers:{'content-type':'text/event-stream'}})
}
