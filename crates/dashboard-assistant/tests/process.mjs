import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

// 只替换模块边界，不接管 node:test 自己的标准输出。
const source = readFileSync(new URL('../engine/aio.mjs', import.meta.url), 'utf8')
  .replace("import { defineTool } from '@deepseek-ai/dsh-tools'", 'const defineTool = tool => tool')
  .replace("import { readFileSync } from 'node:fs'", 'const readFileSync = () => "[]"')
  .replace('process.stdout.write', 'capture')
const { apply, output } = await import('data:text/javascript,' + encodeURIComponent(
  'export const output = []; const capture = line => output.push(JSON.parse(line));\n' + source))

const info = { session: 's', turn: 3, step: 2, attempt: 'a' }
async function stream() {
  let receive
  apply({
    on(event, fn) { assert.equal(event, 'agent/assistant-stream'); receive = fn },
    get: () => ({ await: () => Promise.resolve() }),
    tools: { getAll: () => [] },
  })
  await Promise.resolve()
  const frame = data => receive({ agent: { session: { id: 's' } }, frame: { attemptId: 'a', ...data } })
  let index = 0
  const start = (attemptId = 'a') => frame({ type: 'start', turn: 3, step: 2, attemptId })
  start()
  return {
    start, end: () => frame({ type: 'end' }),
    push: (chunk, time = 0, attemptId = 'a') => frame({ type: 'chunk', index: index++, time, chunk, attemptId }),
    take: () => output.splice(0).map(({ method, params }) => [method, params]),
  }
}
const think = text => ({ type: 'reasoning-delta', index: 0, text })
const text = text => ({ type: 'text-delta', index: 1, text })
const tool = (index, name, argumentsDelta = '私有参数') =>
  ({ type: 'tool-call-delta', index, id: String(index), name, argumentsDelta })
const phase = name => ['aio/phase', name ? { ...info, kind: 'tool', name } : { ...info, kind: 'text' }]

for (const service of ['官方', 'reasoning_content', 'reasoning', '不返回思考']) {
  test('P1/P2 ' + service, async () => {
    const { push, take } = await stream()
    const expected = [['aio/tools', []], ['aio/start', info]]
    let index = 0
    if (service !== '不返回思考') {
      for (const value of ['想', '', '法']) {
        push(think(value))
        index++
        if (value) expected.push(['aio/think', { ...info, text: value }])
      }
    }
    if (service === '官方') {
      push({ type: 'block-end', index: 0 })
      index++
    }
    expected.push(phase())
    for (const value of ['回', '答']) {
      push(text(value))
      expected.push(['aio/text', { ...info, index: index++, text: value }])
    }
    push({ type: 'block-end', index: 0 })
    push({ type: 'block-end', index: 1 })
    assert.deepEqual(take(), expected)
  })
}

test('P2/P3 并行调用按块认领，名称可能迟到，后续文字重新切换', async () => {
  const { push, take } = await stream()
  take()
  push(text('先查'))
  push(tool(2, 'query', ''))
  push(tool(2))
  push(tool(3))
  push(tool(3, 'propose'))
  push(tool(2, 'query'))
  push({ type: 'block-end', index: 2 })
  push(text('好了'))
  assert.deepEqual(take(), [
    phase(), ['aio/text', { ...info, index: 0, text: '先查' }],
    phase('query'), ['aio/progress', info], phase('propose'),
    phase(), ['aio/text', { ...info, index: 7, text: '好了' }],
  ])
})

test('P4 参数进展按尝试限频，结束后丢弃迟到分片并释放状态', async () => {
  const { start, end, push, take } = await stream()
  take()
  push(think('想'))
  push(tool(1, 'query'), 0)
  push(tool(2, 'query'), 999)
  start('b')
  push(tool(1, 'query'), 999, 'b')
  push(tool(1), 1000)
  push(tool(2), 1001)
  end()
  push(tool(3, 'propose'), 2100)
  push(think('迟到'))
  start()
  push(tool(1, 'query'), 1100)
  const b = { ...info, attempt: 'b' }
  assert.deepEqual(take(), [
    ['aio/think', { ...info, text: '想' }], phase('query'), ['aio/progress', info], phase('query'),
    ['aio/start', b], ['aio/phase', { ...b, kind: 'tool', name: 'query' }], ['aio/progress', b],
    ['aio/progress', info], ['aio/start', info], phase('query'), ['aio/progress', info],
  ])
})
