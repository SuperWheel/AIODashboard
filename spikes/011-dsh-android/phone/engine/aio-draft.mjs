import { defineTool } from '@deepseek-ai/dsh-tools'
export const name = 'aio-draft'
export const inject = ['tools']
const send = (method, params) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
export function apply(ctx) {
  // 只转文字。start 让界面知道同一步重试了，应丢掉上一次尝试的文字。
  ctx.on('agent/assistant-stream', ({ frame: f }) => {
    if (f.type === 'start') send('aio/start', { turn: f.turn, step: f.step, attempt: f.attemptId })
    else if (f.type === 'chunk' && f.chunk?.type === 'text-delta') send('aio/text', { attempt: f.attemptId, index: f.index, text: f.chunk.text })
  })
  ctx.tools.register(defineTool({
    name: 'propose_draft',
    description: '把整理好的全部待办交给用户确认。只是提议，不会写入。用户修改要求时，重新提交改过的完整列表。',
    parameters: {
      todos: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
        title: { type: 'string', required: true },
        day: { type: 'string', required: true, description: 'YYYY-MM-DD，从给出的日期表里选' },
        time: { type: 'string', description: 'HH:MM，没说具体时刻就不填' },
        relation: { type: 'string', enum: ['at', 'before'] },
        period: { type: 'string', enum: ['morning', 'afternoon', 'evening'] },
      } } },
    },
    output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] },
    async execute({ todos }) {
      if (!todos.length || todos.some(t => !t.title.trim() || !/^\d{4}-\d\d-\d\d$/.test(t.day))) return '草稿不合格：标题不能为空，day 要写成 YYYY-MM-DD。请改正后重新提交。'
      send('aio/draft', { todos }); return '已展示给用户，等用户确认。'
    },
  }))
}
