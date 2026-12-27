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
globalThis.fetch = async r => {
  calls++
  assert.equal(r.redirect,'manual')
  return Response.redirect('https://other.invalid/')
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
