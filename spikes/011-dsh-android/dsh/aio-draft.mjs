import { defineTool } from '@deepseek-ai/dsh-tools'
export const name = 'aio-draft'
export const inject = ['tools']
export function apply(ctx) {
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    const c = frame.chunk; if (frame.type === 'chunk' && (c?.type === 'text-delta' || c?.type === 'tool-call-delta')) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'aio/stream', params: { kind: c.type, text: c.text ?? c.argumentsDelta } }) + '\n')
  })
  ctx.tools.register(defineTool({
    name: 'propose_draft',
    description: 'Submit the full draft of todos and events for the user to confirm. Never writes data.',
    parameters: {
      todos: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { title: { type: 'string', required: true }, planned_day: { type: 'string', required: true } } } },
    },
    output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] },
    async execute(args) { return `draft shown to user: ${args.todos.length} todos, waiting for confirmation` },
  }))
}
