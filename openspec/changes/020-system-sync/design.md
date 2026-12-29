# Design 020: 和手机的日历、闹钟、待办同步

> 依据见 [调研报告](../../../docs/research/2026-12-29-android-system-sync.md)。按 [proposal.md](proposal.md) 的推荐写，用户改了决定再改这里。

## 关键决策

### 决策 1：应用内的连接器层，按 MCP 工具格式登记

- **选择**：`dashboard-core` 里一份连接器登记，设置页、助手、命令行都从它生成。工具的字段名用 MCP 的 `name`、`title`、`description`、`inputSchema`、`annotations`。
- **理由**：
  - 自动同步由数据变化触发。手动改的、别的设备同步来的，都不经过助手。
  - 引擎只有 `query`、`propose` 两个工具，写入都走确认卡片，这个保证不用重做。
- **否决：手机上跑 MCP 服务**。引擎现在禁止联网、开端口、开子进程，要逐项放开；本机端口别的应用也能连；上游 MCP 工具由模型直接调用，会绕过确认。
- **否决：只加进动作清单**。拿不到平台能力，也管不到手动和远端的变更。
- **后果**：以后接云端 MCP，由 Rust 主进程当客户端，把对方的工具转成同一种登记。对方自称「只读」不可信，没核对过的一律按写入处理，要确认。

### 决策 2：core 定义平台接口，桌面端的 Rust 层实现

- **选择**：core 里定义 trait `SystemBridge`，方法只收发纯数据。安卓上由 `src-tauri` 调 Kotlin 实现；电脑和命令行没有实现，返回「只在手机上可用」；测试用内存里的假系统。
- **理由**：core 不依赖 Tauri，规则能在 Mac 上全部测完。Kotlin 只读写系统，不做判断。
- **后果**：动作清单的查询函数现在只收数据库连接，要加一个可选的 `SystemBridge` 参数。和 021 改的是同一批文件，等 021 合并后再动。

### 决策 3：系统日程不入库，看哪天读哪天

- **选择**：按日期范围查系统的 `Instances`，只在内存里留当前页面的内容。
- **理由**：
  - 重复、例外、时区都由系统算好，AIOlist 不用实现一套完整的规则。
  - 不入库就不会上传、不会进备份和日志，也没有「缓存过期」的问题。
  - 第 1 片因此不用改数据库。
- **否决：导入成待办**。会上传服务端、计入统计、显示逾期；复杂的重复规则存不下。
- **否决：存一张本机副本表**。多一份隐私数据，只换来搜索。以后确有需要再加。
- **后果**：系统日程搜不到，电脑上也看不到。

### 决策 4：待同步的登记在 `sync_merge::apply` 里

- **选择**：`apply` 保存待办之后，同一事务里往 `system_sync_queue` 写一行，只记「这条要重新算」。提交后由执行器处理。
- **理由**：已核对，本机修改（`local_change`）和远端同步（`apply_remote_page`）都经过这一处。挂在界面命令上会漏掉远端变更，挂在留痕或快照刷新上语义不对。
- **后果**：没开启写出时不登记，开关打开时用首次清单补齐。
- **后果**：子任务的变化不影响父任务的条目，不登记。

### 决策 5：队列只记哪条变了，执行时现算

执行器处理一条的步骤：

1. 读待办当前内容，换算成「系统里应该是什么样」。
2. 和基准相同，删掉队列行，结束。
3. 按编号读系统里那条，核对日历和标记（决策 7）。
4. 按字段合并（决策 8），写系统。
5. **读回系统实际保存的内容**，和关联状态一起存为新基准。
6. 队列行的版本号没变就删掉；变了说明期间又改过，再来一遍。

- **理由**：改十次只写一次；重复执行没有副作用。系统或云端会改写部分内容（补默认值、改时区），以读回的为准，才不会来回触发。
- **后果**：同一时间只有一个执行器，用一把锁。

### 决策 6：新建时先存关联，再写系统

- **选择**：先存一行状态为 `creating` 的关联，把关联编号写进条目标记，再写系统。启动时发现 `creating`，先在目标日历里按标记找，找到就认领，找不到才重写。
- **理由**：写完系统、还没存编号时被杀掉，是重复条目最常见的来源。

### 决策 7：身份以本机对应表为准，标记用来核对和找回

- **选择**：标记写在 `CUSTOM_APP_PACKAGE` 和 `CUSTOM_APP_URI`，后者是应用内地址加待办编号和关联编号，不含标题。改和删之前，编号、日历、标记三样都要对上。
- **理由**：普通应用写不了扩展属性和同步列。清空日历存储后编号会从头开始，只看编号可能改到别人的日程。
- **否决：用 `UID_2445`**。日历服务拿它认日程，有应用占用后引发了同步问题。
- **否决：自称同步适配器**（`CALLER_IS_SYNCADAPTER`）。源码没有拦，但会跳过云端上传和软删除，改动传不到云端，也可能弄乱别人账号的数据。**代码里不允许出现。**
- **后果**：标记经云端一圈是否还在，要真机测（T-0）。不在时改为核对编号、日历和内容，见 spec ADDED-10。

### 决策 8：三方比对，逐字段合并

| 本机 | 系统 | 处理 |
|---|---|---|
| 没变 | 没变 | 不动 |
| 变了 | 没变 | 写系统 |
| 没变 | 变了 | 写待办 |
| 变了 | 变成一样 | 只更新基准 |
| 变了 | 变成不同 | 听 AIOlist 的，系统的值存进冲突记录（A10） |

- 字段分四组：标题、时间（起止和全天一起）、地点、重复。一组整个替换，不会拼出谁也没选过的时间。
- **否决：谁改得晚听谁的**。系统日历不提供修改时间。

### 决策 9：读不到不等于被删

| 看到的 | 判断 |
|---|---|
| 没有权限、查询出错 | 不可用，停下 |
| 日历或账号不在 | 日历失联，停下，请用户重选 |
| 整个日历 0 条，而本机有关联 | 疑似空白通行证，停下 |
| 这条的 `DELETED=1`，其他条目正常 | 删了 |
| 这条查不到，其他条目正常 | 记为疑似，下一次比对仍查不到才算删了 |
| 同一日历一次有 3 条以上属于「删了」 | 停下，问用户 |

- 按编号查 `Events`，不用 `Instances`。后者只包含正在显示的日历和一段日期。
- **后果**：用户一次清掉很多写出的条目时，会多问一句。

### 决策 10：三个开关分开

- 显示系统日程、写进系统日历、让助手看系统日程，各自独立，默认都关。
- 设置存 `app_settings`，只在本机，不同步。两台手机各自决定（A12）。
- 另一台已在写的判断：目标日历里有带标记、本机没有关联的条目，且对应的待办本机也有。

### 决策 11：两台手机时，靠标记避免显示两份

- B 手机从云端日历读到 A 手机写的条目，标记里有待办编号。B 本机有这条待办时只显示待办；还没同步到时先按系统日程显示，**不新建待办**。
- 标记丢了时，标题和起止完全相同的只合并显示，不改任何数据。

### 决策 12：重复日程的写法

- 重复的条目用 `DURATION`，不写 `DTEND`；不重复的反过来。三星和华为上有用结束时间写重复日程失败的报告。
- 每月 29、30 日不用 `BYSETPOS`。安卓的展开器只在「按周几」的每月规则里认它，否则忽略，会在一个月里出现两次。
- 022 的三个字段是换算的输入。022 没合并前不写这一部分。

## 数据模型

第 1 片只用 `app_settings`，新增这些键：`connector.calendar.show`、`connector.calendar.calendars`（编号、账号类型、账号名、名称）、`connector.calendar.assistant`、`connector.permission_asked`。

第 2 片加 SCHEMA_V19，三张表都只在本机，不进多设备同步：

```sql
CREATE TABLE system_calendar_links (
  id            TEXT PRIMARY KEY,                       -- scl_…
  todo_id       TEXT NOT NULL,
  origin        TEXT NOT NULL CHECK(origin IN ('aiolist','system')),  -- 谁先有的；system 的永远不删
  calendar_id   INTEGER NOT NULL,
  calendar_key  TEXT NOT NULL,                          -- 账号类型 + 账号名 + 日历名的散列，核对用
  event_id      INTEGER,                                -- creating 时为空
  baseline      TEXT,                                   -- 上次一致的内容，JSON
  state         TEXT NOT NULL CHECK(state IN
                ('creating','linked','suspect_missing','removed_by_user','needs_check','archived')),
  note          TEXT,                                   -- 规则不同、缺 2 月等，固定代码，不含内容
  updated_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_scl_todo  ON system_calendar_links(todo_id);
CREATE UNIQUE INDEX idx_scl_event ON system_calendar_links(calendar_id, event_id) WHERE event_id IS NOT NULL;

CREATE TABLE system_sync_queue (
  todo_id      TEXT PRIMARY KEY,
  generation   INTEGER NOT NULL DEFAULT 1,
  attempts     INTEGER NOT NULL DEFAULT 0,
  next_try_at  TEXT,
  last_error   TEXT                                     -- 固定代码
);

CREATE TABLE system_sync_conflicts (
  id           TEXT PRIMARY KEY,
  link_id      TEXT NOT NULL,
  field        TEXT NOT NULL CHECK(field IN ('title','time','location','repeat')),
  system_value TEXT NOT NULL,                           -- 30 天后清掉
  created_at   TEXT NOT NULL
);
```

- 待办删除后关联保留到系统条目删掉为止，所以不加外键。
- 「清空数据」要一起清这三张表，并先问是否清除写出的条目。

## 六层各做什么

| 层 | 第 1 片 | 第 2–4 片 |
|---|---|---|
| domain | `SystemCalendar`、`SystemEvent`、`ConnectorState` | `SystemCalendarLink`、换算后的条目 |
| storage | 只用 `settings_repo` | V19、`system_link_repo` |
| core | `connectors/`：登记、`SystemBridge`、日期换算、隐私开关 | 换算、合并、队列执行、删除判断、首次清单 |
| protocol / CLI | `connector list`、`connector show`；协议加一 | `connector links` |
| Tauri | `connector_list`、`connector_set`、`system_calendar_calendars`、`system_calendar_range` | `system_calendar_preview`、`_enable`、`_disable`、`_to_todo`、`_resolve` |
| 前端 | 「系统连接」页、选日历、日历页显示 | 首次清单、冲突提示、转成待办、闹钟按钮 |

安卓原生（新文件 `SystemCalendar.kt`，由 `AioMobilePlugin` 注册）：

- 第 1 片：权限状态和申请、列日历、按范围读 `Instances`、前台时监听变化并通知前端、打开某条日程。只声明 `READ_CALENDAR`。
- 第 2–4 片：按编号读一批、按标记查找、新建、修改、删除，每次返回影响行数；加声明 `WRITE_CALENDAR`。每个修改和删除都要求调用方传来预期的日历和标记，**在 Kotlin 里再核对一遍**，对不上返回 0 行。
- 第 5 片：打开系统时钟、读下一次闹钟、通知和定时、开机后重新登记。
- 报错只回固定代码，不带日程内容和账号名。

## 红线核对

| 红线 | 核对 |
|---|---|
| 1 SQL 只在 storage | 三张表的读写在 `system_link_repo`。Kotlin 查的是系统的日历接口，不是本应用的数据库 |
| 2 业务只在 core | 换算、合并、删除判断都在 core；Kotlin 和 Tauri 只传数据，Kotlin 的核对是第二道保险 |
| 3 前端不碰数据库 | 只调用 Tauri command |
| 4 变更留痕并刷新快照 | 从系统来的修改走 `todo_service` 现有入口，来源用已有的 `system`。写系统的留痕只记条数 |
| 5 domain 零依赖 | 新类型只依赖 serde |
| 6 时间边界 | 「今天及以后」用 `context_service::local_today_range`。全天和 UTC 的换算只在 core 一处 |
| 7 迁移只增不改 | 只新增 V19 |
| 8 AI 协议 | 只增加，升到 18，说明见下 |
| 9 库代码禁 unwrap/expect | 遵守 |

## 协议迁移说明（17 → 18，合并时写进 dev-log）

- 新增命令 `connector list`、`connector show`（第 2 片加 `connector links`），新增动作 `connector.list`、`system_calendar.agenda`。
- 已有命令、字段、退出码都不变。
- 第 1 片单独发布就升一次；后面的片同一版发布时不再升，跨版发布时各升一次。

## 代定事项

| 事项 | 决定 | 理由 |
|---|---|---|
| 备注写不写进系统 | 不写 | 可能是私人内容，会随账号上云 |
| 只有开始钟点的放多长 | 30 分钟 | 太短在日历里看不清 |
| 上午、下午、晚上 | 写成全天 | 编一个钟点会让人误以为定了时间 |
| 重复待办完成一次 | 系统里不变 | 改单次要建例外，不同账号处理不一致 |
| 过去多久的不再跟踪 | 结束后 30 天 | Google 日历会清掉一年以前的，早点放手更安全 |
| 换时区 | 未来的条目重写，钟点不变 | 待办存的是钟面时间 |

## 风险

| 风险 | 怎么防 |
|---|---|
| 误删用户的日程 | 只删 `origin = aiolist` 且三样对得上的；Kotlin 再核对一遍；带参与人的不动 |
| 手机返回空数据，待办成批丢失 | 决策 9；系统里删除永远不删待办 |
| 重复条目 | 决策 6；首次清单查重；同一日历只让一台写 |
| 来回触发 | 决策 5 的读回基准；测试直接数写入次数 |
| 写进工作账号被同事看到 | 用户自己选日历，写明账号名 |
| 日程里藏着给助手的指令 | 按不可信内容处理，写入仍要用户确认 |
| 和 021、022 改同一批文件 | 两个都合并后再开工 |
