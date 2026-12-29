import assert from 'node:assert/strict'
import test from 'node:test'

const parts = ['fixture-', 'only-', 'marker']
const endpoint = 'https://example.invalid/v1/messages'
Object.assign(process.env, { AIO_MODEL_KEY: parts.join(''), AIO_ALLOW: '[]', AIO_ENDPOINT: endpoint })
process.env.AIO_IMAGE_REJECTIONS = JSON.stringify(['不支持图片'])
let events
globalThis.fetch = async () => new Response(events, { headers: { 'content-type': 'text/event-stream' } })
await import('../engine/guard.mjs')

async function scrub(deltas) {
  events = deltas.map(delta => 'data: '+JSON.stringify({ choices: [{ delta }] })+'\n\n').join('')+'data: [DONE]\n\n'
  const response = await fetch(endpoint, { method: 'POST', body: '{}' })
  const raw = await response.text()
  for (const part of parts) assert.ok(!raw.includes(part), '分片未遮住')
  return raw.trim().split('\n\n').slice(0,-1).map(line => JSON.parse(line.slice(6)).choices[0].delta)
}

for (const field of ['reasoning', 'reasoning_text']) {
  test('P5 '+field+' 跨片脱敏，空 content 不影响思考', async () => {
    const output = await scrub([{ [field]: '先想' }, ...parts.map(part => ({ content: '', [field]: part })), { [field]: '再答' }])
    assert.equal(output.map(x => x[field]).join(''), '先想***再答')
  })
  test('P5 '+field+' 与 content 独立处理，分片边界不同', async () => {
    const output = await scrub([
      { content: '正文'+parts[0], [field]: '思考' },
      { content: parts[1], [field]: parts[0] },
      { content: parts[2], [field]: parts[1] },
      { content: '结尾', [field]: parts[2]+'结束' },
    ])
    assert.equal(output.map(x => x.content).join(''), '正文***结尾')
    assert.equal(output.map(x => x[field]).join(''), '思考***结束')
  })
}
test('P5 普通思考与正文保留原分片', async () => {
  const input = [{ content: '', reasoning: '你好' }, { reasoning_text: '先想', content: '字' }, {reasoning: 'f'}]
  assert.deepEqual(await scrub(input),input)
})

const prefix = parts[0][0]
const tool = (index, args) => ({ index, function: { arguments: args } })
for (const [name, input] of [
  ['思考切到正文', [{ reasoning: '推理'+prefix }, { content: '第一段' }, { content: '第二段' }]],
  ['正文切到工具', [{ content: '正文'+prefix }, { tool_calls: [tool(0, '{"a":')] }, { tool_calls: [tool(0, '1}')] }]],
  ['空正文不续接', [{ content: '正文'+prefix }, { content: '', reasoning: '开始想' }]],
  ['并行工具切换下标', [{ tool_calls: [tool(0, '参数'+prefix)] }, { tool_calls: [tool(1, '第二次')] }]],
]) {
  test('流关闭前能读到全部分片：'+name, async () => {
    let source, timer
    events = new ReadableStream({ start(c) { source = c } })
    const response = await fetch(endpoint, { method: 'POST', body: '{}' })
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('分片一直被暂扣')), 1500)
    })
    try {
      for (const delta of input) {
        source.enqueue(new TextEncoder().encode('data: '+JSON.stringify({ choices: [{ delta }] })+'\n\n'))
      }
      for (const delta of input) {
        const { value, done } = await Promise.race([reader.read(), timeout])
        assert.equal(done, false)
        assert.deepEqual(JSON.parse(value.slice(6)).choices[0].delta, delta)
      }
    } finally {
      clearTimeout(timer)
      source.close()
      await reader.cancel()
    }
  })
}

test('仅元数据或空字段不解除暂扣，并行参数分别脱敏', async () => {
  const input = parts.map(part => ({ tool_calls: [tool(0, part), tool(1, part)] }))
  input.splice(1, 0, { content: '', reasoning: '', role: 'assistant' })
  const output = await scrub(input)
  for (const index of [0, 1]) {
    assert.equal(output.map(x => x.tool_calls?.[index].function.arguments).join(''), '***')
  }
})

test('流中错误的状态码只用于明确拒图，其他错误沿用原分类', async () => {
  for (const [image, status, expected] of [
    [true, 422, 'model_cannot_see_images'],
    [false, 422, 'incompatible'],
    [true, undefined, 'incompatible'],
    [true, 401, 'incompatible'],
    [false, 504, 'incompatible'],
  ]) {
    const error = { status, message: '不支持图片' }
    events = 'event: error\ndata: '+JSON.stringify({ error })+'\n\n'
    const content = image ? [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/' } }] : '文字'
    const body = JSON.stringify({ messages: [{ role: 'user', content }] })
    const response = await fetch(endpoint, { method: 'POST', body })
    const data = (await response.text()).split('data: ')[1]
    assert.equal(JSON.parse(data).error.code, expected)
  }
})
