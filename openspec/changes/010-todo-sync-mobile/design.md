# Design 010: 按日待办 + 多端同步 + 安卓 + AI 梳理 + 新界面（0.0.4）

> 2026-12-27：时间模型、「日程为独立实体」和接口清单中的时间部分已由 [012](../012-todo-schedule-unified/proposal.md) 取代。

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

### 决策 13：时间是一个带类型的可选值

- **选择**：`time = {kind: at | before | period, value}`，存两列 `time_kind`、`time_value`，同步时作为一个字段。
- **理由**：设计里三种写法都有。时间与日期分开存，改期不用动时间，也不涉及时区。子任务与父任务比较先后时，先比日期，再比钟点；时段按结束时刻（12:00、18:00、24:00）比较。
- **否决**：存 UTC 时间点——「上午」无法表达，换时区后会跑到别的日期。
- **否决**：自由文本——无法排序，也无法校验 AI 的输出。

### 决策 14：子任务复用 Todo，父子约束在读取时判定

- **选择**：`todos` 加 `parent_id`。本地写入时严格校验；合并时不校验，读取时用一条规则判定是否生效。
- **理由**：字段级后写生效无法保证跨行约束。甲把 X 放到 Y 下，乙同时把 Y 放到 Z 下，两边各自合法，合并后就是两级。只查一层的判定规则对任何到达顺序给出同样的结果，也不需要回写修复。
- **否决**：单独的子任务实体——备注、附件、完成、同步都要再写一遍。
- **否决**：合并时自动修正 `parent_id`——两台设备会各写一次修正，产生新的冲突。

### 决策 14b：子任务的日期可以为空，表示跟随

- **选择**：`todos` 加 `day_inherited` 标记；同步时 `planned_day = null` 表示跟随父任务。
- **理由**：跟随要在读取时推出，否则父任务改期要给每个子任务写一条变更，两台设备并发时会错位。V9 的 `planned_day` 列不可为空，重建表的风险大于加一个标记列。
- **后果**：父任务改期仍要给「有自己日期」的子任务各写一条，用户要求它们一起移动。

### 决策 15：删除派生、完成写入

- **选择**：删父任务只写一条变更，子任务的可见性由父任务推出。完成父任务则给每个未完成的子任务各写一条变更。
- **理由**：删除要能整组还原，派生最简单，别的设备同时加的子任务也不会漏在外面。完成要保留每条子任务自己的完成时间，所以落到各行；用相同的 `completed_at` 认出一起完成的那些，不加新字段。

### 决策 16：热力图按完成日实时统计

- **选择**：读取时按 `completed_day` 统计，不建汇总表。
- **理由**：个人规模下数据量小；汇总表要处理同步乱序、取消完成与删除，出错面更大。

## 接口清单（供前端接线）

约定：命令参数用 camelCase，返回字段用 snake_case；出错时 reject 一个中文字符串。日期为本地 `YYYY-MM-DD`，时间戳为 UTC RFC3339。

### 类型

```ts
type TodoTime =
  | { kind: "at"; value: string }       // "20:00"
  | { kind: "before"; value: string }   // "15:00" → 界面写「15:00 前」
  | { kind: "period"; value: "morning" | "afternoon" | "evening" };

interface Todo {
  id: string; title: string; notes: string;
  planned_day: string;                  // 生效日期；跟随父任务的子任务返回父任务的日期
  day_inherited: boolean;               // 新增；true = 子任务没有自己的日期
  time: TodoTime | null;                // 新增
  parent_id: string | null;             // 新增
  status: "open" | "done";
  completed_at: string | null; completed_day: string | null;
  sort_order: number;
  created_at: string; updated_at: string; deleted_at: string | null;
}

interface TodoView extends Todo {        // time 为生效时间
  time_inherited: boolean;              // 新增；true = 时间来自父任务，或（父任务自己没写时）来自最晚的子任务
  is_overdue: boolean; overdue_days: number; carried_forward: boolean;
  children: TodoView[];                 // 新增；已排好序；子任务自己的 children 恒为 []
  child_done_count: number;             // 新增
  child_total_count: number;            // 新增
  link_count: number;                   // 新增
  image_count: number;                  // 新增
}

interface DayAgenda {
  day: string;
  planned: TodoView[]; carried: TodoView[]; completed_earlier: TodoView[];  // 只含顶层
  child_due: TodoView[];                // 新增：父任务还没到日子、但有子任务落在当天；要显示，已计入徽标
  done_count: number;                   // 新增：徽标分子
  total_count: number;                  // 新增：徽标分母
}

interface TodoDetail extends TodoView { attachments: TodoAttachment[] }

interface TodoHeatmap {
  from: string;                         // 周一
  to: string;                           // 今天
  days: { day: string; done_count: number }[];  // 逐日连续，按 7 个一列排即可
  total_done: number; streak_days: number;
}
```

### Tauri 命令

| 命令 | 参数 | 返回 | 变化 |
|---|---|---|---|
| `todo_day_agenda` | `{ day }` | `DayAgenda` | 返回增加字段；只含顶层 |
| `todo_heatmap` | `{ weeks?: number }` | `TodoHeatmap` | **新增**，缺省 20 |
| `todo_month_summary` | `{ month }` | `DayCounts[]` | 只数顶层 |
| `todo_show` | `{ id }` | `TodoDetail` | 返回增加字段 |
| `todo_create` | `{ params: { title, notes?, plannedDay?, links?, time?, parentId? } }` | `Todo` | 增 `time`、`parentId`；子任务不给 `plannedDay` 即跟随父任务 |
| `todo_create_batch` | `{ items: 同上[] }` | `Todo[]` | 同上 |
| `todo_set_time` | `{ id, time: TodoTime \| null }` | `Todo` | **新增**，`null` 清除 |
| `todo_set_parent` | `{ id, parentId: string \| null }` | `Todo` | **新增**，`null` 提成顶层 |
| `todo_set_done` | `{ id, done }` | `Todo` | 会连带改子任务或父任务，之后请重新取当日视图 |
| `todo_move` | `{ id, day: string \| null }` | `Todo` | 父任务改期会连带子任务；`null` 只对子任务有效，表示恢复跟随；子任务晚于父任务时报错 |
| `todo_set_deleted` | `{ id, deleted }` | `Todo` | 父任务已删除时恢复子任务报错 |
| `todo_attach_image` | `{ id, file, title? }` | `TodoAttachment` | 增 `title` |
| `todo_edit`、`todo_attach_link`、`todo_detach`、`todo_reorder_attachment`、`todo_read_image`、`sync_*` | 不变 | 不变 | — |

写操作只返回被操作的那一行（`Todo`，`time` 是它自己写的时间）；界面应在成功后重新取 `todo_day_agenda`。

总览「今天」卡片的顺序：`carried`、`planned`、`child_due`、`completed_earlier` 依次拼接，再把已完成的稳定地移到后面。
`child_due` 里的父任务可能自己没勾选、却已算完成（今天到期的子任务都做完了），卡片仍按父任务自己的状态画。

### CLI

| 命令 | 变化 |
|---|---|
| `todo add` | 增 `--at HH:MM` \| `--before HH:MM` \| `--period morning\|afternoon\|evening`（互斥）、`--parent <ID>`；`--stdin` 每项增 `time`、`parent_id` |
| `todo edit` | 增同样三个时间参数与 `--no-time`；`--parent <ID>` \| `--no-parent` |
| `todo move` | `--day <日期>` \| `--follow-parent` |
| `todo list` / `show` | 文本输出带时间、缩进的子任务；`--json` 按上面的类型 |
| `todo heatmap [--weeks 20]` | **新增** |
| `todo attach-image` | 增 `--title` |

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

SCHEMA_V10（只加列与索引，V9 不动）：

```text
ALTER TABLE todos ADD COLUMN time_kind  TEXT CHECK(time_kind IN ('at','before','period'))
ALTER TABLE todos ADD COLUMN time_value TEXT
ALTER TABLE todos ADD COLUMN parent_id  TEXT
ALTER TABLE todos ADD COLUMN day_inherited INTEGER NOT NULL DEFAULT 0 CHECK(day_inherited IN (0,1))
CREATE INDEX idx_todos_parent ON todos(parent_id)
```

存量行前三列均为空、`day_inherited = 0`，即「无时间的顶层待办」。加列与 `user_version = 10` 在同一事务内。
patch 新键：`time`（`{kind, value}` 或 null）、`parent_id`（字符串或 null）。创建时只在有值时写入。`planned_day` 允许 null（跟随父任务）。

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
