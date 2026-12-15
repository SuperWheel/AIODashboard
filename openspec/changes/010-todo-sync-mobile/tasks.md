# Tasks 010: 按日待办 + 多端同步 + 安卓 + AI 梳理 + 新界面（0.0.4）

> 切片提交时同步勾选。每个切片结束都要能单独使用，并通过对应范围的门禁。
> 分工：设计 = Fable；后端 = Codex `gpt-6.3-astra`（high）；审阅与验收 = Fable。

## 切片 0：对齐与设计

- [x] 提案、需求、设计决策、任务清单（本变更包）
- [ ] 设计稿：`docs/design/0.0.4/`（待办页、日历页；桌面与手机；浅色与深色）。第二版（暖色、扁平插画）已在设计画布上，待用户确认后落库
- [ ] 用户确认设计方向

## 切片 1：待办核心与 CLI（后端）

测试清单（先写测试，再实现）：

- [x] 迁移：V8 → V9 建出五张表与索引，`user_version = 9`，既有数据原样保留
- [x] 版本上限：`user_version` 高于程序上限时拒绝打开并报明确错误
- [x] `with_tx`：闭包返回错误时整体回滚，不留下行与变更记录
- [x] 创建：缺省计划日 = 今天；标题空白或超长拒绝；非法日期拒绝
- [x] 逾期纯函数：当天、昨天、跨月、已完成、未来日
- [x] 按日视图：今天（三组）、过去日（含「未完成，已顺延」标记）、未来日；「昨天计划今天完成」两天各出现一次
- [x] 月汇总：空月、跨月边界、软删除不计数、今天的顺延数
- [x] 操作：改标题与备注、完成、取消完成（均幂等）、改期、调整顺序、删除、恢复
- [x] 每个操作写 activity log，并产生一条 patch 正确的变更记录
- [x] HLC：同毫秒递增、时钟回拨仍单调、见到更大的远端值后本地继续递增
- [x] 合并纯函数：不同字段都保留；同字段后写生效；重复应用不变；全排列乱序收敛；完成与改期并发；删除后旧修改不复活；未知实体按缺省建行
- [x] 附件：链接仅 http/https；图片类型与 10 MB 上限；同一文件只存一份；软删除
- [x] CLI 链路（`integration.rs`）：`todo add` → core 读取；core 创建 → `todo list --json`；完成 / 改期 / 逾期；`--stdin` 批量；后缀 ID 匹配；不存在 → 退出码 3；`schema_version = "7"`
- [x] `context today` 含 `today_todos` 与 `overdue_todo_count`
- [x] `todo import-once-tasks`：dry-run 无副作用；导入并归档；二次执行为空

实现：

- [x] domain：`Todo`、`TodoAttachment`、`Hlc`、`SyncOp` 与 id 前缀
- [x] storage：`SCHEMA_V9`、`with_tx`、版本上限保护、`todo_repo`、`attachment_repo`、`sync_repo`、`settings_repo`
- [x] storage：数据目录显式入口（MODIFIED-2），macOS 缺省路径不变
- [x] core：`todo_view`（纯函数）、`todo_service`、`sync_merge`（纯函数）、`blob_store`、`CoreError::Unavailable`
- [x] protocol：`SCHEMA_VERSION = "7"`
- [x] cli：`todo` 命令组（新文件 `todo_cmd.rs`）、`context today` 扩展
- [x] `bash scripts/check.sh rust` 通过；dev-log 记录

- [x] 验收遗留：远端逐字段容错、异常操作计数、乱序重放测试；标题支持位置参数并与 `--title` 互斥

## 切片 2：新界面（桌面）

- [x] Tauri command：按日视图、月汇总、待办与附件操作、设置读写
- [ ] 新外壳 `apps/desktop/src/next/`：设计令牌、待办页、日历页、设置页、经典界面开关
- [ ] 纯函数测试：日历网格、分组排序、备注里的链接识别
- [ ] 链接附件：粘贴识别、标题尽力抓取、域名兜底
- [ ] 桌面走查对照设计稿；`check.sh full` 通过

## 切片 3：同步服务与桌面同步

- [x] 测试清单：鉴权失败、幂等上传、分页拉取、空间隔离、哈希不符、超限；两库一服端到端（互见、并发改不同字段、离线后续传）
- [x] protocol：`sync` 线上类型与 `sync.protocol/v1`
- [x] storage：`sync-server` 特性下的服务端存储
- [x] `apps/sync-server`：`dashboard-sync` 可执行文件、配置文件、Dockerfile、自建说明
- [x] core：`sync_service::run_once`、游标、失败续传、不兼容时停止
- [x] cli：`sync run | status | config`
- [ ] 桌面：设置页填地址与令牌、同步状态、触发时机
- [ ] 部署到用户的华为云服务器并用真实数据验证（需要服务器信息）
- [x] AGENTS.md 红线 1 补充「服务端存储位于 storage 的 `sync-server` 特性下」

- [x] 本地后端验收：Rust 门禁、CLI 双库实跑、偏离记录及 dev-log

## 切片 4：安卓

- [x] 工具链：JDK 17（Homebrew `openjdk@17`）、Android SDK（`/opt/homebrew/share/android-commandlinetools`，platform 36、build-tools 36）、NDK 29.0.14206865、Rust 四个安卓目标
- [ ] `tauri android init`；`crate-type` 增 `staticlib` / `cdylib`；桌面专属代码加 `#[cfg(desktop)]`
- [ ] 数据目录取应用私有目录；网络权限；自签 keystore（不入库）
- [ ] 手机布局：底部导航、单列、点击区域、软键盘与安全区
- [ ] 从相册或相机选图
- [ ] 模拟器或实机走查：新增、完成、改期、离线新增后同步、与 Mac 互见

## 切片 5：AI 梳理

- [ ] 测试清单（假命令）：正常、非法 JSON、不符 Schema、超时、非零退出、输入超长
- [ ] core：`ai_extract` 适配器接口（消息列表 + 当前草稿 → 回复 + 新草稿）与 Antigravity CLI 实现；提示词与 JSON Schema
- [ ] 同步服务：`POST /v1/ai/extract-todos`；配置命令、模型、超时；不落盘输入输出
- [ ] 在服务器上安装并登录 `agy`，验证无工具运行与限权（需要服务器信息）
- [ ] 桌面本机退路
- [ ] 界面：桌面悬浮球与对话框、手机全屏对话；对话里的草稿清单可勾选、改日期、批量创建；支持追加修改
- [ ] 人工验证：含多件事与相对日期的文字

## 切片 6：图片附件

- [ ] 测试清单：两库一服下图片从 A 到 B；断点重试；哈希不符拒收
- [ ] core：图片入库、宽高读取、`blob_store` 上传下载队列
- [ ] 同步服务：`PUT` / `GET /v1/blobs/<sha256>`
- [ ] 界面：粘贴、拖入、选择文件；卡片内缩略展示与大图查看

## 切片 7：0.0.4 发行

- [ ] 版本号全线升为 0.0.4（`Cargo.toml`、`tauri.conf.json`、`package.json`、SDK、示例插件、`HOST_VERSION`）
- [ ] README、项目主页、`docs/releases/v0.0.4.md`、`docs/architecture.md`、AGENTS.md「当前状态」
- [ ] `check.sh full` 通过；打 `v0.0.4` 标签；是否提供安装包由用户决定
- [ ] proposal.md 标注「已完成」；`openspec/README.md` 索引更新

## 实施记录

### 2026-12-16 · 切片 1 遗留、切片 3 本地后端与切片 2 Rust 命令

- ADDED-10 补充容错。已知实体按字段跳过非法值和未知键，不写这些字段的时钟，原操作仍进入 `sync_ops`。未知实体类型、前缀不符、坏 HLC 或无有效 patch 对象时跳过整条，避免污染本机最大时钟。批次 `sync.apply` 只记 count、skipped_ops、skipped_fields、clock_warnings。重复的已入库操作不计数。本地写入仍严格校验。CLI 位置标题与 `--title`、`--stdin` 互斥。
- ADDED-11 与决策 4。离线缓存没有首选的 tiny_http，按不访问外部服务器的约束，用已锁定的 httparse 与标准库 TCP 实现 4 个阻塞工作线程。每连接一个请求，POST/PUT 要求 Content-Length，不接受分块请求。TLS、请求缓冲由代理承担。配置允许直接给摘要，或从 TOML / 环境变量接收原文后立即哈希。摘要全表常数时间比较。服务端独立库为 V1，ops 比设计表多存原始 created_at，避免删除、创建和更新时间在回放时被接收时间改写。原始单条 JSON 上限 64 KiB，批量 2 MiB，图片 10 MiB。图片沿用本地格式与尺寸校验，不完整解码。
- ADDED-12 与决策 6、10。每批确认、每页合并与游标分别在短事务中提交，断线不回滚已完成的页。全部文件就绪才记成功时间。协议不符直接返回错误，连 last_error 也不改。新增鉴权 HEAD 探测图片是否存在，避免重复传输。按需扫描未删除附件的去重哈希，补传或补下，暂不建持久队列。图片端点和跨端验证与切片 6 重合，本次按切片 3 明确范围实现，切片 6 整体未验收。
- 设计未定义换服和换令牌。客户端只有一套本地待办，改地址或令牌会重置游标、成功与错误状态、序号确认，下次向新空间重新上传本地操作，保留本地既有实体，不转发远端日志。不同身份应使用独立本地目录。同步状态属于传输进度，业务审计与快照在改配置、实际回放时触发，空轮询不追加活动。
- 010 已在切片 1 预留 CLI schema 7，本次补齐 sync，字段保持兼容。Tauri 仅新增 Rust 命令，设置指同步设置。桌面页面和自动触发、真实部署、AI 适配器与其它后续切片未做。未改客户端迁移、前端及版本。
- `CARGO_NET_OFFLINE=true bash scripts/check.sh rust` 通过，137 项通过、0 失败、0 忽略。沙箱内监听失败，改在沙箱外用 127.0.0.1 随机端口验证。另用构建出的服务与 CLI 在临时目录实跑摘要配置及两库互通，未连接外部服务。Docker、systemd、反代、Tunnel、交叉编译、图形界面及真实数据未验证。

### 2026-12-15 · 切片 1

- 范围按切片清单拆分。MODIFIED-1 同列 `todo` 与 `sync`，本片只交付协议 v7、`todo` 与今日上下文，`sync` 和网络传输留到切片 3。MODIFIED-2 增加 `open_in_dir` 与数据目录解析，现有桌面入口保持兼容，安卓传目录留到切片 4。
- ADDED-6 与切片 6 都提到图片入库和宽高。为使本片的 `attach-image` 能输出完整元数据，现已实现本机文件存取、格式及宽高读取。单张上限按 10 × 1024 × 1024 字节，按文件头识别四种格式，不做完整像素解码。只新增 `imagesize 0.14`，避免手写四套解析器。传输队列、服务端与界面仍留在后续切片。
- 设计未指定的口径。非逾期项的 `overdue_days` 为 0，月历按计划日统计完成和未完成，顺延单列。范围查询按计划日闭区间，可只给一端。批量创建使用 JSON 数组，整批原子写入。无实际状态变化时不追加日志。批量写入逐项审计，事务成功后统一刷新快照，避免回滚时文件包含未提交数据。为此抽出 Task 归档内部步骤，原公开归档调用顺序不变。
- `deleted` 为布尔值，删除时间取该操作的 UTC 时间。未知实体先按缺省值建行，待办尚无计划日时暂用最早已见操作的 UTC 日期，收到计划日字段后以其为准。创建和更新时间按已见操作的最早和最晚 UTC 时间计算，避免乱序回放产生不同时间戳。HLC 五位计数用尽时进位一毫秒。另建 `sync_ops(hlc)` 索引，避免每次生成本机 HLC 都扫描全部历史。
- `bash scripts/check.sh rust` 通过，122 项测试通过，0 失败、0 忽略。

- 2026-12-16 验收切片 1（Fable）：独立重跑 `check.sh rust` 通过（122 项）；临时库实测通过。遗留到切片 3：远端变更里的未知字段或非法值会让整批回放失败，需改为跳过并记录；`todo add` 标题改为支持位置参数。
- 2026-12-16 用户确认 AI 梳理改为对话形式（桌面悬浮球加对话框），spec ADDED-14 / ADDED-15 已相应改写；设计稿第三版方向为白底、简洁、少量插画。
