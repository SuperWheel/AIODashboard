import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import dgram from 'node:dgram'
import http2 from 'node:http2'

const env = process.env
const require = createRequire(join(env.AIO_ENGINE, 'node_modules/@deepseek-ai/dsh/lib/bin.js'))
assert(require('internal/modules/cjs/loader').Module)
const { tryLockExclusive } = await import(require.resolve('@deepseek-ai/node-addon-system/flock'))
const file = join(env.HOME, 'lock')
const a = fs.openSync(file, 'w')
const b = fs.openSync(file, 'r+')
await tryLockExclusive(a)
await assert.rejects(tryLockExclusive(b))
fs.closeSync(a)
await tryLockExclusive(b)
fs.closeSync(b)

await import('../engine/compat.mjs')
const dest = join(env.HOME, 'published')
const tmp = join(env.HOME, 'tmp')
fs.writeFileSync(tmp, 'partial')
assert(!fs.existsSync(dest))
const rename = fs.renameSync
fs.renameSync = () => { throw Object.assign(new Error(), { code: 'ENOSPC' }) }
await assert.rejects(fs.promises.link(tmp, dest), { code: 'ENOSPC' })
assert(!fs.existsSync(dest))
fs.renameSync = rename
const results = await Promise.allSettled(['first', 'second'].map(value => {
  const src = join(env.HOME, value)
  fs.writeFileSync(src, value)
  return fs.promises.link(src, dest)
}))
assert.equal(results[1].reason.code, 'EEXIST')
assert.equal(fs.readFileSync(dest, 'utf8'), 'first')

let calls = 0
let respond = () => Response.redirect('https://other.invalid/')
globalThis.fetch = async r => {
  calls++
  assert.equal(r.redirect,'manual')
  return respond(r)
}
await import('../engine/guard.mjs')
for (const connect of [
  () => http.get('http://127.0.0.1'),
  () => https.request('https://127.0.0.1'),
  () => http2.connect('https://127.0.0.1'),
  () => new WebSocket('wss://127.0.0.1'),
  () => net.connect(443,'127.0.0.1'),
  () => new net.Socket().connect(443,'127.0.0.1'),
  () => tls.connect(443,'127.0.0.1'),
  () => dgram.createSocket('udp4'),
  () => net.createServer(),
]) assert.throws(connect, /network denied/)
const init = { method: 'POST', body: '{}' }
for (const url of ['https://other.invalid/',env.AIO_ENDPOINT+'-extra',env.AIO_ENDPOINT+'?extra']) {
  await assert.rejects(fetch(url,init), /redirected/)
}
await assert.rejects(fetch(env.AIO_ENDPOINT,{...init,body:'{"tools":[{"name":"bash"}]}'}), /incompatible/)
assert.equal(calls,0)
await assert.rejects(fetch(env.AIO_ENDPOINT,init), /redirected/)
assert.equal(calls,1)

// 分别检查响应头到达前、读流中和结束事件后的异常，不让中断原文进入引擎。
const errors = []
let progress = 0
const write = process.stdout.write
process.stdout.write = line => {
  const frame = JSON.parse(line)
  if (frame.method === 'aio/progress') {
    assert.deepEqual(frame, {jsonrpc:'2.0', method:'aio/progress'})
    progress++
    return true
  }
  assert.equal(frame.method, 'aio/error')
  errors.push(frame.params.code)
  return true
}
function stream(c) {
  return new Response(new ReadableStream({start:c}), {headers:{'content-type':'text/event-stream'}})
}
const bytes = s => new TextEncoder().encode(s)
try {
  // 用整数毫秒模拟分块间隔，避免浮点舍入让一秒边界略小于 1000。
  const now = performance.now
  let time = Math.ceil(now.call(performance)) + 2000
  performance.now = () => time
  try {
    let source
    respond = () => stream(c => { source = c })
    const reading = (await fetch(env.AIO_ENDPOINT,init)).text()
    assert.equal(progress,1)
    const send = async chunk => {
      source.enqueue(bytes(chunk))
      await new Promise(resolve => setImmediate(resolve))
    }
    const key = env.AIO_MODEL_KEY
    await send(': '+key+'\r\n: keep-alive\r\n\r\n')
    time += 999
    await send(': ping\n\n')
    assert.equal(progress,1)
    time++
    await send(': '+key+'\n\n')
    assert.equal(progress,2)
    time += 1000
    await send('data: {"delta":')
    assert.equal(progress,3)
    time += 1000
    await send('{"text":"'+key.slice(0,4)+'"}}\n\n')
    assert.equal(progress,4)
    await send('data: {"delta":{"text":"'+key.slice(4)+'"}}\n\n')
    source.close()
    assert.equal(await reading, ':\n\n'.repeat(3)+'data: {"delta":{"text":""}}\n\ndata: {"delta":{"text":"***"}}\n\n')
    assert.equal(progress,4)
    assert.deepEqual(errors,[])
  } finally {
    performance.now = now
  }
  for (const [code, expected] of [
    ['UND_ERR_HEADERS_TIMEOUT', 'timeout'],
    ['UND_ERR_BODY_TIMEOUT', 'timeout'],
    ['UND_ERR_CONNECT_TIMEOUT', 'unreachable'],
    ['ETIMEDOUT', 'unreachable'],
    ['UND_ERR_SOCKET', 'unreachable'],
  ]) {
    for (const beforeHeaders of [true, false]) {
      const err = new TypeError('传输层原文', {cause:{code}})
      respond = () => {
        if (beforeHeaders) throw err
        return stream(c => c.error(err))
      }
      await assert.rejects(fetch(env.AIO_ENDPOINT,init).then(r => r.text()), {message:expected})
      assert.deepEqual(errors.splice(0),[expected])
    }
  }
  for (const beforeHeaders of [true, false]) {
    for (const [reason, timeout] of [
      [undefined, false], ['pi-ai stream consumer stopped', false],
      ['LLM_STREAM_IDLE_TIMEOUT', true], [new Error('request timeout'), true],
      [Object.assign(new Error('MESSAGES_IDLE'), {name:'TimeoutReason'}), true],
    ]) {
      const controller = new AbortController()
      respond = r => {
        if (beforeHeaders) {
          controller.abort(reason)
          throw r.signal.reason
        }
        return stream(c => r.signal.addEventListener('abort', () => c.error(r.signal.reason), {once:true}))
      }
      const pending = fetch(env.AIO_ENDPOINT, {...init,signal:controller.signal})
      const reading = beforeHeaders ? pending : (await pending).text()
      if (!beforeHeaders) controller.abort(reason)
      await assert.rejects(reading, timeout ? {message:'timeout'} : {name:'AbortError'})
      assert.deepEqual(errors.splice(0), timeout ? ['timeout'] : [])
    }
  }
  for (const [frame, complete] of [
    ['data: [DONE]\n\n', true],
    ['event: message_stop\r\ndata: {"type":"message_stop"}\r\n\r\n', true],
    ['data: {"choices":[{"delta":{"content":"[DONE]"},"finish_reason":"tool_calls"}]}\n\n', false],
  ]) {
    let source
    respond = () => stream(c => {
      source = c
      c.enqueue(bytes(frame.slice(0,7)))
      c.enqueue(bytes(frame.slice(7)))
    })
    const reader = (await fetch(env.AIO_ENDPOINT,init)).body.getReader()
    assert.equal((await reader.read()).done,false)
    source.error(new Error('传输层原文'))
    if (complete) assert.equal((await reader.read()).done,true)
    else await assert.rejects(reader.read(), {message:'unreachable'})
    assert.deepEqual(errors.splice(0), complete ? [] : ['unreachable'])
  }
  respond = () => stream(c => c.enqueue(bytes('x'.repeat(4194305))))
  await assert.rejects((await fetch(env.AIO_ENDPOINT,init)).text(), {message:'incompatible'})
  assert.deepEqual(errors, ['incompatible'])
} finally {
  process.stdout.write = write
}
