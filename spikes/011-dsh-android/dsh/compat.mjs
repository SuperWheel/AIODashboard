import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'
const X = fs.constants.COPYFILE_EXCL
fs.promises.link = (a, b) => fs.promises.copyFile(a, b, X)
fs.linkSync = (a, b) => fs.copyFileSync(a, b, X)
fs.link = (a, b, cb) => fs.copyFile(a, b, X, cb)
syncBuiltinESMExports()
