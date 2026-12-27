// 安卓禁止硬链接。DSH 用 link(临时文件, 目标) 发布写好的文件，之后再删临时文件（force）。
// 这里换成「目标不存在才改名」，中途被杀不会留下半个文件。检查与改名之间不是原子的，靠 DSH 自己的会话锁保证只有一个写入者。
import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'
const exists = b => Object.assign(new Error(`EEXIST: file already exists, link -> '${b}'`), { code: 'EEXIST', syscall: 'link' })
fs.linkSync = (a, b) => { if (fs.existsSync(b)) throw exists(b); fs.renameSync(a, b) }
fs.promises.link = async (a, b) => fs.linkSync(a, b)
fs.link = (a, b, cb) => { try { fs.linkSync(a, b) } catch (e) { return process.nextTick(cb, e) } process.nextTick(cb, null) }
// Node 的权限模式会禁用 fsync。引擎的会话文件丢了可以从应用数据库重建，所以这个模式下跳过落盘等待。
if (process.permission) {
  fs.fsyncSync = fs.fdatasyncSync = () => {}
  fs.fsync = fs.fdatasync = (_fd, cb) => process.nextTick(cb, null)
  const h = await fs.promises.open(process.env.HOME + '/.probe', 'w'), P = Object.getPrototypeOf(h)
  P.sync = P.datasync = async () => {}
  await h.close()
}
syncBuiltinESMExports()
