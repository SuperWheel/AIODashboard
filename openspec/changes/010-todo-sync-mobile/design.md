# Design 010: 按日待办 + 多端同步 + 安卓 + AI 梳理 + 新界面（0.0.4）

## 关键决策

### 决策 1：待办是独立实体，不改造 Task

- **选择**：新增 `todos` 表与 `todo_service`；Task（打卡）保持原样。
- **理由**：Task 的语义是「每天可重复计数的长期对象」，其目标、活动、归属都用区间表保存。待办是「某天的一件事」，状态只有做没做。强行合并会让两边的规则互相污染。
- **后果**：`once` 循环成为历史遗留，由 `todo import-once-tasks` 迁出；Task 的重做留给后续期次。

### 决策 2：逾期是派生值

- **选择**：只存 `planned_day` 与完成状态；逾期与顺延在读取时由纯函数计算。
- **理由**：不需要每天改写数据的后台进程；多端各自按本地日期计算，不产生同步冲突；改期只是改一个字段。
- **否决**：每天把未完成条目的日期推到今天——会丢失原计划日，且两台设备会各推一次。

### 决策 3：同步用「变更日志 + 按字段后写生效」

- **选择**：每次修改追加一条带 HLC 的字段级变更；合并时逐字段比较 HLC。
- **理由**：单用户、少量设备，冲突只会是「手机上勾完成，电脑上改备注」这类不同字段的并发，字段级合并即可无损保留。实现是纯函数，可被完整测试。
- **否决**：整行后写生效——上面的例子会丢一边的修改。
- **否决**：CRDT 库或第三方同步服务——引入的依赖与自建成本都高于需求。
- **后果**：日志只增不减，新设备首次同步要回放全部历史。个人规模可接受；压缩留待后续。

### 决策 4：同步服务不理解业务

- **选择**：服务端只做三件事：按序号存取变更、按哈希存取文件、代跑 AI 梳理。
- **理由**：之后把打卡、笔记纳入同步时服务端不用改，自建者不用跟着升级表结构；服务端的错误面最小。
- **后果**：服务端无法提供网页版或查询接口；需要时再加物化层。

### 决策 5：从第一片起就为同步设计表结构

- **选择**：SCHEMA_V9 一次建好 `todos`、`todo_attachments`、`sync_ops`、`sync_field_clock`、`app_settings`；待办核心从第一天起就写变更日志。
- **理由**：迁移只增不改（红线 7）。若先做不带日志的待办，开启同步时要给存量数据补造历史，补造的时间戳会在合并时压过真实修改。
- **后果**：切片 1 比单纯的增删改查大，但合并逻辑在此时落地并测试，后续切片只加传输。

### 决策 6：写入走事务

- **选择**：storage 提供 `with_tx(conn, |tx| …)`；待办与同步的所有多步写入都在其中完成。
- **理由**：审查发现 core 的多步写入没有事务。新代码不延续这个问题，「改行」与「记日志」必须同生共死。
- **后果**：存量 Task 用例暂不改造（不在本期范围，避免夹带重构）。

### 决策 7：HLC 与设备标识

- **选择**：`hlc = "{毫秒:013}:{计数:05}:{device_id}"`；本地生成时取 `max(系统时钟, 已见最大值)`，相同毫秒递增计数。`device_id = dev_<uuidv7>`，存于 `app_settings`。
- **理由**：字符串比较即先后比较；设备时钟落后或回拨不会让新修改输给旧修改；设备号保证全序。
- **后果**：时钟严重超前的设备会在一段时间内「总是赢」。合并时若远端毫秒数超前本地 24 小时以上，记录告警但仍接受。

### 决策 8：安卓用 Tauri 2，手机端是精简客户端

- **选择**：同一 `apps/desktop` 工程增加安卓目标；托盘、插件宿主、定时任务、文件对话框用 `#[cfg(desktop)]` 隔离。
- **理由**：Rust 核心、合并逻辑与界面全部复用，业务规则仍只有一份（红线 2）。
- **否决**：网页应用（PWA）——本地存储要另写一套，违背「Rust Core 是唯一业务核心」。作为安卓构建受阻时的退路保留。
- **后果**：手机端没有插件、CLI 与经典界面；前台同步，不做后台常驻。

### 决策 9：AI 通过命令行适配器接入，默认在服务器上运行

- **选择**：定义适配器接口「文字 + 今天 → 符合 Schema 的草稿」。本期唯一实现是 Antigravity CLI。手机与桌面请求同步服务；桌面可退回本机 `agy`。
- **理由**：CLI 是桌面或服务器程序，需要自己的登录与运行环境，无法装进安卓应用。放在服务器上，手机不存任何凭据，自建者用自己的账号登录。
- **安全**：`agy` 是带工具的 agent，而被梳理的文字来自聊天记录、网页等不可信来源。因此：
  - 以无工具、无文件访问的方式运行（会话级设置禁用工具，不传 `--dangerously-skip-permissions`）。
  - 空白临时目录、专用低权限用户、限时、限输入长度。
  - 输出只按 Schema 解析为数据；链接只接受 http/https。
- **后果**：每次梳理要冷启动一个进程，预计数秒到十几秒；受该 CLI 账号配额限制。以后加其他 CLI 或 HTTP 接口只需新增适配器。

### 决策 10：图片按内容寻址

- **选择**：图片以 SHA-256 命名存放，数据库只存哈希与元数据；同步时先传变更，再按需传文件。
- **理由**：重复文件只存一份；上传下载天然幂等、可断点重试；变更日志保持很小。
- **后果**：删除附件不立即删文件，本期不做垃圾回收。

### 决策 11：新界面与旧界面并存

- **选择**：新外壳（待办、日历、设置）为默认入口；旧 `App` 原样保留为「经典界面」，由本机设置切换，仅桌面。
- **理由**：用户要求本期只做两页，但旧数据与插件不应丢失入口；两套界面互不引用，样式不会互相污染。
- **后果**：旧界面在本期冻结，只修阻断性问题。

### 决策 12：数据目录由调用方决定

- **选择**：`dashboard-storage` 增加显式的数据目录入口；Tauri 在启动时传入系统应用数据目录，CLI 使用平台缺省目录或环境变量。
- **理由**：安卓没有 `HOME/Library`；这也是其他桌面平台的前置条件。
- **后果**：macOS 上的缺省路径不变，现有数据无需迁移。

## 数据模型（SCHEMA_V9，只增）

```text
todos(
  id PK, title, notes, planned_day, status('open'|'done'),
  completed_at, completed_day, sort_order REAL,
  created_at, updated_at, deleted_at
)  索引：planned_day；(status, planned_day)；completed_day

todo_attachments(
  id PK, todo_id, kind('link'|'image'), url, title,
  blob_sha256, mime, size_bytes, width, height,
  sort_order REAL, created_at, deleted_at
)  索引：todo_id

sync_ops(
  op_id PK, device_id, hlc, entity_type, entity_id, patch JSON,
  origin('local'|'remote'), server_seq INTEGER NULL, created_at
)  索引：(server_seq)；(origin, server_seq)；(entity_id)

sync_field_clock(entity_id, field, hlc, PRIMARY KEY(entity_id, field))

app_settings(key PK, value, updated_at)   仅本机：device_id、同步地址、令牌、游标、界面偏好
```

- 不设外键级联：附件与待办各自通过变更日志软删除，可乱序到达。
- 字段与 patch 键：
  - Todo：`title`、`notes`、`planned_day`、`completion`（`{status, completed_at, completed_day}`）、`sort_order`、`deleted`。
  - Attachment：`meta`（`{todo_id, kind, url, title, blob_sha256, mime, size_bytes, width, height}`）、`sort_order`、`deleted`。

服务端存储（独立数据库）：

```text
spaces(id PK, token_sha256 UNIQUE, created_at)
ops(space_id, seq INTEGER, op_id, device_id, hlc, entity_type, entity_id, patch, received_at,
    PRIMARY KEY(space_id, seq), UNIQUE(space_id, op_id))
blobs(space_id, sha256, size_bytes, mime, created_at, PRIMARY KEY(space_id, sha256))
```

## 模块落位

| 位置 | 内容 |
|---|---|
| `dashboard-domain` | `Todo`、`TodoAttachment`、`Hlc`、`SyncOp`；纯数据，无 IO |
| `dashboard-storage` | `SCHEMA_V9`、`todo_repo`、`attachment_repo`、`sync_repo`、`settings_repo`、`with_tx`、版本上限保护；`sync-server` 特性下的服务端存储 |
| `dashboard-core` | `todo_service`、`todo_view`（逾期、分组、月汇总，纯函数）、`sync_merge`（纯函数）、`sync_service`（传输）、`ai_extract`（适配器）、`blob_store` |
| `dashboard-protocol` | `SCHEMA_VERSION = "7"`；`sync` 模块放线上类型与 `sync.protocol/v1` 常量 |
| `apps/cli` | `todo`、`sync` 命令组，新文件 `todo_cmd.rs`、`sync_cmd.rs`，不再往 `main.rs` 堆 |
| `apps/sync-server` | `dashboard-sync` 可执行文件（HTTP 层），业务与存储调用上面的 crate |
| `apps/desktop` | Tauri command 包装；新外壳在 `src/next/`，旧界面不动 |

## 红线核对

| 红线 | 核对 |
|---|---|
| 1 SQL 只在 storage | 新增 SQL 全部在 `dashboard-storage`（含服务端存储，置于 `sync-server` 特性下）。事务入口 `with_tx` 也在 storage |
| 2 业务只在 core | 逾期、分组、合并规则都是 core 纯函数；Tauri、CLI、同步服务的 HTTP 层只做转换 |
| 3 前端不碰数据库 | 新外壳只通过 Tauri command 取数 |
| 4 变更留痕并刷新快照 | 本地待办操作逐条写 activity log；远端合并每批写一条 `sync.apply` 汇总（actor = system），不逐条记 |
| 5 Domain 零基础设施依赖 | 新类型只依赖 serde、chrono、uuid |
| 6 时间与日期边界 | 存 UTC；`planned_day`、`completed_day` 是逻辑日；「今天」只取 `local_today` |
| 7 迁移只增不改 | 只新增 V9；不触碰 V1–V8 |
| 8 AI 协议是公共接口 | schema 升 7，dev-log 记迁移说明；既有字段不变 |
| 9 库代码禁 unwrap/expect | 新代码遵守；错误统一 `CoreError`，新增 `Unavailable`（网络、外部命令）并映射退出码 1 |

## 风险

- **同步正确性**是本期最高风险：靠纯函数合并 + 乱序、重复、并发的属性式测试兜底，再加两库一服的端到端测试。
- **`agy` 无界面登录**若在服务器上走不通，退路是只在桌面本机调用，手机端的梳理入口暂时隐藏。
- **安卓交叉编译**若受阻，退路见决策 8。
- **令牌明文**存于应用私有目录；服务必须走 HTTPS，说明文档里写明。
