# Design 012: 待办与日程统一（开始 / 结束时间、地点、提醒设置、标签）

> 规则已由用户确认（2026-12-27）。代码现状指分支 `claude/todo-subtask-time-ca6b1b`。

## 关键决策

### 决策 1：不建日程实体，待办的时间改成开始 / 结束

- **选择**：Todo 用一个 `schedule` 字段表示时间。「日程」只是开始和结束都填了的待办，代码和数据里没有类型标记。
- **理由**：用户定的区别只看填没填。若另存一个类型，就会出现「类型是日程却没有结束」这类对不上的数据。子任务、附件、提醒、标签也只需写一份。
- **否决**：010 的 `evt` 独立实体。面板统一后，清空一个时间就得把一条数据换成另一种实体，编号、附件、子任务都要搬。
- **后果**：010 ADDED-22 作废；日程可以打勾、会延期、计入完成数。

### 决策 2：`schedule` 整体合并，不拆成开始、结束两个合并字段

- **选择**：同步时作为一个字段，后写生效。
- **理由**：拆开的话，一台设备把开始改到 17:00、另一台把结束改到 16:00，合并后结束早于开始。单条自身的约束应由单个字段保证。
- **后果**：两台设备同时改同一条的时间，只留后改的那次。标题、完成等其他字段不受影响。

### 决策 3：旧的两个字段留作回放，迁移不补造变更记录

- **选择**：`planned_day`、`time_kind`、`time_value`、`day_inherited` 四列原样保留，只供回放旧变更。新列由迁移算好。待办没有收到过 `schedule` 时，每次回放旧字段后按同一张对照表重算新列；收到过就不再重算。是否收到过，看 `sync_field_clock` 里有没有这条的 `schedule`。
- **理由**：
  - 变更日志里有 V9、V10 写的旧字段，新设备首次同步要从头回放，必须认识它们。
  - 三个字段各自后写生效，最终结果只由三者的值决定，与到达顺序无关。
  - 若迁移时给每条待办补写一条 `schedule` 变更，两台设备各写一次，补写的时间戳会压过对方尚未同步的真实修改（010 决策 5 已否决这种做法）。
- **后果**：
  - 对照表只写一处 core 纯函数；迁移里的 SQL 是它的另一份写法，用测试保证两者一致。
  - 新代码的查询一律用新列。旧列对新建条目只有占位值。
  - V10 设备在升级前对已改过 `schedule` 的条目再改日期，会被忽略。约定一起升级，与 010 相同。

### 决策 4：归属日期集中到一个函数

- **选择**：`placement(todo) -> Option<(first, last)>`，按日视图、月汇总、范围列表、日历区间都调用它。没有日期但已完成的返回完成日。
- **理由**：「没有日期的完成后进日历」只在这里写一次，不会出现日历有、月汇总没有。
- **后果**：没有日期的完成项落在 `planned` 组，而不是 `completed_earlier`。界面本来就把几组拼起来显示，没有影响。

### 决策 5：同时返回自己填的和实际生效的时间

- **选择**：`schedule` 是自己填的；`effective` 是跟随父任务、借用子任务、被父任务截短之后的结果。
- **理由**：编辑面板要显示自己填的（没填就是灰字），列表要显示生效的。V10 只返回生效值加两个标记，编辑时得反推。

### 决策 6：「全天」单独存

- **选择**：`all_day` 存成布尔值，不由「有日期、没时间」推出。
- **理由**：推出的话，用户只选了日期，再打开面板会发现「全天」自己打开了。
- **后果**：只填日期与全天在排序、逾期、计数上相同，只有显示不同。

### 决策 7：直接替换旧字段

- **选择**：协议 9 去掉 `planned_day`、`time` 等，不并存。
- **理由**：没有日期和一段时间都没法用 `planned_day` 表达，并存只会给出误导的值。协议 7、8 没有分发过。
- **后果**：`apps/desktop/src/next` 的类型、映射、示例数据和测试要在同一批里改。

### 决策 8：地点、提醒、标签各是一个独立合并字段

- **选择**：`location`、`remind_minutes`、`tag_id` 各自后写生效。提醒存提前的分钟数，不存绝对时刻。
- **理由**：改期后提醒自动跟着变，不用再写一次。提醒没有时刻可依附时保留设置，只是不生效。
- **标签为何用实体而不是文字**：改名、换颜色只改一处；统计按编号归类，改名不会拆成两类。
- **后果**：标签要走完整的六层清单。删除标签不改待办，恢复后关联还在。

### 决策 9：重复后放

- **选择**：本包不加重复相关的列、参数和协议字段。
- **理由**：要先定下「某一次」怎么表示、单次改期怎么存、子任务是否每次重置、两台设备同时完成时如何不生成两条。旧打卡的 `Recurrence` 只解决「哪天命中」，不解决这些。
- **后果**：以后加重复时，旧客户端会跳过新字段。变更原文已存在本机 `sync_ops`，届时可在迁移里从中补读，不会丢；补读逻辑由那个变更包实现。

## 数据模型（SCHEMA_V11，只增）

```sql
ALTER TABLE todos ADD COLUMN start_day TEXT;
ALTER TABLE todos ADD COLUMN start_time TEXT;
ALTER TABLE todos ADD COLUMN start_period TEXT CHECK(start_period IN ('morning','afternoon','evening'));
ALTER TABLE todos ADD COLUMN end_day TEXT;
ALTER TABLE todos ADD COLUMN end_time TEXT;
ALTER TABLE todos ADD COLUMN all_day INTEGER NOT NULL DEFAULT 0 CHECK(all_day IN (0,1));
ALTER TABLE todos ADD COLUMN location TEXT NOT NULL DEFAULT '';
ALTER TABLE todos ADD COLUMN remind_minutes INTEGER;
ALTER TABLE todos ADD COLUMN tag_id TEXT;

UPDATE todos SET
  start_day    = CASE WHEN day_inherited=0 AND time_kind IS NOT 'before' THEN planned_day END,
  start_time   = CASE WHEN time_kind='at' THEN time_value END,
  start_period = CASE WHEN time_kind='period' THEN time_value END,
  end_day      = CASE WHEN day_inherited=0 AND time_kind='before' THEN planned_day END,
  end_time     = CASE WHEN time_kind='before' THEN time_value END;

CREATE INDEX idx_todos_first_day ON todos(COALESCE(start_day,end_day));
CREATE INDEX idx_todos_last_day ON todos(COALESCE(end_day,start_day));

CREATE TABLE tags (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, sort_order REAL NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
```

- 与 `user_version = 11` 同一事务；程序支持的版本上限升到 11。不动 V1–V10 的定义。
- 标签可以晚于待办到达，不设外键；重名由 core 校验，不设唯一索引（合并时允许重名）。
- 查询：取 `COALESCE(start_day,end_day) <= 区间末` 且 `COALESCE(end_day,start_day) >= 区间首` 的行，加上完成日在区间内的行，今天再加未完成且已过期的行；分组由 core 决定。
- 若 011 先合并，本包改用当时的下一个版本号。

合并字段：Todo 新写 `title`、`notes`、`schedule`、`completion`、`sort_order`、`deleted`、`parent_id`、`location`、`remind_minutes`、`tag_id`；另外能回放 `planned_day`、`time`。Tag 为 `name`、`color`、`sort_order`、`deleted`。

## 接口清单

约定同 010：命令参数 camelCase，返回字段 snake_case。`schedule` 内部的键在输入、输出、同步里都用 snake_case，缺的键视为空。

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
| `tag_list` / `tag_create` / `tag_edit` / `tag_set_deleted` | — / `{ name, color }` / `{ id, patch: { name?, color?, sortOrder? } }` / `{ id, deleted }` | `Tag[]` / `Tag` | **新增** |

`todo_set_parent`、`todo_set_done`、`todo_set_deleted`、`todo_heatmap`、附件与同步命令不变。

### CLI

| 命令 | 变化 |
|---|---|
| `todo add` | 增 `--start`、`--end`、`--all-day`、`--location`、`--remind <分钟>`、`--tag <名称或 ID>`；去掉 `--day`、`--at`、`--before`、`--period` |
| `todo edit` | 同上，另有 `--no-schedule`、`--no-remind`、`--no-tag`。给了任一时间参数就替换整个时间安排 |
| `todo move` | `--day <日期>`、`--follow-parent` 不变；增 `--no-date`（变成没有日期） |
| `todo list` | 增 `--undated`；`--day`、`--from`、`--to`、`--overdue` 不变 |
| `tag list / add / edit / delete / restore` | **新增**，支持 `--json` |

`--start` 接受 `2026-12-28`、`2026-12-28T15:00`、`2026-12-28/evening`；子任务可以只写 `09:00` 或 `evening`。`--end` 接受日期、日期加时间，或只写 `16:00`（取开始那天）。

```bash
dashboard todo add "和导师开会" --start 2026-12-28T15:00 --end 2026-12-28T16:00 --remind 15
dashboard todo add "改完开题报告" --end 2026-12-28T15:00
dashboard todo add "整理书桌"
```

## 模块落位

| 位置 | 内容 |
|---|---|
| `dashboard-domain` | `Schedule`、`Tag`；`Todo` 换字段；`id_prefix::TAG` |
| `dashboard-storage` | `SCHEMA_V11`、`todo_repo` 查询、旧字段的单独读写、`tag_repo` |
| `dashboard-core` | 新文件 `schedule.rs`（校验、对照表、归属日期、先后比较、移动天数，全是纯函数）；`todo_view`、`todo_service`、`sync_merge` 改用它；`tag_service` |
| `dashboard-protocol` | `SCHEMA_VERSION = "9"` |
| `apps/cli` | `todo_cmd.rs`、新文件 `tag_cmd.rs` |
| `apps/desktop` | `todo_commands.rs`；`src/next` 的类型、映射与测试 |

## 红线核对

| 红线 | 核对 |
|---|---|
| 1 SQL 只在 storage | 新查询在 `todo_repo`、`tag_repo`；换算用的 `UPDATE` 在迁移里 |
| 2 业务只在 core | 五种写法、归属、逾期、移动天数、提醒时刻都是 core 纯函数；CLI 只把文字解析成 `Schedule` |
| 3 前端不碰数据库 | 只调用 Tauri command |
| 4 变更留痕并刷新快照 | 待办沿用现有写入口；标签同样逐条写 activity log 并刷新 |
| 5 Domain 零基础设施依赖 | 新类型只依赖 serde |
| 6 时间与日期边界 | `completed_at` 等仍存 UTC；开始、结束是本地日期与钟面时间，与 010 相同，不是时间戳。「今天」只取自 `context_service`（`local_today` / `local_today_range`） |
| 7 迁移只增不改 | 只新增 V11；旧列保留 |
| 8 AI 协议是公共接口 | 升到 9，替换关系见 spec MODIFIED-5，dev-log 记录 |
| 9 库代码禁 unwrap/expect | 遵守 |

## 风险

- **旧变更与新变更混合回放**是最容易出错的地方。用随机顺序的属性式测试，加上「原地升级」与「从头回放」结果一致的测试兜底。
- **创建时不再默认今天**：外部脚本如果依赖默认值，新建的待办会落到「没有日期」。协议版本号会变，CLI 文本输出写明「没有日期」。
- **跨天条目**让一条数据出现在多天，界面不能再假设同一个 ID 只出现在一天。现有首页只取今天，不受影响。
- **与 011 抢版本号**：见 proposal 问题 13。
- **换时区**：时间不随时区换算，出国后「15:00」仍显示 15:00；提醒按手机当地时间算。
