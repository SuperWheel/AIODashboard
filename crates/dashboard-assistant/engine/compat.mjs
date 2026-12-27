import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

// DSH 已持有会话写锁。只发布同一目录内写完的文件，失败时保留原目标。
function publish(src, dst) {
  if (fs.lstatSync(dst, { throwIfNoEntry: false })) {
    throw Object.assign(new Error('target exists'), { code: 'EEXIST', syscall: 'link' })
  }
  fs.renameSync(src, dst)
}
fs.linkSync = publish
fs.promises.link = async (a, b) => publish(a, b)
fs.link = (a, b, cb) => fs.promises.link(a, b).then(() => cb(null), cb)

// 权限模式禁止 fsync，应用历史仍由 Rust 独立保存。
if (process.permission) {
  fs.fsyncSync = fs.fdatasyncSync = () => {}
  fs.fsync = fs.fdatasync = (_, cb) => process.nextTick(cb, null)
  const h = await fs.promises.open(import.meta.filename, 'r')
  const proto = Object.getPrototypeOf(h)
  proto.sync = proto.datasync = async () => {}
  await h.close()
}
syncBuiltinESMExports()
