import { registerHooks } from 'node:module'; import fs from 'node:fs'
const seen=new Set(); registerHooks({load(u,c,n){seen.add(u);return n(u,c)}}); process.on('exit',()=>fs.writeFileSync(process.env.TRACE_OUT,[...seen].join('\n')))
