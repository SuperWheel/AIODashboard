import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'aio'
export const inject = ['tools']
function send(method, params) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
}

function fields(schema) {
  return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([key, value]) =>
    [key, { ...convert(value), ...(schema.required?.includes(key) ? { required: true } : {}) }]))
}
function convert(schema) {
  const { type, description, enum: choices, oneOf } = schema
  const out = description ? { description } : {}
  if (oneOf) return { ...out, oneOf: oneOf.map(convert) }
  if (Array.isArray(type)) return { ...out, oneOf: type.map(t => convert({ ...schema, type: t })) }
  out.type = type ?? 'json'
  if (type === 'object') {
    out.properties = fields(schema)
    out.additionalProperties = schema.additionalProperties !== false
  } else if (type === 'array') out.items = convert(schema.items ?? {})
  if (choices) out.enum = choices
  if (Object.hasOwn(schema, 'const')) out.const = schema.const
  return out
}

const pending = new Map()
let input
function listen() {
  if (input) return
  // SDK 已先接管输入。rc.5 的 handleLine 忽略没有 method、id 的行。
  input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  input.on('line', line => {
    let reply
    try { reply = JSON.parse(line) } catch { return }
    if (reply?.aio !== 'tool-result') return
    pending.get(reply.call)?.(reply)
    pending.delete(reply.call)
  })
}

export function apply(ctx) {
  const specs = JSON.parse(readFileSync(process.env.AIO_TOOLS, 'utf8'))
  const attempts = new Map()
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    if (frame.type === 'start') {
      const info = { session: agent.session.id, turn: frame.turn, step: frame.step, attempt: frame.attemptId }
      attempts.set(frame.attemptId, { info, tools: new Set(), progress: -Infinity })
      send('aio/start', info)
      return
    }
    if (frame.type === 'end') attempts.delete(frame.attemptId)
    const state = attempts.get(frame.attemptId)
    if (!state || frame.type !== 'chunk') return
    const { info } = state
    const { chunk } = frame
    // 部分适配器最后才发 block-end，以内容切换为准。
    if (chunk.type === 'reasoning-delta' && chunk.text) {
      state.text = false
      send('aio/think', { ...info, text: chunk.text })
    } else if (chunk.type === 'text-delta') {
      if (!state.text) send('aio/phase', { ...info, kind: 'text' })
      state.text = true
      send('aio/text', { ...info, index: frame.index, text: chunk.text })
    } else if (chunk.type === 'tool-call-delta') {
      // frame.index 是分片序号，chunk.index 才是同一次调用共享的块号。
      const index = chunk.index ?? frame.index
      if (!state.tools.has(index) && (chunk.name === 'query' || chunk.name === 'propose')) {
        state.tools.add(index)
        state.text = false
        send('aio/phase', { ...info, kind: 'tool', name: chunk.name })
      }
      const time = frame.time ?? performance.now()
      if (chunk.argumentsDelta && time - state.progress >= 1000) {
        state.progress = time
        send('aio/progress', info)
      }
    }
  })
  for (const spec of specs) {
    ctx.tools.register(defineTool({
      name: spec.name, description: spec.description, parameters: fields(spec.parameters),
      output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
      async execute(args, exec) {
        listen()
        const call = String(exec.callId)
        if (pending.has(call)) throw new Error('duplicate call')
        const result = new Promise(resolve => pending.set(call, resolve))
        send('aio/tool', { call, name: spec.name, args })
        const reply = await result
        if (reply.conclude) exec.concludeTurn()
        if (reply.error) throw new Error(reply.text)
        return reply.text
      },
    }))
  }
  ctx.get('loader').await().then(() => send('aio/tools', ctx.tools.getAll().map(t => t.name).sort()))
}
