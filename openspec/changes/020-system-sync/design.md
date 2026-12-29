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
- **理由**：不用特殊身份写不了扩展属性和同步列。清空日历存储后编号会从头开始，只看编号可能改到别人的日程。
- **否决：用 `UID_2445`**。日历服务拿它认日程，有应用占用后引发了同步问题。
- **否决：用同步适配器的身份**（`CALLER_IS_SYNCADAPTER`）**写日程**。源码没有拦，但会跳过云端上传和软删除，改动传不到云端，也可能弄乱别人账号的数据。只有决策 13 的一处例外。
- **后果**：标记经云端一圈是否还在，要真机测（T-0）。不在时改为核对编号、日历和内容，见 spec ADDED-10。

### 决策 8：三方比对，逐字段合并

| 本机 | 系统 | 处理 |
|---|---|---|
| 没变 | 没变 | 不动 |
| 变了 | 没变 | 写系统 |
| 没变 | 变了 | 写待办 |
| 变了 | 变成一样 | 只更新基准 |
| 变了 | 变成不同 | 听 AIOlist 的，系统的值存进冲突记录（A10） |

- 字段分五组：标题、时间（起止和全天一起）、地点、重复、提醒（提前量和闹钟提醒一起）。一组整个替换，不会拼出谁也没选过的时间。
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
- 判定为「删了」之后，待办走 `todo_service` 的删除入口，是可恢复的删除，来源写「系统日历」。
- **后果**：在系统里删掉后，最快要等第二次比对，AIOlist 里才消失。两次比对至少隔 10 秒，应用在前台时自动做第二次。
- **后果**：用户一次清掉 3 条以上写出的条目时，会多问一句。

### 决策 10：三个开关分开

- 显示系统日程、写进系统日历、让助手看系统日程，各自独立，默认都关。
- 设置存 `app_settings`，只在本机，不同步。两台手机各自打开，打开后互相配合（决策 19）。

### 决策 11：两台手机时，靠标记避免显示两份

- B 手机从云端日历读到 A 手机写的条目，标记里有待办编号。B 本机有这条待办时只显示待办；还没同步到时先按系统日程显示，**不新建待办**。
- 标记丢了时，标题和起止完全相同且只有一条的，认领它（决策 19）；有多条的只合并显示，不改数据。

### 决策 12：重复日程的写法

- 重复的条目用 `DURATION`，不写 `DTEND`；不重复的反过来。三星和华为上有用结束时间写重复日程失败的报告。
- 每月 29、30 日不用 `BYSETPOS`。安卓的展开器只在「按周几」的每月规则里认它，否则忽略，会在一个月里出现两次。
- 022 的三个字段是换算的输入。022 没合并前不写这一部分。

### 决策 13：闹钟提醒写进小米日历的扩展属性

- **选择**：写三样。
  1. 日程本身，普通方式。
  2. 一条 `METHOD_ALERT` 提醒，普通方式。
  3. 开了闹钟提醒时，日程的扩展属性 `agenda_info` 里把 `need_alarm` 设为 `true`，并把日程的 `HAS_EXTENDED_PROPERTIES` 设为 1。
- **理由**：小米日历的「闹钟提醒」开关读的是第 3 样，只写 `HAS_ALARM` 没有用。安卓原版日历只处理 `METHOD_ALERT`，写 `METHOD_ALARM` 在别的手机上可能连普通提醒都没有。
- **后果**：扩展属性只有带同步适配器参数才能写，这是唯一的例外。限制：
  - 只写 `ExtendedProperties` 这一张表里 `agenda_info` 这一项，日程、提醒、删除都不用这个身份。
  - 只写 `origin = aiolist` 且三样身份都对得上的日程。
  - 账号参数取自日程所在的日历。原来有别的键就保留，只改 `need_alarm`。
  - 全部收在 Kotlin 的一个函数里，测试检查别处没有出现这个参数。
- **后果**：这样写不会触发云端上传，换手机后闹钟提醒可能没有。账号同步也可能把它去掉，所以每次比对时核对，缺了补一次。
- **后果**：这是小米没有公开的格式，系统升级后可能失效。失效时退回普通提醒，并在待办上写明。

### 决策 14：能交给系统的交给系统，其余 AIOlist 弹

- **选择**：core 逐条算出由谁弹。系统日历里的提醒已写好、读回一致、日历可见，归系统；否则归 AIOlist。
- **选择**：core 给出未来 30 天内、最多 100 个归 AIOlist 的提醒，Kotlin 按这份清单登记系统定时器，到点由接收器直接发通知，不启动应用界面。每次数据变化后整份重算，和上次比，只增减有变化的。
- **理由**：用户指定，接上系统日历由系统弹，没接上由 AIOlist 弹。规则只在 core 一处，Kotlin 不做判断。
- **后果**：清单存在应用私有目录，含标题，不进日志和同步。
- **后果**：手机重启、改时间、换时区、应用升级会清掉或打乱定时器，收到这些系统通知后按清单重新登记。30 天没打开应用，后面的提醒会断，所以登记最后一个时顺带提醒用户打开一次。
- **后果**：国产系统可能拦截没有「自启动」的应用，用户强行停止后也不会弹。「系统连接」页写明怎么设置。
- **后果**：两台手机登同一个账号时，两台都会弹（A17）。

### 决策 15：提前勾掉的那次，只去掉那次的提醒

- **选择**：不重复的，直接删掉我们写的提醒。重复的，用系统的「只改这一次」（`CONTENT_EXCEPTION_URI`）给那次建一条例外，标题和时间照旧，再删掉例外上的提醒。取消完成时把提醒加回例外上。
- **理由**：用户要求完成后不改系统里的内容，但系统日历不知道已经做完，不处理就会照样响。源码确认建例外时会把提醒一起复制过去，可以单独删。
- **否决：用 `EXDATE` 排除那次**。那次会从系统日历里消失。
- **后果**：例外是单独一条日程，和主条目记在同一个关联的基准里。比对时认得是自己建的，不当成「用户单独改了某一次」。
- **后果**：改期或改重复规则后，旧例外要一起清掉。
- **后果**：不同账号对例外的处理可能不同，放进 T-0 测。不行就保持那次会响，在界面写明，不改用 `EXDATE`。

### 决策 16：默认日历怎么找

- **选择**：在能写入、正在显示的日历里，取 `IS_PRIMARY` 为 1 的。刚好一个就用它，否则请用户选一次。
- **理由**：安卓没有「默认日历是哪个」的统一接口。`IS_PRIMARY` 按账号算，登了两个账号就可能有两个。系统日历 App 里用户设的默认账号，是否读得到要看 T-0。
- **后果**：只登一个账号的手机不用选。

### 决策 17：日程和待办的划分用 023 的，本包只换算

- **选择**：第 1 片用单独的类型 `SystemEvent` 显示系统日程，不进待办表，也不和 023 的日程混在一起。第 2 片起按 023 的类型字段换算。
- **理由**：划分影响首页、统计、助手和多设备同步，由 023 统一改。023 用同一张表加类型字段，所以关联表的 `entity_type` 不用加「日程」。
- **后果**：本包各片都排在 023 之后。日程没有完成动作，决策 15 只用在待办上。
- **后果**：第 4 片只做「转成待办」。转过来以后要变成日程，用 023 的换类型。

### 决策 18：删除原有日程只能由用户当场确认触发

- **选择**：删 `origin = system` 的日程，或没有关联的系统日程，走单独的方法，必须带上确认时看到的编号、日历、标题、时间。队列执行器不能调用它。
- **理由**：用户要求不管谁写的都跟着删。系统日历没有回收站，删除会传到同账号的其他设备，所以自动流程一律不能碰，只有当场点的才执行。
- **后果**：在别的设备上删的，本机显示「待确认删除」，点了才删。
- **后果**：只删一次用状态为「已取消」的例外，删整个系列才删主条目。

### 决策 19：两台手机共写，用同步服务器的顺序定谁新建

- **选择**：待办和特殊日各加一种按日历区分的合并键 `calendar_owner:<日历散列>`，值是设备编号，写法和现有的 `occurrence:<日期>` 一样。要新建的手机先写这条登记并同步，再看 `sync_ops` 里这个键 `server_seq` 最小的是谁，是自己才新建。
- **理由**：两台手机的时钟不可靠，`server_seq` 是服务器给的唯一先后顺序，两台看到的结果一定相同。修改和删除不用分工，两台算出来的内容一样，重复写没有影响。
- **否决：只让一台写**。用户要求两台都能同步。
- **否决：靠标记查重**。账号同步要几分钟到几小时，这段时间里另一台看不到，会再建一条。
- **后果**：连着同步服务时，新建要先同步一次；离线时排队，联网后再写。没有配置同步服务的直接写。
- **后果**：24 小时没写成时，另一台写一条新登记接手，取接手登记里 `server_seq` 最小的。
- **后果**：旧内容迟到会被误认成用户修改，所以基准旁边保留最近 10 个写过的值，10 分钟内读到其中之一就忽略。
- **后果**：日历散列会到同步服务器，不含账号名。不同品牌手机对同一账号的命名可能不同，散列就对不上，会各写一条，再由「出现两条留一条」收尾。

### 决策 20：生日的提醒可以写成负的提前量

- **选择**：全天日程的提醒从当天 0 点往前算。「提前 3 天 09:00」写 3780 分钟，「当天 09:00」写 −540 分钟。
- **理由**：安卓源码按「开始时间减去分钟数」计算，负数能得到当天 0 点以后的时刻。−1 有「用默认值」的特殊含义，要避开，写成 0。
- **后果**：文档没有写明可以用负数，小米日历是否认要看 T-0。不认时，生日改写成当天 09:00 的 30 分钟日程，所有提醒从 09:00 往前算。

## 数据模型

第 1 片只用 `app_settings`，新增这些键：`connector.calendar.show`、`connector.calendar.calendars`（编号、账号类型、账号名、名称）、`connector.calendar.assistant`、`connector.permission_asked`。

第 2 片加 SCHEMA_V20。`todos` 的新列随多设备同步，三张表只在本机。升级时按 016 的办法，从 `sync_ops` 补读旧版本跳过的 `remind_alarm`。

```sql
ALTER TABLE todos ADD COLUMN remind_alarm INTEGER NOT NULL DEFAULT 0 CHECK(remind_alarm IN (0,1));

CREATE TABLE system_calendar_links (
  id            TEXT PRIMARY KEY,                       -- scl_…
  entity_type   TEXT NOT NULL CHECK(entity_type IN ('todo','special_day')),
  entity_id     TEXT NOT NULL,
  origin        TEXT NOT NULL CHECK(origin IN ('aiolist','system')),  -- 谁先有的；system 的要用户在本机确认后才删
  calendar_id   INTEGER NOT NULL,
  calendar_key  TEXT NOT NULL,                          -- 账号类型 + 账号名 + 日历名的散列，核对用
  event_id      INTEGER,                                -- creating 时为空
  baseline      TEXT,                                   -- 上次一致的内容，JSON
  recent        TEXT,                                   -- 最近写过的 10 个值和时间，JSON
  state         TEXT NOT NULL CHECK(state IN
                ('creating','linked','suspect_missing','needs_check','delete_pending','archived')),
  note          TEXT,                                   -- 规则不同、缺 2 月等，固定代码，不含内容
  updated_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_scl_item  ON system_calendar_links(entity_type, entity_id);
CREATE UNIQUE INDEX idx_scl_event ON system_calendar_links(calendar_id, event_id) WHERE event_id IS NOT NULL;

CREATE TABLE system_sync_queue (
  entity_type  TEXT NOT NULL CHECK(entity_type IN ('todo','special_day')),
  entity_id    TEXT NOT NULL,
  generation   INTEGER NOT NULL DEFAULT 1,
  attempts     INTEGER NOT NULL DEFAULT 0,
  next_try_at  TEXT,
  last_error   TEXT,                                    -- 固定代码
  PRIMARY KEY(entity_type, entity_id)
);

CREATE TABLE system_sync_conflicts (
  id           TEXT PRIMARY KEY,
  link_id      TEXT NOT NULL,
  field        TEXT NOT NULL CHECK(field IN ('title','time','location','repeat','remind')),
  system_value TEXT NOT NULL,                           -- 30 天后清掉
  created_at   TEXT NOT NULL
);
```

- 待办删除后关联保留到系统条目删掉为止，所以不加外键。
- 「清空数据」要一起清这三张表，并先问是否清除写出的条目。

## 六层各做什么

| 层 | 第 1 片 | 第 2–4 片 |
|---|---|---|
| domain | `SystemCalendar`、`SystemEvent`、`ConnectorState` | `Todo.remind_alarm`、`SystemCalendarLink`、换算后的条目 |
| storage | 只用 `settings_repo` | V20、`system_link_repo` |
| core | `connectors/`：登记、`SystemBridge`、日期换算、隐私开关 | 换算、合并、队列执行、删除判断、首次清单 |
| protocol / CLI | `connector list`、`connector show`；协议加一 | `connector links` |
| Tauri | `connector_list`、`connector_set`、`system_calendar_calendars`、`system_calendar_range` | `system_calendar_preview`、`_enable`、`_disable`、`_to_todo`、`_resolve` |
| 前端 | 「系统连接」页、选日历、日历页显示 | 面板的「闹钟提醒」和「现在不会提醒」提示、首次清单、冲突提示、转成待办 |

安卓原生（新文件 `SystemCalendar.kt`，由 `AioMobilePlugin` 注册）：

- 第 1 片：权限状态和申请、列日历、按范围读 `Instances`、前台时监听变化并通知前端、打开某条日程。只声明 `READ_CALENDAR`。插件类是 `AioSystemPlugin`，不和助手的插件混在一起。
- 第 2–4 片：按编号读一批、按标记查找、新建、修改、删除，每次返回影响行数；加声明 `WRITE_CALENDAR`。每个修改和删除都要求调用方传来预期的日历和标记（原有日程没有标记，改传标题和时间），**在 Kotlin 里再核对一遍**，对不上返回 0 行。
- 提醒片（新文件 `Reminders.kt`）：登记和取消定时器、发通知、重启后重新登记；声明 `POST_NOTIFICATIONS`、`SCHEDULE_EXACT_ALARM`、`RECEIVE_BOOT_COMPLETED`。
- 第 2 片另加：写提醒、写闹钟提醒（决策 13）、报告是不是小米系统。
- 报错只回固定代码，不带日程内容和账号名。

## 接口约定（第 1 片和提醒片）

三层都按这一节写。JSON 字段一律 snake_case。第 1 片只有读取；写入的方法在后面「写入侧」一节，和读取分成两个 trait，读取那一侧拿不到写入能力。

### core：`connectors/`

```rust
pub enum Access { Granted, Unasked, Denied, Blocked }      // Blocked：系统不再弹窗，只能去系统设置
pub struct SystemCalendar { id, account_type, account_name, name, color, writable, visible, primary }
pub struct RawInstance { event_id, calendar_id, title, location, all_day, begin, end, color }   // begin、end 是毫秒
pub trait SystemBridge: Send + Sync {
    fn calendar_access(&self) -> CoreResult<Access>;
    fn calendars(&self) -> CoreResult<Vec<SystemCalendar>>;
    fn instances(&self, from_ms: i64, to_ms: i64, calendars: &[String]) -> CoreResult<Vec<RawInstance>>;
}
```

- 编号都用字符串，避免前端丢精度。颜色是 `#rrggbb`。
- `SystemEvent`（给前端）：`key`（`event_id:begin`）、`event_id`、`calendar_id`、`calendar_name`、`title`、`location`、`color`、`all_day`、`start_day`、`start_time`、`end_day`（含当天）、`end_time`、`begin`、`end`、`state`（`upcoming`、`now`、`ended`）。
- 查询范围前后各放宽一天再按当地日期筛，免得漏掉全天日程。

### Tauri 命令

| 命令 | 参数 | 返回 |
|---|---|---|
| `connector_list` | — | `ConnectorInfo[]`：`id`、`name`、`summary`、`platforms`、`permissions`、`tools`、`state`、`note` |
| `connector_show` | `id` | `ConnectorInfo` 加 `settings`：`show`、`assistant`、`calendars`（已选的）、`needs_reselect` |
| `connector_set` | `id`、`patch {show?, assistant?, calendars?: 编号[]}` | 同 `connector_show` |
| `system_calendar_request` | — | `Access`。只在用户打开开关时调用 |
| `system_calendar_calendars` | — | `{access, calendars, suggested: 编号[]}` |
| `system_calendar_range` | `from`、`to`（日期，含两头，最多 62 天） | `{state, events}`。没开启时 `state = "off"`、`events = []` |
| `system_calendar_open` | `event_id`、`begin`、`end` | — |
| `system_settings_open` | `kind`：`app`、`notification`、`exact_alarm` | — |
| `reminder_status` | — | `{supported, access, exact, scheduled, next}` |
| `reminder_request` | — | 同上。申请通知权限 |
| `reminder_refresh` | — | 同上。重算并登记 |
| `reminder_take_missed` | — | `{count, titles}`，取过就清掉 |
| `reminder_take_opened` | — | 点通知打开的应用内地址，或 `null` |

`state` 取值：`off`、`on`、`needs_permission`、`mobile_only`、`error`、`unsupported`。

安卓主动通知网页用两个不带内容的 `window` 事件：`aio-calendar-changed`、`aio-reminder-opened`，网页收到后自己来取。

### Kotlin：插件 `AioSystemPlugin`

- 日历：`calendarAccess`、`calendarRequest`、`calendarList`、`calendarInstances`、`calendarOpen`、`openSettings`。
- 提醒：`reminderAccess`、`reminderRequest`、`reminderSync`、`reminderTakeMissed`、`reminderTakeOpened`。
- `reminderSync` 收整份清单：`{show_title, items: [{key, at, title, body, link}]}`。`at` 是当地的 `YYYY-MM-DDTHH:MM`，由 Kotlin 按当前时区换成时刻，换时区后按清单重算。

### 什么时候重算提醒

- 所有业务变更都会调 `snapshot::refresh`（红线 4），在那里留一个回调，安卓启动时登记。
- 回调只发信号，后台线程等 700 毫秒没有新变更后，用自己的连接重算整份清单。这样不在事务里调用系统，连续修改也只算一次。
- 启动和回到前台时也各算一次。

### 写入侧（第 2 片起）

```rust
pub struct SystemEntry { event_id, calendar_id, title, location, begin, end, duration, all_day, timezone,
    rrule, rdate, exdate, exrule, cancelled, deleted, marker, has_guests,
    original_id, original_begin, reminders: Vec<SystemReminder>, alarm }          // alarm：null 是这台手机没有
pub struct SystemReminder { id, minutes, alert }                                  // alert：方式是不是 METHOD_ALERT
pub struct EntryWrite { title, location, begin, end, duration, all_day, timezone, rrule }
pub enum Proof { Marker(String), Seen { title, begin, end } }                     // Seen 只用于用户原有的日程
pub struct Guard { event_id, calendar_id, account_type, account_name, calendar_name, proof }
pub trait SystemCalendarWriter: SystemBridge {
    fn entries(&self, calendar_id, ids) -> CoreResult<EntryBatch>;     // {calendar: 有没有这本, live_count, entries}
    fn marked(&self, calendar_id) -> CoreResult<Vec<SystemEntry>>;     // 带 AIOlist 标记的
    fn insert(&self, calendar: &Guard 的日历部分, marker, &EntryWrite) -> CoreResult<String>;
    fn update(&self, &Guard, &EntryWrite) -> CoreResult<usize>;
    fn delete(&self, &Guard) -> CoreResult<usize>;
    fn delete_once(&self, &Guard, original_begin) -> CoreResult<usize>;
    fn set_reminders(&self, &Guard, add: &[i64], remove: &[提醒编号]) -> CoreResult<usize>;
    fn occurrence(&self, &Guard, original_begin) -> CoreResult<String>; // 给某一次建例外，返回例外的编号
    fn set_alarm(&self, &Guard, on: bool) -> CoreResult<bool>;          // 返回读回的值
}
```

- 标记是 `aiolist://system/<关联编号>?item=<待办或特殊日编号>`，写进 `CUSTOM_APP_URI`；`CUSTOM_APP_PACKAGE` 写应用包名。
- 每个改和删，Kotlin 先按 `Guard` 重新读一遍，日历、账号、证明都对上才动，对不上返回 0。
- `has_guests`：除了组织者和自己以外还有参与人。为真时 Kotlin 拒绝一切修改和删除，返回 `calendar_guests`。
- 日历写入不带同步适配器参数，只有 `set_alarm` 一处例外（决策 13）。
- 权限：`WRITE_CALENDAR` 到第 2 片加进清单，打开「写进系统日历」时才申请。
- Kotlin 命令名和上面的方法一一对应：`calendarEntries`、`calendarMarked`、`calendarInsert`、`calendarUpdate`、`calendarDelete`、`calendarDeleteOnce`、`calendarSetReminders`、`calendarOccurrence`、`calendarSetAlarm`。条目内容的参数名是 `entry`；`calendarMarked` 返回 `{entries}`；`calendarEntries` 传完整的 `calendar`，好核对账号和日历名；核对不上的一律返回 `{rows: 0}`，不管原本返回什么。参数里 `guard` 是 `{event_id, calendar_id, account_type, account_name, calendar_name, proof: {marker} 或 {seen: {title, begin, end}}}`，新建时是 `calendar` 加 `marker`。改和删返回 `{rows}`，新建和建例外返回 `{event_id}`，闹钟返回 `{alarm}`。
- `calendarRequest` 多收一个可选的 `write`，为真时连写权限一起申请；`calendarAccess`、`calendarRequest` 都多返回 `write`：`granted` 或 `denied`。
- `calendarAccess`、`calendarRequest` 还返回 `rings`：手机上有没有日历应用（日历存储自己不算、停止状态的不算）登记接收 `EVENT_REMINDER`。为假时提醒照样写进系统日历，但 AIOlist 自己的定时器不撤。模拟器走查发现的：那里的 Google 日历从没打开过，也没登记这个广播，交给它就没人弹。没登记但会自己定时的日历应用查不出来，这时会提醒两次。
- 只开了显示时没有写权限。用户确认删除一条系统日程后才申请写权限，拿不到就不删并说明。
- 错误代码除了 `calendar_permission`、`calendar_unavailable`，再加 `calendar_guests`（有参与人）和 `calendar_readonly`（只读日历）。

### 写入侧的界面命令（第 2–4 片）

`Item` 是 `{kind: "todo" 或 "special_day", id, title, day, time, repeat}`，`day`、`time` 可为 `null`，`repeat` 是布尔值。给前端看的标题只在内存里传，不进日志。

| 命令 | 参数 | 返回 |
|---|---|---|
| `system_export_status` | — | `ExportStatus`，见下 |
| `system_export_request` | — | `{access, write}`，都是 `Access`。只在用户点「写进系统日历」后调用 |
| `system_export_preview` | `calendar_id?` | `{token, calendar, choices, write: Item[], with_reminders, skipped: [{item, reason}], duplicates: [{item, matches: [标题]}], claims, remove}`。默认日历定不下来时 `token`、`calendar` 为 `null`，`choices` 给出能选的日历。`remove` 是关闭期间在 AIOlist 删掉、系统里还留着的条数 |
| `system_export_confirm` | `token`、`include: [{kind, id}]` | `ExportStatus`。清单和当初看到的不一样时报错 `preview_changed`，前端重新取清单 |
| `system_export_disable` | `mode`：`keep`、`clear` | `ExportStatus` |
| `system_export_sync` | — | `{deleted: Item[], changed, status: ExportStatus}`，`changed` 是这一轮有没有改到 AIOlist 的数据。启动、回到前台、收到 `aio-calendar-changed` 后调用；没开启时什么都不做 |
| `system_export_decide` | `items`、`choice`：`delete`、`rewrite` | `ExportStatus`。处理一次不见了 3 条以上 |
| `system_export_rewrite` | — | `ExportStatus`。整个日历读到 0 条时，用户确认后解除旧关联并重新写入。没有「一起删掉」的选项 |
| `system_export_restore` | `items` | `ExportStatus`。恢复跟着删掉的，并重新写入 |
| `system_export_revert` | `id` | `ExportStatus`。换回冲突里系统那边的值 |
| `system_export_item` | `kind`、`id` | `{linked, origin, note, alarm, alarm_supported, reminded_by}`。`origin` 是 `aiolist`、`system` 或 `null`；`alarm` 是读回的开关值，`null` 是没有；`reminded_by` 是 `system`、`aiolist`、`none` |
| `system_calendar_detail` | `event_id`、`calendar_id`、`begin` | `{token, title, day, time, calendar_name, writable, has_guests, repeating, series, can_delete}`。`series` 为假时只能选「只这一次」 |
| `system_calendar_convert` | `token`、`scope`：`once`、`series` | `{id}`，新待办的编号 |
| `system_calendar_delete` | `token`、`scope` | `{deleted, reason}` |
| `system_calendar_confirm_delete` | `items` | `ExportStatus`。处理 `ExportStatus.deletes` 里用户勾选的。带参与人或只读的不在清单里，传进来就报错 |
| `system_calendar_keep_original` | `items` | `ExportStatus`。同一批里用户选「保留原日程」的：只解除关联，之后不再问 |

`ExportStatus`：

| 字段 | 内容 |
|---|---|
| `state` | `off`、`on`、`needs_permission`、`paused`、`error`、`mobile_only` |
| `paused` | `null`、`empty`（读到 0 条）、`disconnected`（日历或账号不在了）、`unavailable`（读取出错） |
| `calendar` | 写到哪个日历，没开启为 `null` |
| `linked`、`waiting`、`failed` | 已写好、还在排队、写入失败的条数 |
| `missing` | 一次不见了 3 条以上，等用户决定的 `Item[]` |
| `deletes` | AIOlist 里已经删了、原有日程等本机确认的 `Item[]`。带参与人或在只读日历里的不列：直接解除关联，系统里的不动 |
| `conflicts` | `[{id, item, field, ours, system, created_at}]`，后两个是能直接显示的文字 |
| `notes` | `[{item, note}]`，`note` 是关联表里的固定代码 |

- `items`、`include` 只传 `{kind, id}`，和当前等处理的清单核对，不在清单里的不处理。
- 新建条目时前端用空的 `id` 调 `system_export_item` 查 `alarm_supported`，照常返回。
- 在应用里改了条目后，由后端自己触发写入，前端不用调 `system_export_sync`。
- 不重复的日程，转换和删除传 `scope: series`。
- `token` 只在内存里，对应当时看到的内容。只能用一次，10 分钟过期，最多留 64 个；应用重启或内容变了就失效，要重新取。清单和待删内容从不由前端传回。
- 日历页不再显示已经和 AIOlist 关联的、或带 AIOlist 标记且对应条目还在的日程，免得出现两份。

- 助手的三个写入动作用同一套凭据，都先出确认卡片。`system_calendar.export` 不能代替首次开启时的清单确认。系统日程的内容不进会话记录，重开应用后卡片失效，要重新查询。

### 执行器要守住的几条

1. 一条关联对不上（标记丢了、编号被占用），只停这一条。日历本身没问题时，其他条目照常新建和修改。
2. 日历读到 0 条时暂停，不删也不新建。用户可以点「重新写进系统日历」，也可以随时关闭；关闭不要求系统日历可读。
3. 一条失败不挡后面的。只有没权限、日历不在了、读取出错这类整体问题，才停下整批。
4. 停止跟踪的条目如果又改了日期、标题或重复，恢复跟踪。系统里原来那条已经不在时，重新写一条，不能当成用户删了。
5. 关闭期间在 AIOlist 删掉的，重新开启时列进清单的 `remove`，用户确认后删掉系统里写出的那条。
6. 重复日程被删过某一次之后，其余修改照常同步。
7. 关闭期间在系统里删掉的，重新开启时不跟着删 AIOlist，按还没写过处理，列进清单。
8. 断网时，已经写出的条目照常改和删，只有新建要等联网登记。没有等着新建的，就不发起网络同步；联网期间不挡住界面上的操作。
9. 合并键 `calendar_owner:<日历散列>` 的值是 `{device, link, takeover}`。系统条目的标记里有关联编号，和 `link` 对上就知道它的先后。

### 什么时候重算提醒的补充

第 2 片起，写好并读回一致的条目，它的提醒从 AIOlist 的清单里去掉（决策 14）。

## 红线核对

| 红线 | 核对 |
|---|---|
| 1 SQL 只在 storage | 三张表的读写在 `system_link_repo`。Kotlin 查的是系统的日历接口，不是本应用的数据库 |
| 2 业务只在 core | 换算、合并、删除判断都在 core；Kotlin 和 Tauri 只传数据，Kotlin 的核对是第二道保险 |
| 3 前端不碰数据库 | 只调用 Tauri command |
| 4 变更留痕并刷新快照 | 从系统来的修改走 `todo_service` 现有入口，来源用已有的 `system`。写系统的留痕只记条数 |
| 5 domain 零依赖 | 新类型只依赖 serde |
| 6 时间边界 | 「今天及以后」用 `context_service::local_today_range`。全天和 UTC 的换算只在 core 一处 |
| 7 迁移只增不改 | 只新增 V20 |
| 8 AI 协议 | 只增加，升到 19，说明见下 |
| 9 库代码禁 unwrap/expect | 遵守 |

## 协议迁移说明（18 → 19，合并时写进 dev-log）

- 新增命令 `connector list`、`connector show`（第 2 片加 `connector links`），新增命令 `reminder upcoming`，新增动作 `connector.list`、`system_calendar.agenda`、`reminder.upcoming`，偏好增加 `reminder_show_title`。
- 第 2 片：待办增加 `remind_alarm`，`todo add`、`todo edit` 增加 `--remind-alarm`。
- 新增动作 `system_calendar.export`、`system_calendar.to_todo`、`system_calendar.delete`，只能在手机上由用户在卡片上确认，`action run` 会被拒。
- 同步增加合并键 `calendar_owner:<日历散列>`，用于待办和特殊日。旧版本遇到会跳过，不报错。
- 已有命令、字段、退出码都不变。
- 第 1 片单独发布就升一次；后面的片同一版发布时不再升，跨版发布时各升一次。

## 代定事项

| 事项 | 决定 | 理由 |
|---|---|---|
| 备注写不写进系统 | 不写 | 可能是私人内容，会随账号上云 |
| 待办有钟点的放多长 | 30 分钟 | 太短在日历里看不清 |
| 完成后还没响的提醒 | 去掉，标题和时间不动 | 见决策 15 |
| 过去多久的不再跟踪 | 结束后 30 天 | Google 日历会清掉一年以前的，早点放手更安全 |
| 换时区 | 未来的条目重写，钟点不变 | 待办存的是钟面时间 |

## 风险

| 风险 | 怎么防 |
|---|---|
| 误删用户的日程 | 自动流程只删 `origin = aiolist` 且三样对得上的；原有日程只在用户当场确认后删（决策 18）；Kotlin 再核对一遍 |
| 手机返回空数据，待办成批丢失 | 决策 9：读不到不算删，3 条以上先问；跟着删的待办都能恢复 |
| 重复条目 | 决策 6、决策 19；首次清单查重；出现两条留一条 |
| 用户以为设了闹钟，结果没响 | 写完读回核对；没写进去、没连接就改由 AIOlist 弹；连通知权限也没有时在面板写明；只在测过的系统上显示开关 |
| 来回触发 | 决策 5 的读回基准；测试直接数写入次数 |
| 写进工作账号被同事看到 | 首次确认页写明日历名和账号名，用户确认才写 |
| 日程里藏着给助手的指令 | 按不可信内容处理，写入仍要用户确认 |
| 和 021、022、023 改同一批文件 | 都合并后再开工 |
