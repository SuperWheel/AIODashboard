// 随真实引擎测试预加载，记录模块及直接打开的资源。补上参与 Node 解析的包边界。
import fs from 'node:fs'
import path from 'node:path'
import {registerHooks,syncBuiltinESMExports} from 'node:module'
import {fileURLToPath} from 'node:url'
const root=fs.realpathSync(process.env.AIO_ENGINE+'/node_modules')
const seen=new Set()
function record(file){
  if(file instanceof URL)file=fileURLToPath(file)
  if(typeof file!=='string')return
  let f
  try{ f=fs.realpathSync(file) }catch{return}
  if(!f.startsWith(root+'/') || seen.has(f) || !fs.statSync(f).isFile())return
  seen.add(f)
  fs.appendFileSync(process.env.AIO_TRACE,path.relative(root,f)+'\n')
  for(let p=path.dirname(f);p.startsWith(root+'/');p=path.dirname(p))record(path.join(p,'package.json'))
}
for (const api of [fs,fs.promises])for(const name of ['readFile','readFileSync','open','openSync','createReadStream']){
  const real=api[name]
  if(real)api[name]=function(file,...args){record(file);return real.call(this,file,...args)}
}
const load=process.dlopen
process.dlopen=function(m,f,...args){record(f);return load.call(this,m,f,...args)}
syncBuiltinESMExports()
registerHooks({load(url,ctx,next){
  if(url.startsWith('file:'))record(new URL(url))
  return next(url,ctx)
}})
