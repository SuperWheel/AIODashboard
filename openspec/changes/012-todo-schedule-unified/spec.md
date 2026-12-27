# Spec 012: 待办与日程统一（开始 / 结束时间、地点、提醒设置、标签）

> 协议影响：`meta.schema_version` "8" → "9"，**有字段被替换**，见 MODIFIED-5。
> Schema 影响：SCHEMA_V11（`todos` 加列、新增 `tags` 表；只增不改）。
> 同步影响：`sync.protocol/v1` 不变；待办新增合并字段，新增实体 `tag`。
> 规则已由用户确认（2026-12-27，全部按 proposal 的推荐）。

## 给前端的契约

命令参数 camelCase，返回字段 snake_case；`schedule` 内部的键在输入、输出、同步里都用 snake_case，缺的键视为空。出错时 reject 一个中文字符串。

### 类型

```ts
type DayPeriod = "morning" | "afternoon" | "evening";

interface Schedule {
  start: { day: string | null; time: string | null; period: DayPeriod | null } | null;
  end: { day: string | null; time: string | null } | null;
  all_day: boolean;
}

interface Todo {
  id: string; title: string; notes: string;
  schedule: Schedule;              // 自己填的
  location: string;                // "" = 没有
  remind_minutes: number | null;
  tag_id: string | null;
  parent_id: string | null;
  status: "open" | "done";
  completed_at: string | null; completed_day: string | null;
  sort_order: number;
  created_at: string; updated_at: string; deleted_at: string | null;
}

interface TodoView extends Todo {
  effective: Schedule;             // 列表显示用这个
  effective_from: "self" | "parent" | "children";
  remind_at: string | null;        // "2026-12-28T14:45"
  // is_overdue、overdue_days、carried_forward、children、各数量：不变
}

interface Tag {
  id: string; name: string; color: string; sort_order: number;
  created_at: string; updated_at: string; deleted_at: string | null;
}
```

### Tauri 命令

| 命令 | 参数 | 返回 | 变化 |
|---|---|---|---|
| `todo_create` | `{ params: { title, notes?, schedule?, location?, remindMinutes?, tagId?, parentId?, links?, children?: { title }[] } }` | `Todo` | 去掉 `plannedDay`、`time` |
| `todo_create_batch` | `{ items: 同上[] }` | `Todo[]` | 同上 |
| `todo_edit` | `{ id, patch: { title?, notes?, schedule?, location?, remindMinutes?, tagId?, sortOrder? } }` | `Todo` | 改为 `patch`；缺键 = 不改，null = 清除 |
| `todo_set_time` | — | — | **删除** |
| `todo_move` | `{ id, day: string \| null }` | `Todo` | 规则见 spec MODIFIED-3 |
| `todo_day_agenda`、`todo_month_summary`、`todo_show` | 不变 | 类型按上面 | — |
| `todo_calendar` | `{ from, to }` | `DayAgenda[]` | **新增** |
| `todo_range` | `{ from?, to? }` | `TodoView[]` | **新增**，核心里已有，待办页「接下来」用 |
| `todo_undated` | — | `TodoView[]` | **新增** |
| `todo_attach_image_bytes` | `{ id: string, bytes: number[], title?: string }` | `TodoAttachment` | **新增**，直接传图片字节 |
| `tag_list` / `tag_create` / `tag_edit` / `tag_set_deleted` | — / `{ name, color }` / `{ id, patch: { name?, color?, sortOrder? } }` / `{ id, deleted }` | `Tag[]` / `Tag` | **新增** |

`todo_set_parent`、`todo_set_done`、`todo_set_deleted`、`todo_heatmap`、已有附件与同步命令不变。

### 旧字段对照

| 以前 | 现在 |
|---|---|
| `planned_day` | 显示用 `effective.start?.day ?? effective.end?.day`；写入用 `schedule` |
| `time = { kind: "at" }` / `"period"` | `effective.start.time` / `effective.start.period` |
| `time = { kind: "before" }` | `effective.end.time`，且 `effective.start` 为空 |
| `day_inherited`、`time_inherited` | `effective_from` |
| `plannedDay`、`time`（创建参数） | `schedule` |
| `todo_set_time` | `todo_edit` 的 `patch.schedule` |

## ADDED

### ADDED-1：时间安排

- **要求**：Todo 用一个整体字段 `schedule` 表示时间，取代 `planned_day`、`time`、`day_inherited`：
  - `start`：`{day, time, period}` 或 null。`period` 为 `morning` | `afternoon` | `evening`，与 `time` 不能同时有值。
  - `end`：`{day, time}` 或 null。
  - `all_day`：布尔值。
- **要求**：日期是本地日期 `YYYY-MM-DD`，时间是当天的本地钟面时间 `HH:MM`，都不换算时区。
- **要求**（顶层待办只允许下面几种写法，其余返回校验错误）：

| 写法 | `start` | `end` | `all_day` |
|---|---|---|---|
| 没有日期 | null | null | false |
| 只填开始 | 日期；可带时间或时段 | null | false；没有时间和时段时可为 true |
| 只填结束 | null | 日期；可带时间 | false |
| 都填，有时刻 | 日期 + 时间 | 日期 + 时间，晚于开始 | false |
| 都填，全天 | 日期 | 日期，不早于开始 | true |

- **要求**：子任务另外允许只有时间或时段、没有日期，表示日期跟随父任务（MODIFIED-2）。两头都填时，要么都有日期，要么都没有。
- **要求**：只写了时间而没有日期、其中一头缺时间、时段加结束，都不自动补全，由调用方补齐。CLI 的 `--end HH:MM` 例外，取开始那天。
- **验收**：core 测试逐行覆盖上表；非法时间、结束早于或等于开始（有时刻）、结束日早于开始日（全天）、时段与时间并存、时段加结束、全天带时间都拒绝。

### ADDED-2：没有日期的待办

- **要求**：新建时不给时间即为没有日期。CLI、Tauri、批量创建一致。
- **要求**：未完成时不出现在任何一天，不逾期，不计入徽标和月汇总；通过 `todo_service::undated` 列出，排序沿用列表规则。
- **要求**：完成后归入 `completed_day` 那天：出现在当天的 `planned` 组，计入当天徽标与月汇总的 `planned_count`、`done_count`。取消完成后从那天消失，回到没有日期的列表。数据里的开始、结束始终为空。
- **要求**：`context today` 增 `undated_todo_count`（未完成的顶层待办）。
- **验收**：core 测试覆盖今天完成、昨天完成后今天看昨天和今天、取消完成、删除与恢复、给已完成的补上日期。

### ADDED-3：日历区间查询

- **要求**：`todo_service::calendar(from, to)` 逐日返回 `DayAgenda`，与逐天调用 `day_agenda` 的结果相同，只读一次数据。范围最多 124 天（月历连着前后两个月一起读）。
- **验收**：测试比对一个跨月区间内两种取法完全一致；超过 124 天、起止颠倒拒绝。

### ADDED-4：地点

- **要求**：Todo 增 `location`：一行纯文字，去首尾空白后 0–200 字符，不含换行；空字符串表示没有。
- **验收**：core 测试覆盖长度、换行拒绝、清除；与标题并发修改互不覆盖。

### ADDED-5：提醒设置

- **要求**：Todo 增 `remind_minutes`：null 表示不提醒；0 表示到点时；最大 10080（7 天）。
- **要求**：读取时给出 `remind_at`（本地日期时间，不带时区）= 基准时刻 − `remind_minutes`。基准是生效的开始时刻；只填结束时取结束时刻。
- **要求**：没有具体时刻、已完成或已删除时 `remind_at` 为 null。`remind_minutes` 保留，补上时刻后重新有效。
- **要求**：本包不弹窗、不响铃。投递由 011 ADDED-15 实现，它读取 `remind_at`，不自己算。
- **验收**：core 测试覆盖开始、结束、跨天回退、跨月、改期后跟着变、无时刻时为 null、子任务用父任务的时刻。

### ADDED-6：标签

- **要求**：新实体 Tag，id 前缀 `tag`。字段：`name`（去空白后 1–20 字符）、`color`（`#RRGGBB`）、`sort_order`、`created_at`、`updated_at`、`deleted_at`。
- **要求**：Todo 增 `tag_id`，至多一个。子任务可以有自己的标签，不继承父任务的。
- **要求**：本地新建、改名、恢复时，不能与未删除的标签重名。两台设备离线各建同名标签时，合并后两个都保留。
- **要求**：删除标签只写标签一条变更，待办的 `tag_id` 不动；读取时指向已删除或尚未到达的标签按没有标签处理。恢复标签后重新显示。
- **要求**：不预置标签。每个操作写 activity log 并刷新快照。
- **验收**：core 测试覆盖增删改查、重名、删除与恢复、标签晚于待办到达；`integration.rs` 覆盖 CLI 链路。

### ADDED-7：一次保存整张面板

- **要求**：`todo_edit` 可以在一次调用里改标题、备注、时间安排、地点、提醒、标签、排序；同一事务，任一项不合法则全部不写。没变的字段不产生变更。
- **要求**：`todo_create` 可带 `children`（只含标题的子任务列表），与父任务同一事务创建。
- **要求**：附件和已有子任务沿用单独的命令。
- **要求**：`todo_attach_image_bytes` 与路径版 `todo_attach_image` 共用图片校验、SHA-256 去重、活动记录和快照刷新，超过 10 MiB 的图片在写盘前拒绝。
- **验收**：core 测试覆盖部分非法时整体回滚、未变字段无变更记录、连同子任务创建失败时不留下父任务。

## MODIFIED

### MODIFIED-1：归属日期、逾期与分组（改 010 ADDED-2、3、4、MODIFIED-3）

- **要求**（归属日期）：一条顶层待办属于哪几天，只用一个纯函数判断：都填 = 开始日到结束日的每一天；只填一头 = 那一天；没有日期且已完成 = 完成日；没有日期且未完成 = 不属于任何一天。
- **要求**（逾期）：未完成，且最后一天早于今天。`overdue_days` = 今天 − 最后一天。过了钟点不算逾期。有起止时间的同样适用。
- **要求**（按日视图）：
  - `planned`：归属日期包含当天。
  - `carried`：仅当天是今天，逾期的条目。
  - `completed_earlier`：最后一天早于当天，而在当天完成的条目。
  - `child_due`：父任务没有日期，或第一天晚于当天，且归属日期不含当天，但有自己日期的子任务属于当天（「属于当天」沿用 010 ADDED-20，跨天子任务按包含当天算）。
- **要求**：同一条在同一天只出现一次。跨天的条目每天各计一件；勾选后每一天都显示为已完成。
- **要求**：月汇总、范围列表用同一个归属函数。跨天条目在月汇总里每天计一件；范围列表里只列一次。热力图仍按完成日计一次。
- **要求**（排序）：未完成在前 → `sort_order` → 时间先后 → `created_at`。时间先后：有开始时刻取开始，只有结束取结束，时段取其结束（12:00、18:00、24:00）；全天和没有时间的在后。跨天条目只在第一天按开始时刻、最后一天按结束时刻排，中间几天按全天。
- **要求**：「今天」仍只取自 `context_service`：日期比较用 `local_today`，需要 UTC 区间时用 `local_today_range`。不新增任何边界计算。
- **验收**：由 V10 迁入的数据，按日视图、月汇总、逾期与迁移前逐条一致；另覆盖跨天、跨月、只有截止、没有日期完成后归入。

### MODIFIED-2：子任务（改 010 ADDED-19）

- **要求**（最晚时间）：父任务的最晚时间 = 结束；没填结束时 = 开始；都没填 = 没有限制。只有日期时视为当天结束。子任务自己的最晚时间同理。
- **要求**（写入校验）：本地写入时，子任务的最晚时间不得晚于父任务的。先比日期，同一天再比时间；同一天里任一方没有时间则不比。子任务可以早于父任务的开始。
- **要求**（跟随）：
  - 子任务什么都没填：完全用父任务的生效时间安排。
  - 只填了时间：开始的日期取父任务开始日，父任务没有开始时取结束日；结束的日期反过来。
  - 父任务没有日期时，只有时间的子任务按没有日期处理，时间保留但不显示。本地不能在这样的父任务下新写只有时间的子任务。
- **要求**（父任务借用时间）：父任务只有一头日期、没有时间也不是全天时，借用同一天里最晚的子任务时间。父任务填的是开始，就按那条子任务的写法显示；填的是结束，就作为截止时间。只影响读取。
- **要求**（父任务缩短后）：子任务晚于父任务时，数据不改，读取时完全按父任务的时间安排展示，且不单独算逾期。
- **要求**（父任务改期）：有自己日期的子任务移动相同天数，同一事务。移动天数这样算：
  - 改前改后填了同一头：比那一头，两头都能比时按下一条。补上或去掉另一头不动子任务。
  - 只填开始 ↔ 只填结束：两个日期之差。
  - 「都填 → 都填」：两头移动天数相同才算改期；只拉长或缩短一头不动子任务。
  - 从没有日期变成有日期，或反过来：不动子任务。
- **要求**（清除日期）：子任务清除日期 = 恢复跟随，自己的钟点保留（跨天的时间段离开日期后不成立，钟点一并清除）。顶层待办清除日期 = 变成没有日期，钟点一起清除。
- **要求**（提成顶层）：把当时生效的日期写成自己的，时间保留自己的；父任务没有日期时变成没有日期，单独的钟点一并清除。
- **不变**：只支持一级；归属的生效规则；完成连带与取消；已完成的父任务下新增或重开子任务时改回未完成；删除与恢复；排序。
- **验收**：010 切片 1B 的子任务测试改写成新字段后全部通过；另覆盖父任务为一段时间、只有截止、没有日期三种情况。

### MODIFIED-3：改期（改 010 ADDED-5）

- **要求**：`todo_move(id, day)` 把第一个有值的日期移到 `day`，另一头移动相同天数，时间不变；没有日期的，已有钟点的那一头补上日期；什么都没填则设为开始日期。
- **要求**：`day` 为 null 时按 MODIFIED-2「清除日期」处理，不再只限子任务。
- **验收**：core 测试覆盖五种写法各自改期、跨月、清除日期。

### MODIFIED-4：同步合并（改 010 MODIFIED-4）

- **要求**：新变更使用合并字段 `schedule`（整体）、`location`、`remind_minutes`、`tag_id`，各自按时间戳后写生效。
- **要求**：`planned_day`、`time` 只用于回放旧变更。某条待办从未收到过 `schedule` 时，由这两个字段按 proposal 的对照表换算；收到过之后，以 `schedule` 为准，旧字段再到也不影响结果。
- **要求**：新增实体类型 `tag`，合并字段为 `name`、`color`、`sort_order`、`deleted`。
- **要求**：远端 `schedule` 只检查单条自身是否合法，不检查父子先后；允许只有时间没有日期。不合法时跳过该字段，不推进它的时间戳。
- **要求**：迁移不产生变更记录。
- **要求**：所有设备一起升级到 V11 及以上后再同步。
- **验收**：任意顺序、重复回放 V9、V10、V11 混合日志得到同一状态；由旧日志在新库回放的结果，与同一旧库原地升级的结果一致。

### MODIFIED-5：AI 协议 v9

- **要求**：`meta.schema_version = "9"`。
- **迁移说明**（写入 dev-log）：

| 协议 8 | 协议 9 |
|---|---|
| `planned_day`、`time`、`day_inherited` | `schedule`（自己填的值） |
| 视图里的生效日期与时间、`time_inherited` | `effective`、`effective_from` |
| 无 | `location`、`remind_minutes`、`remind_at`、`tag_id`、`context today` 的 `undated_todo_count` |
| 创建时不给日期 = 今天 | = 没有日期；要今天须明确写出 |
| `todo add / edit` 的 `--day`、`--at`、`--before`、`--period`、`--no-time` | `--start`、`--end`、`--all-day`、`--no-schedule` |

- **要求**：旧参数和旧 JSON 键返回校验错误，不静默忽略。
- **要求**：`DayAgenda` 的分组与字段名不变；`widget.snapshot/v1` 不变。
- **要求**：`todo import-once-tasks` 导入的待办仍写今天为开始日期。

## REMOVED

- 010 ADDED-22：日程独立实体（`evt`）。
- `TodoTime` 类型、`todo_set_time` 命令，由 `schedule` 与 `todo_edit` 取代。

## 非本变更范围

- 重复；提醒弹窗与系统闹钟按钮；写入系统日历（011 切片 7）。
- 生日、纪念日、倒数日（特殊日）。
- 新建 / 编辑面板、日历页、待办页的界面；手机选图；打开链接的命令；批量删除。
- 统计页的口径（标签分布、按时完成率、词云）。
- 时区切换、地图与坐标、参与人、多个提醒、多个标签。
- 助手草稿与确认卡片（011）。
