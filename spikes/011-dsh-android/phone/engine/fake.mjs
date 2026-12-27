// 离线自检用的假模型：先提草稿，再逐字回一句话。消息里带 SLOW 时每秒出一个字，共 30 秒。
import http from 'node:http'
const srv = http.createServer((q, r) => { let b = ''; q.on('data', d => b += d); q.on('end', async () => {
  if (q.method !== 'POST') { r.writeHead(404); return r.end() }
  const j = JSON.parse(b); console.log('TOOLS ' + (j.tools || []).map(x => x.name).join(','))
  r.writeHead(200, { 'content-type': 'text/event-stream' }); const s = e => r.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
  const content = j.messages.at(-1).content, last = JSON.stringify(Array.isArray(content) ? content.at(-1) : content), // 恢复后中断的那句会和新的一句并成一条，只看最后一段
    slow = last.includes('SLOW'), tool = !slow && !last.includes('tool_result')
  console.log('MESSAGES ' + j.messages.length)
  s({ type: 'message_start', message: { id: 'm' + Date.now(), model: j.model, usage: { input_tokens: 3, output_tokens: 0 } } })
  if (tool) { s({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'c' + Date.now(), name: 'propose_draft', input: {} } }); s({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ todos: [{ title: '改完开题报告', day: '2026-12-27', time: '15:00', relation: 'before' }] }) } }) }
  else { s({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); for (const x of slow ? Array(30).fill('字') : [...'帮你梳理好了']) { s({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: x } }); if (slow) await new Promise(k => setTimeout(k, 1000)) } }
  s({ type: 'content_block_stop', index: 0 }); s({ type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 5 } }); s({ type: 'message_stop' }); r.end()
}) })
srv.listen(0, '127.0.0.1', () => console.log('PORT ' + srv.address().port))
process.stdin.resume(); process.stdin.on('end', () => process.exit())
