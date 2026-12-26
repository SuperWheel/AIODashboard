# 验证 · 不带 Ubuntu，在安卓应用里直接跑 DeepSeek Harness

> 2026-12-26 的一次性验证，结论已写入 [011 变更包](../../openspec/changes/011-assistant-harness/design.md)。这里的代码不进产品，也不参与构建和门禁。

## 做了什么

用 Termux 官方源的安卓原生 Node（`nodejs-lts 24.24.0-1`）加 npm 上未改源码的 `@deepseek-ai/dsh@0.3.0-rc.5`，手工打一个 `targetSdk 36` 的小 APK，在普通应用沙箱（`untrusted_app`）里启动 DSH，用本机假模型跑两轮对话。

## 结果

环境：Android 16（API 36）arm64 模拟器，4 KB 页，2.5 GB 内存，宿主是 Apple 芯片的 Mac。**没有在真机上测，也没有调用真实模型。**

| 项目 | 结果 |
|---|---|
| APK 总大小 | 35,914,410 字节（Node 15.2 MB、依赖库 19.1 MB、DSH 1.6 MB，均为压缩后） |
| 首次解包 | 2.2 秒 |
| 启动到可收消息 | 应用沙箱内 0.65–0.90 秒；adb shell 内 0.4–1.5 秒（个别 2.4 秒） |
| 内存（PSS） | 启动后 84–93 MB，两轮对话后 93–127 MB |
| 实际加载 | 96 个包、334 个模块（MIT 90、ISC 3、BSD-3 2、Apache-2.0 1） |
| 逐字输出、工具调用、会话落盘 | 通过 |
| HTTPS | 需加 `--use-bundled-ca`，否则报 `SELF_SIGNED_CERT_IN_CHAIN` |
| 退到后台 40 秒 | 进程未冻结，回来后能继续（仅模拟器） |
| 从私有目录直接执行 Node | 被系统拒绝（error 13），与官方限制一致 |

## 需要的三处兼容

1. `node-addon-require-builtin` 没有安卓版：换成 `dsh/require-builtin-shim.js`，配合 Node 自带的 `--expose-internals`。
2. 文件锁模块没有安卓版：`dsh/flock.c`，约 20 行，用 NDK 编译；再让 `node-addon-system/lib/flock.js` 在 `android` 平台加载它。
3. 安卓禁止硬链接：`dsh/compat.mjs` 在启动前把 `link` 换成独占复制。复制中途被杀会留下半个文件，正式版要换成持锁检查后改名。

## 文件

- `dsh/patch.yml`：关掉命令行、文件、终端、日志上传等服务，只留一个草稿工具。
- `dsh/aio-draft.mjs`：草稿工具，兼把逐字文字转成 `aio/stream` 通知（DSH 的 SDK 协议本身只给整条消息）。
- `dsh/drive.mjs`：假模型加驱动脚本。`dsh/trace.mjs`、`dsh/trim.py`：记录加载了哪些模块并据此裁剪。
- `app/`：验证用 APK 的清单和唯一一个 Activity。

没有验证的：日志上传插件只对 `deepseek.com` 生效，假模型在 `127.0.0.1`，所以「请求里没有日志」不能由本验证证明；`aio-draft.mjs` 没有区分重试与轮次，不能照搬。

脚本里的路径按当时的临时目录写死，重跑需要自己准备 Node 包和 npm 目录。
