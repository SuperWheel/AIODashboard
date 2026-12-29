import { AsyncLocalStorage } from 'node:async_hooks'
import { syncBuiltinESMExports } from 'node:module'
import http from 'node:http'
import https from 'node:https'
import http2 from 'node:http2'
import net from 'node:net'
import tls from 'node:tls'
import dgram from 'node:dgram'
import dns from 'node:dns'

const key = process.env.AIO_MODEL_KEY
const endpoint = new URL(process.env.AIO_ENDPOINT)
const allowed = JSON.parse(process.env.AIO_ALLOW).sort()
if (!key || endpoint.protocol !== 'https:') throw new Error('invalid settings')
const imageRejections = JSON.parse(process.env.AIO_IMAGE_REJECTIONS ?? '[]')
const realFetch = globalThis.fetch
const outbound = new AsyncLocalStorage()
function deny() { throw new Error('network denied') }
function gated(target, name) {
  const original = target[name]
  target[name] = function (...args) {
    if (!outbound.getStore()) deny()
    return original.apply(this, args)
  }
}
for (const api of [http, https]) api.get = api.request = deny
http2.connect = net.createServer = net.Server.prototype.listen = dgram.createSocket = deny
globalThis.WebSocket = class { constructor() { deny() } }
for (const name of ['connect', 'createConnection']) gated(net, name)
gated(tls, 'connect')
gated(net.Socket.prototype, 'connect')
for (const api of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
  for (const name of Object.keys(api)) if (/^(lookup|resolve|reverse)/.test(name)) gated(api, name)
}
syncBuiltinESMExports()

let lastProgress = -Infinity
function progress() {
  const now = performance.now()
  if (now - lastProgress < 1000) return
  lastProgress = now
  process.stdout.write('{"jsonrpc":"2.0","method":"aio/progress"}\n')
}
// 解码和脱敏都可能暂扣数据，不能靠完整的文本增量判断连接是否活跃。
function decoded(body) {
  return body.pipeThrough(new TransformStream({
    transform(chunk, c) {
      progress()
      c.enqueue(chunk)
    },
  })).pipeThrough(new TextDecoderStream())
}
function isTimeout(err) {
  const code = err?.cause?.code ?? err?.code
  return code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT'
}
function failure(code) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'aio/error', params: { code } }) + '\n')
  return new Error(code)
}
// 适配器收尾也会主动中断请求。只上报明确的超时，不转发调用方的中断原文。
function interruption(signal) {
  const reason = signal.reason
  if ([reason, reason?.name, reason?.code, reason?.message].some(
    value => typeof value === 'string' && /timeout|timed out/i.test(value)
  )) return failure('timeout')
  return new DOMException('Aborted', 'AbortError')
}
function classify(status, text, hasImages, imageStatus = status) {
  if (hasImages && [400, 415, 422].includes(imageStatus)) {
    const lower = text.toLowerCase()
    if (imageRejections.some(reason => lower.includes(reason))) return 'model_cannot_see_images'
  }
  if (/context.{0,20}(length|window)|maximum context|too many tokens/i.test(text)) return 'context_length_exceeded'
  if (status === 402 || /insufficient.{0,10}(quota|balance)|quota.exceeded/i.test(text)) return 'no_quota'
  if (status === 401 || status === 403) return 'key_rejected'
  if (status === 429) return 'rate_limited'
  if (status === 408 || status === 504) return 'timeout'
  if (status >= 500) return 'server_error'
  if (status === 404 || /model.not.found/i.test(text)) return 'model_missing'
  return 'incompatible'
}
function errorBody(code) {
  const kind = code === 'no_quota' ? 'insufficient_quota' : code
  return { type: 'error', error: { type: kind, code: kind,
    message: code === 'context_length_exceeded' ? 'maximum context length exceeded' : kind } }
}
async function boundedText(response, limit) {
  if (!response.body) return ''
  let text = ''
  for await (const part of decoded(response.body)) {
    text += part
    if (text.length >= limit) break
  }
  return text.slice(0, limit)
}

// 先拼完整 SSE 事件。失败时连同 event、data 和其余字段整条丢弃。
function scrub(body, signal, hasImages) {
  let buffer = '', held = []
  let finished = false
  const encoder = new TextEncoder()
  const emit = (c, s) => c.enqueue(encoder.encode(s))
  function event(raw, c) {
    const lines = raw.split(/\r\n|\n|\r/)
    const data = lines.filter(x => x.startsWith('data:')).map(x => x.slice(5).trimStart()).join('\n')
    const type = lines.find(x => x.startsWith('event:'))?.slice(6).trim()
    if (!data && type !== 'error') {
      // 心跳注释也可能带有密钥，只保留空注释。
      if (lines.every(x => x.startsWith(':'))) emit(c, ':\n\n')
      return
    }
    let msg
    if (data !== '[DONE]') {
      try { msg = JSON.parse(data) } catch { throw failure('incompatible') }
      if (!msg || type === 'error' || msg.type === 'error' || msg.error || msg.choices?.some(x => x.error || x.finish_reason === 'error')) {
        // HTTP 200 的错误帧只信任结构化状态码，不从正文猜测。
        const error = msg?.error ?? msg?.choices?.find(x => x.error)?.error
        const status = Number(error?.status ?? error?.status_code ?? msg?.status ?? msg?.status_code ?? error?.code ?? msg?.code)
        // 其余错误仍按原有流式分类处理，不能因帧内数字触发额外的鉴权自检。
        const code = classify(0, data, hasImages, status)
        failure(code)
        emit(c, 'event: error\ndata: '+JSON.stringify(errorBody(code))+'\n\n')
        c.terminate()
        return
      }
    }
    // 只认完整事件，工具调用的 finish_reason 和普通文字都不代表流已结束。
    if (data === '[DONE]' || msg?.type === 'message_stop') finished = true
    held.push({msg,type})
    touched.clear()
    for (const choice of msg?.choices ?? []) {
      const delta = choice.delta
      const index = choice.index ?? 0
      inspect(delta, index)
      for (const tool of delta?.tool_calls ?? []) inspect(tool.function, index+':'+tool.index)
    }
    inspect(msg?.delta, msg?.index ?? 0)
    // 有新内容才算切换，空增量和元数据不能打断跨片脱敏。
    if (touched.size) {
      for (const id of pending.keys()) if (!touched.has(id)) pending.delete(id)
    }
    if (!pending.size || finished) release(c)
  }
  // 同一事件可能同时带正文和思考，分开拼接以免漏遮或串到另一个字段。
  const pending = new Map()
  const touched = new Set()
  function inspect(delta, index) {
    if (!delta) return
    for (const field of ['text','content','thinking','reasoning_content','reasoning','reasoning_text','partial_json','arguments']) {
      if (typeof delta[field] !== 'string' || !delta[field]) continue
      const id = index+':'+field
      touched.add(id)
      const parts = pending.get(id) ?? []
      parts.push(delta)
      let text = parts.map(x => x[field]).join('')
      if (text.includes(key)) {
        text = text.replaceAll(key, '***')
        for (const x of parts) x[field] = ''
        delta[field] = text
      }
      pending.delete(id)
      for (let n = Math.min(key.length-1, text.length); n > 0; n--) {
        if (text.endsWith(key.slice(0,n))) {
          pending.set(id, parts)
          break
        }
      }
    }
  }
  function release(c) {
    pending.clear()
    for (const x of held) {
      const prefix = x.type && /^[a-z_]+$/.test(x.type) ? 'event: '+x.type+'\n' : ''
      const payload = x.msg ? JSON.stringify(x.msg, (_, v) => typeof v === 'string' ? v.replaceAll(key,'***') : v) : '[DONE]'
      emit(c, prefix+'data: '+payload+'\n\n')
    }
    held = []
  }
  // 底层流也可能以异常结束，丢弃传输层提供的错误对象。
  async function* chunks() {
    try {
      yield* decoded(body)
    } catch (err) {
      if (finished) {
        buffer = ''
        return
      }
      if (signal.aborted) throw interruption(signal)
      throw failure(isTimeout(err) ? 'timeout' : 'unreachable')
    }
  }
  return ReadableStream.from(chunks()).pipeThrough(new TransformStream({
    transform(chunk, c) {
      buffer += chunk
      if (buffer.length > 4194304) throw failure('incompatible')
      const events = buffer.split(/\r\n\r\n|\n\n|\r\r/)
      buffer = events.pop()
      for (const s of events) event(s,c)
    },
    flush(c) {
      if (buffer.trim()) event(buffer,c)
      if (held.length) release(c)
    },
  }))
}

globalThis.fetch = async (input, init) => {
  const r = new Request(input, { ...init, redirect: 'manual' })
  // 官方适配器在上传失败时改用请求内的图片。不要发请求，也不要给本轮记错。
  const url = new URL(r.url)
  if (!process.env.AIO_API && endpoint.origin === 'https://api.deepseek.com' &&
      url.origin === endpoint.origin && /^\/(?:anthropic\/)?(?:v1\/)?files(?:\/|$)/.test(url.pathname)) {
    return Response.json(errorBody('incompatible'), { status: 403 })
  }
  const beta = process.env.AIO_API === 'anthropic-messages' && r.url === endpoint.href+'?beta=true'
  if ((!beta && r.url !== endpoint.href) || r.method !== 'POST') throw failure('redirected')
  const payload = await r.clone().json()
  const hasImages = payload.messages?.some(m => Array.isArray(m.content) &&
    m.content.some(part => part.type === 'image_url' || part.type === 'image'))
  const names = (payload.tools ?? []).map(t => t.function?.name ?? t.name)
  if (payload.dsh_plugin_packages || payload.dsh_session_log || names.some(name => !allowed.includes(name))) throw failure('incompatible')
  let response
  try {
    response = await outbound.run(true, () => realFetch(r))
  } catch (err) {
    if (r.signal.aborted) throw interruption(r.signal)
    const code = err?.cause?.code ?? err?.name
    throw failure(/CERT|SELF_SIGNED|ISSUER|TLS/.test(code) ? 'certificate'
      : isTimeout(err) ? 'timeout' : 'unreachable')
  }
  progress()
  const { status } = response
  if (status >= 300 && status < 400) {
    await response.body?.cancel()
    throw failure('redirected')
  }
  if (!response.ok) {
    const code = classify(status, await boundedText(response,65536).catch(() => ''), hasImages)
    failure(code)
    return Response.json(errorBody(code), { status })
  }
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    await response.body?.cancel()
    throw failure('incompatible')
  }
  return new Response(scrub(response.body, r.signal, hasImages), { headers: { 'content-type': 'text/event-stream' } })
}
