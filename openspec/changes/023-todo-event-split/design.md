# Design 023: 待办和日程重新区分

> 状态：提案，等用户确认。代码现状指 `claude/loving-spence-81f148` 的 `636ec05`：数据库 V18、协议 17。
> 「U×」指 [proposal.md](proposal.md) 里还没确认的推荐做法。

## 关键决策

### 决策 1：同一张表加 `kind`，时间仍用 `schedule`，到期时间存在 `end`

- **选择**：`todos` 加 `kind` 列。时间安排的结构不变：待办只用 `end`，日程 `start`、`end` 都用。接口上也不另设 `due` 字段。
- **理由**：
  - 用户已定不拆表。
  - 重复（016、022）的推算、每一次的完成记录、`todo_occurrences.schedule`、同步的 `schedule` 字段都建立在 `Schedule` 上。换一个结构，这些都要重写。
  - 「只填结束 = 截止」在协议 17 里就有，待办的到期时间和它是同一种写法，旧调用方读有截止时间的待办不受影响。
  - 重复规则里待办的「第一天」本来就取结束日期，不用改。
- **否决**：新增 `due_day`、`due_time` 两列和 `due` 合并字段。待办和日程的时间分在两个字段里，换类型时要搬数据；旧版本看不到新字段，新建的待办在旧版本上没有日期。
- **后果**：「到期」只是界面和命令行的叫法（`--due`）。数据里看到的是 `schedule.end`，文档和提示词里要写明。

### 决策 2：旧数据不改列，读取时换算；`kind` 没收到过就推断

- **选择**：
  - 迁移只加列、填 `kind` 和 `reminders`，不动已有的时间列，不产生变更记录。
  - 取数层（016 决策 4 分出来的「原始行 → 某一次」那一步）多做一步换算，得到生效的类型和时间：

    ```text
    生效类型：
      kind 列是 event，且 没有父任务、没有未删除的子任务、开始和结束都有日期 → 日程
      其余 → 待办
    生效时间：
      日程 → 原样
      待办 → end 有值取 end，否则取 start 的日期和钟点；period 丢掉；all_day = false
    ```

  - `kind` 列的值：这条待办收到过 `kind` 字段（`sync_field_clock` 里有）就是收到的值；没收到过，每次合并后按「顶层且起止都有日期 → event，否则 todo」重算。迁移里的 SQL 是这条规则的另一份写法。
- **理由**：
  - 012 决策 3 已经用过这个办法处理 `planned_day` → `schedule`，`sync_merge` 里有现成的写法。
  - 迁移补写变更会让两台设备各写一次，补写的时间戳压过对方还没同步的真实修改（010 决策 5、012 决策 3 都否决过）。
  - 不改时间列，「旧库升级」和「新库从头回放」自然一致；旧版本写来的「只填开始」「上午」随时可能再到，读取时反正要处理。
  - 把时间列改写成只有 `end` 是有损的：之后 `kind` 从另一台设备晚到，就还原不出原来的起止，两种到达顺序结果不同。
- **否决**：迁移时把待办的 `start_*` 搬到 `end_*`。理由见上一条。
- **后果**：
  - 库里的 `schedule` 不能直接当生效时间用。沿用 016 的办法：原始行和生效值是两个类型，读取只给后者，漏了换算就编译不过。
  - 「日程带子任务按待办读」依赖别的行，只能在读取时判断。旧数据里起止都填又带子任务的，子任务删光后会变成日程（U24）。
  - 按状态筛选的 SQL（`open_roots`、`open_through`、`completed_between`、`ordinary_counts_through`）要放宽或加条件，见「数据模型」。

### 决策 3：日程的状态在读取时算，不写任何记录

- **选择**：`event_state` 由时间和现在算出。到点不写数据，不产生变更，不刷新快照。日程的 `completion`、`todo_occurrences` 留在库里但不读。
- **理由**：用户已定。两台设备不会因为各自「到点」而写出两条记录；过零点、应用没开都不影响结果。和 016 决策 1「现在该做哪一次在读取时算」是同一个思路。
- **后果**：
  - 统计里日程的完成数每次都要现算（决策 8）。
  - 重复日程改了日期或规则后，以前各次算不出来了（U12）。待办有完成记录留着，日程没有。要保留就得加结束条件并拆成两条，本包不做。
  - 界面要自己在到点时重读（决策 11）。

### 决策 4：「现在」只有一个入口

- **选择**：`context_service` 增加 `local_now()`，给出本地日期和当天第几分钟，测试里可以固定（沿用 `fixed_day` 的做法）。`local_today()` 从它取日期。
- **理由**：红线 6。逾期和日程状态都要钟点，各处自己取会出现日期和钟点差一分钟对不上。
- **后果**：`todo_view`、`repeat`、`stats` 里收 `today: &str` 的函数改成收「现在」。这是本包改动面最大的一处，都是机械替换。

### 决策 5：`reminders` 是一个独立的合并字段，整体替换

- **选择**：数组整体后写生效。旧字段 `remind_minutes` 只用于回放旧变更：某条待办没收到过 `reminders` 时由它换算，收到过就不再理会（和决策 2 同一种做法）。新版本只写 `reminders`。
- **理由**：
  - 整体替换不会拼出谁也没选过的组合（022 决策 2 对重复规则也是这样）。
  - 提醒存提前量不存时刻，改期后自动跟着变（012 决策 8 不变）。
- **否决**：每个提醒一个字段（`remind:15`）。两台设备各加一个时合并后是两个，看起来更好，但上限 5 个没法在合并时保证，去掉一个提醒要写 null，字段只增不减。
- **否决**：同时写 `remind_minutes` 给旧版本看。旧版本现在也不会弹提醒，多写一个字段没有实际作用。
- **后果**：两台设备同时改同一条的提醒，只留后改的那次。

### 决策 6：默认提醒在 core 新建时填

- **选择**：`CreateTodoInput.reminders` 是可缺省的。缺省且这条有自己的日期时，core 存成 `[0]`（U21）。
- **理由**：界面、命令行、助手建出来的一样。特殊日的默认提醒在 021 里也是在写入前填好（021 决策 6）。
- **后果**：助手出确认卡片时就要把默认的「准时」写进参数并显示，确认时按卡片写（021 决策 6 的口径）。按协议 17 写的脚本新建带日期的待办会多一个提醒，写进迁移说明。

### 决策 7：不新增命令和动作，用 `kind` 区分

- **选择**：Tauri 命令、命令行子命令、助手动作都沿用 `todo` 这一组，加 `kind` 参数（U34）。
- **理由**：
  - 同一张表、同一种编号，查询结果里两种混在一起。
  - 自检门禁按「命令 ↔ 子命令 ↔ 动作」对应。另开 `event` 一组，每个字段都要登记两遍，换类型还要第三个入口。
- **否决**：`dashboard event add`、`event.create`。读起来更顺，但 `event.create` 和 `todo.create {kind: event}` 两种写法做同一件事。
- **后果**：`todo` 这个词在命令里同时指两种东西。帮助文字、动作说明和提示词里要写清楚。

### 决策 8：统计里日程单独一路取数

- **选择**：已结束的日程在取数时现算，结束那天记 1 项，合进 `done_count` 和逐日数量；另给 `event_count`。按时率、连续天数、活跃天数只用待办那一路（U5）。
- **理由**：统计现在只认完成记录（`stats.rs` 的 `entries`）。日程没有记录，硬塞进去要伪造完成时刻。分开取，待办的口径一行不用改。
- **后果**：
  - `done_count = on_time_count + late_count + event_count`。前端自己算按时率的地方（`stats/describe.ts`、`reports.tsx`）改用后端给的。
  - 首页热力图的连续天数现在是前端按逐日数量算的（`model/heatmap.ts`），要改成用后端的 `streak_days`，否则会把日程算进去。
  - 重复日程每次读取都要从起点展开到今天。022 决策 5 的序号直接算法保证不逐天找；耗时在测试 F11 里量。

### 决策 9：逾期精确到分只影响显示和计数；顺延组和按时率仍按天

- **选择**：`is_overdue` 看钟点；`carried`（顺延组）仍只收隔天的；统计里的按时与顺延仍比日期（U16、U38）。
- **理由**：
  - 刚过点的待办留在原位、标红，比立刻跳到最上面的「延期」组自然。
  - 按时率换成比钟点，会把以前「当天晚一点做完」的全改成顺延，历史数字大变。
- **后果**：`is_overdue = true` 而 `overdue_days = 0` 是合法组合，前端和读 JSON 的调用方都要认。

### 决策 10：换类型不丢数据

- **选择**：待办改成日程，完成状态和各次的记录留着不读；日程改成待办，颜色留着不读。换回去都还在（U8、U9）。有子任务时不能改成日程。
- **理由**：点错了能换回来。和决策 2「数据不改、读取时换算」一致。
- **后果**：库里会有「日程带着完成记录」的行。所有读完成状态的地方都要先看生效类型，这由决策 2 的两个类型保证。

### 决策 11：到点后由前端定时重读，不在前端重写判定

- **选择**：进行中、已结束、已逾期都由 core 给出。页面开着时前端定时重读（首页已有 4 秒轮询；日历和待办页补一个到下一个整分的定时）。
- **理由**：红线 2。前端自己比钟点，就会有两份规则。
- **后果**：状态最多晚一分钟出现。示例数据源（`api/demo.ts`）要照着 core 的规则实现一遍，用同一组用例核对（和 022 的重复写法一样）。

### 决策 12：去掉「父任务借用子任务的钟点」

- **选择**：`schedule::borrow` 和 `effective_from = "children"` 去掉（U19）。
- **理由**：钟点现在是逾期线。借来的钟点会让父任务在用户没填过的时刻变红。
- **后果**：以前靠借用显示「15:00 前」的父任务，升级后只显示日期。

## 数据模型（SCHEMA_V19，只增）

```sql
ALTER TABLE todos ADD COLUMN kind TEXT NOT NULL DEFAULT 'todo' CHECK(kind IN ('todo','event'));
ALTER TABLE todos ADD COLUMN color TEXT;                       -- NULL = 没存过；日程读成湖蓝
ALTER TABLE todos ADD COLUMN reminders TEXT NOT NULL DEFAULT '[]';   -- JSON 数组

UPDATE todos SET kind = 'event'
 WHERE parent_id IS NULL AND start_day IS NOT NULL AND end_day IS NOT NULL;

UPDATE todos SET reminders = json_array(remind_minutes)
 WHERE remind_minutes IS NOT NULL;
```

- 之后由 `todo_repo::backfill_kind_fields`（照 022 的 `backfill_repeat`）从 `sync_ops` 补读旧版本跳过的 `kind`、`color`、`reminders`：每条待办每个字段取时间戳最新的合法写法，比 `sync_field_clock` 里现有的新才更新列和时间戳。合法的条件与 `sync_merge` 一致，用同一个函数判断。
- 与 `user_version = 19` 同一事务，`MAX_VERSION` 升到 19。V1–V18 不动。
- `start_period`、`remind_minutes`、`status`、`completed_at`、`completed_day` 等列原样保留。
- 不加索引：`kind` 只有两个取值，筛选都伴随日期条件，已有 `idx_todos_first_day`、`idx_todos_last_day`。
- **要改的查询**（`todo_repo`）：
  - `open_roots`、`open_through`：`status='open'` 放宽成「或 `kind='event'`」，由 core 再按生效类型筛。否则旧数据里打过勾的日程读不出来。
  - `completed_between`、`legacy_completions_through`：照常取，core 丢掉生效类型是日程的。
  - `ordinary_counts_through`：在 SQL 里聚合，要加「不是日程」的条件。这里要用到「生效类型」的 SQL 写法（`kind='event'`、顶层、起止都有日期、没有未删除的子任务），和 core 的纯函数用同一组用例对照，保证两处一致。
  - `occurrence_repo` 里按天数完成记录的那条（直接 `COUNT(*)`）：同样要排除日程，否则 M18 那种带着旧记录的重复日程会被数两遍。
  - 新增 `events_between(from, to)`：`kind='event'` 且未删除，重复的全取，不重复的按结束日期落在区间内取。统计和热力图用。
- 迁移 SQL 先在内存库上试跑（切片 1 的第一件事），再写正式的迁移测试。

## 旧写法还留在哪些地方

`period` 和 `remind_minutes` 不只在 `todos` 的列里。下面每一处都要能继续读，只有新的写入入口（命令行参数、`--stdin`、助手动作参数、Tauri 命令参数）拒绝旧写法。

| 位置 | 里面有什么 | 怎么处理 |
|---|---|---|
| `todos.start_period`、`remind_minutes` | 旧值 | 列不动。`start_period` 读取时丢掉；`remind_minutes` 只在回放旧变更时用 |
| `todo_occurrences.schedule` | 每次完成时的时间快照（JSON），可能带 `period`、只有开始 | 读取时走同一个换算；不改写 |
| `sync_ops.patch`、`sync_field_clock` | 旧变更原文和各字段的时间戳 | 回放时旧写法照常接受；`schedule` 的解析仍认 `period` |
| `assistant_drafts.payload` | 还没确认的卡片参数 | 确认时按兼容规则换成新写法再写入（测试 J7） |
| `assistant_commits.undo` | 撤销用的操作前字段，键名是 `remind_minutes` | 撤销时认旧键，恢复成一个元素的 `reminders` |
| `aiolist://new/todo` 的地址 | `start`、`period`、单个 `remind` | 前端解析继续认旧参数（测试 K1.8），生成只用新参数 |

所以 `Schedule` 的反序列化要分两个：对外的新写法（拒绝 `period`），和读旧数据用的宽松写法。两者不能共用一个类型，否则不是新入口放进了旧写法，就是旧数据读不出来。

## 「有记录才算完成」写在哪些地方

日程是第三种情况：没有完成记录，但已经结束。现有代码里默认「完成 = 有记录」的地方，切片 2、3、4 要逐个过：

- `repeat.rs` 的 `instance`（有记录 → 完成）和 `current`（跳过已完成的各次）
- `todo_service/repeat_write.rs`：按有没有记录决定写不写、能不能取消完成
- `todo_view.rs`：只看 `status == Done`
- `stats.rs` 的 `entries`：要求完成状态、完成日、完成时刻都在
- `occurrence_repo` 的按天计数、`todo_repo` 的 `status='done'` 查询
- `sync_merge` 的 `completion`：只接受「没完成且字段为空」或「已完成且字段齐全」。日程不写这个字段，这里不用改，但日程收到旧版本写来的 `completion` 时要照常存下
- 前端：`model/tasks.ts`、`model/groups.ts`、`calendar/source.ts`、`api/types.ts` 的 `TodoStatus`

做法是不加第三种 `status`：日程的 `status` 恒为 `open`，另给 `event_state`。这样旧调用方不会读到不认识的状态值，代价是上面每一处都要先看类型再看状态。

## 两台设备同时操作

| 甲 | 乙 | 合并后 |
|---|---|---|
| 把待办改成日程 | 改标题 | 都生效 |
| 把待办改成日程 | 给它加子任务 | `kind` 是日程，但读成待办（到期取结束）；子任务删掉后变回日程 |
| 把待办改成日程 | 打勾 | 是日程，勾留在库里不读；改回待办时显示已完成 |
| 把待办改成日程（15:00–16:00） | 把到期时间改成 17:00 | `kind` 和 `schedule` 各自后写生效。若是日程配上只有结束的时间，读成待办；用户再改一次即可 |
| 提醒改成 [0, 15] | 提醒改成 [1440] | 后写的整个生效 |
| 新版本改提醒 | 旧版本改提醒（`remind_minutes`） | 新版本的生效，旧版本的不再理会 |
| 新版本改颜色 | 旧版本改时间 | 都生效；旧版本看不到颜色 |
| 旧版本给日程打勾 | — | 新版本存下 `completion` 但不读，仍按时间算 |
| 旧版本把一条从「只填开始」改成起止都填 | 新版本没动过它 | 没收到过 `kind`，重新推断成日程 |
| 旧版本把一条改成起止都填 | 新版本已经改过它的时间（`kind` 已写成 todo） | 仍是待办，到期取结束 |

## 各层落位

按 AGENTS.md 的清单。

| 层 | 内容 |
|---|---|
| domain | `TodoKind`；`Todo` 增 `kind`、`color`、`reminders`，去掉 `remind_minutes`；`ScheduleStart.period` 只在解析旧变更时保留，不再序列化输出；`DayPeriod` 留给回放用 |
| storage | `SCHEMA_V19`、`backfill_kind_fields`；`todo_repo` 读写三列、上面列出的查询调整、`events_between`；`LegacyFields` 带上 `remind_minutes` |
| core · 规则 | 新文件 `kind.rs`（纯函数）：生效类型和时间、按类型校验、换类型的时间换算、日程状态、逾期、提醒的整理和时刻。`context_service::local_now`。`schedule.rs` 去掉 `borrow`，`remind_at` 改成 `remind_times` |
| core · 读取 | `repeat.rs` 的 `plain`、`instance`、`expand` 接入换算，日程的 `occurrence.state`；`todo_view.rs` 的视图字段、排序、按日计数、汇总；`todo_service` 各查询 |
| core · 写入 | `CreateTodoInput`、`EditTodo` 增 `kind`、`color`、`reminders`；`create`、`save_edit`（含换类型）、`set_done_tx` 拒绝日程、`move_todo`、`set_parent`、默认提醒；`todo_service/repeat_write.rs` 里日程不写完成记录 |
| core · 同步 | `sync_merge::todo_field` 三个新字段；没收到过 `kind`、`reminders` 时的推断（照 `planned_day` 那一段）；`local_change` 写变更时带上 `kind` |
| core · 统计 | `stats.rs`、`stats_service.rs`：日程一路取数、`event_count`、按时率和连续天数的分母；`todo_service::heatmap_on`、`completion_counts` |
| core · 助手 | `actions/mod.rs` 的参数说明和提示；`actions/write.rs`、`write/details.rs` 的卡片字段、提议时的校验、撤销；`actions/read.rs`、`read/extended.rs` 的查询结果；`actions/navigation.rs` 的地址；`actions/labels.rs`；`dashboard-assistant/src/prompt.rs` |
| protocol | `SCHEMA_VERSION = "18"` 与历史说明 |
| cli | `todo_cmd.rs`：`--kind`、`--due`、`--color`、`--remind` 多值、`list --kind`、文字输出、`--stdin`；`coverage.rs`：`PACKED`、`REMIND`、三种新的弄坏自测 |
| tauri | `todo_commands.rs`：参数透传，不含规则；不加新命令 |
| frontend | 见下一节 |
| tests | 见 [test-cases.md](test-cases.md)；链路测试进 `apps/cli/tests/integration.rs` |

写入入口仍是 `todo_service::write` + `local_change`：每条变更写 activity log，提交后刷新一次快照。小组件快照的内容不含待办，字段不变。

## 前端：画板对应的文件

路径都在 `apps/desktop/src/next/` 下。

| 画板 | 要改的 | 要新增的 |
|---|---|---|
| `GlassSplitTodoNew` | `sheet/TodoSheet.tsx`（到期一行、去掉全天、开始、结束、时段）、`sheet/ui.tsx`（`SheetContent` 的标题位能放切换）、`sheet/schedule.ts`（草稿从两头变成按类型）、`sheet/value.ts`、`sheet/types.ts`、`shell/useSheets.tsx`、`shell/sheetStore.ts`、`sheet/samples.ts` | 顶栏的「待办｜日程」切换（样子照 `settings/model/choices.tsx` 的 `SegmentBar`） |
| `GlassSplitEventNew` | `sheet/TodoSheet.tsx`（日程的布局、颜色行）、`sheet/CreateSheet.tsx` 和 `sheet/ui.tsx` 的 `TypeTabs`（五个页签）、`sheet/ColorPicker.tsx`（复用 `ColorDots`、`ColorPalette`）、`shell/BottomNav.tsx`（日历图标提出来） | 共用的日历图标组件 |
| `GlassSplitRemind`、`GlassSplitRemindCustom` | `sheet/TodoSheet.tsx` 的提醒行、`sheet/schedule.ts`（`REMIND_CHOICES`、`remindText`、`canRemind`） | `sheet/RemindDrawer.tsx`，用主会话提供的小抽屉和多选胶囊；`sheet/remind.ts`（纯函数：值的写法、时刻说明、自定义换算、上限） |
| `GlassSplitHome` | `home/TaskCard.tsx`（行首可以换成图标）、`home/TaskChips.tsx` 和 `model/types.ts`（状态、地点两种胶囊）、`model/tasks.ts`（`taskChips`、`summarize`、`applyDone`）、`home/Hero.tsx`、`home/TodayCard.tsx`、`model/groups.ts`、`model/heatmap.ts`（连续天数改用后端的）、`home/TaskDetailDialog.tsx` | — |
| `GlassSplitCalendar` | `calendar/DayList.tsx`、`calendar/source.ts`（`entryKind` 改看 `kind`）、`calendar/DayCell.tsx`（读屏文字）、`calendar/DayPopover.tsx`、`calendar/calendar.css`（色块用日程的颜色）、`calendar/useCalendar.ts`（日程不能勾、定时重读）、`model/schedule.ts`（待办只写钟点） | — |
| `GlassSplitTodoNoDue`（12-29 补） | `sheet/TodoSheet.tsx`（到期行两枚空胶囊、提醒行变灰不可点）、`sheet/ui.tsx` 的 `ValueRow`（不可点的样子） | — |
| `GlassSplitCalNew`（12-29 补） | `sheet/CreateSheet.tsx`、`sheet/ui.tsx` 的 `TypeTabs`（五个等宽页签，高 42、圆角 21、间距 6） | — |
| 六张都涉及 | `api/types.ts`、`api/source.ts`、`api/demo.ts`、`api/demoCalendar.ts`、`todo/form.ts`、`links/parse.ts`、`links/useLinks.tsx`、`assistant/Cards.tsx`、`assistant/format.ts`、`assistant/fake/*`、`assistant/demo/boards.ts`、`stats/source.ts`、`stats/describe.ts`、`stats/reports.tsx`、`todo/TodoPage.tsx`（不列日程）、`todo/PickRow.tsx` | — |

前端要一起清掉的重复：「上午、下午、晚上」的文字现在有四份（`sheet/schedule.ts`、`model/schedule.ts`、`assistant/format.ts`、`assistant/fake/understand.ts`），`links/parse.ts` 另有一份键名；`sheet/types.ts` 里重复声明的 `Schedule`。

画板里没画、实现时按 spec 做的状态：没填到期时间的待办面板、只填日期、日期和时间选择器展开、编辑状态、全天日程、色盘展开、提醒一个都不选、提醒到 5 个、首页里已结束的日程、整月展开的日程色块、点开某一天的小卡片里的日程行。每一处在切片交回时截图，写进 tasks.md 的实施记录，交用户过目。

画板之间有几处对不上（`GlassSplitCalendar` 里今天是 26 号但 27 号的站会已经结束；「接下来」12 月 31 日的顺序），按 spec 的规则做，不照画板的示例数据。

## 切片

顺序和并行关系如下。后端每片交回后由主导会话核对 diff、复跑门禁；前端同理。跑 Rust 门禁套 `lockf -k /tmp/aiolist-rust-gate.lock`，前端门禁套 `lockf -k /tmp/aiolist-frontend-gate.lock`，测试前把 `DASHBOARD_WIDGET_SNAPSHOT_PATH` 设到临时目录。

| 片 | 内容 | 谁做 | 依赖 | 门禁 | 测试组 |
|---|---|---|---|---|---|
| 1 | 存储和规则：V19 迁移与补读、domain 新类型（旧字段先留着）、`kind.rs` 纯函数、`local_now` | Codex | — | `check.sh rust`；这时没有入口能写出日程，现有行为不变 | A、B、C |
| 2 | 读取：换算接进全部查询、视图字段、排序、按日计数；协议升到 18 | Codex | 1 | `check.sh rust`；造数据直接写库，走遍全部查询 | E、G |
| 3 | 写入和同步：新建、修改、换类型、拒绝打勾、改期、默认提醒；`sync_merge`；去掉 `remind_minutes`；Tauri 透传 | Codex | 2 | `check.sh rust`；两库一服互见 | D、H |
| 4 | 统计和热力图 | Codex | 2 | `check.sh rust` | F |
| 5 | 命令行：参数、文字输出、`--stdin`、链路测试、`PACKED` | Codex | 3 | `check.sh rust`、`check.sh coverage` | I |
| 6 | 助手：动作参数、卡片、提示词、地址、撤销、门禁的弄坏自测 | Codex | 5 | `check.sh rust`、`check.sh coverage` | J |
| 7 | 前端数据层：类型、数据源、示例数据、`model/`、`sheet/value.ts`、地址解析、共用图标 | Opus | 契约（spec）；主会话的小抽屉提交已并入 | `check.sh frontend` | K1 |
| 8 | 面板和提醒抽屉；助手卡片 | Opus | 7 | `check.sh frontend`；390×844 对照四张画板 | K2、K3 |
| 9 | 首页、日历、统计、待办页的日程行 | Opus | 7 | `check.sh frontend`；390×844 对照两张画板 | K4 |
| 10 | 收尾：`check.sh full`、链路测试、截图对照、模拟器验收、文档状态 | 主导会话 | 全部 | `check.sh full` | L |

**可以并行的**：

- 3 和 4：都只依赖 2，文件不重叠（3 动 `todo_service` 的写入、`sync_merge`；4 动 `stats*.rs` 和 `todo_repo` 的统计查询）。两个 Codex 各用自己的工作树，先交回的先合。
- 7 和 2–6：前端数据层只依赖 spec 里的契约，用示例数据源开发，不用等后端。
- 8 和 9：都只依赖 7，一个在 `sheet/`、`shell/`、`assistant/`，一个在 `home/`、`calendar/`、`stats/`、`todo/`。

**不能并行的**：1 → 2 → 3；5 → 6（都改 `coverage.rs`、`integration.rs`、`actions/`）。

**前端开工的前提**：主会话把「小抽屉 + 单选多选胶囊」组件提交到 `claude/loving-spence-81f148` 之后，先把合并分支并进本分支，再开切片 7。

**模拟器**：AVD `aiolist_test` 是几个会话共用的。切片 10 要用之前先在报告里说，由主会话安排，不自己装包。

## 红线核对

| 红线 | 核对 |
|---|---|
| 1 SQL 只在 storage | 迁移、补读、新查询都在 `dashboard-storage`。「生效类型」的 SQL 写法在 `todo_repo`，和 core 的纯函数用同一组用例对照 |
| 2 业务只在 core | 类型推断、换算、逾期、日程状态、提醒时刻、默认提醒、统计口径都在 core。前端只显示 `event_state`、`is_overdue`，不自己比钟点；示例数据源重复了一份规则，用同一组用例核对 |
| 3 前端不碰数据库 | 只调用 Tauri command，没有新命令 |
| 4 变更留痕并刷新快照 | 写入沿用 `todo_service::write` + `local_change`。日程到点不是变更，不写、不刷新 |
| 5 Domain 零基础设施依赖 | 新类型只依赖 serde |
| 6 时间边界 | 「今天」和「现在」只取自 `context_service`；日期和钟点都是本地的，不换算时区；`completed_at` 仍存 UTC。现状是待办的生产代码用的是 `local_today`，`local_today_range` 只有定义和一处测试在用；本包沿用 `local_today` 这一路并在同一个文件里加 `local_now`，不改 AGENTS.md 的写法（要不要改由主会话定） |
| 7 迁移只增不改 | 只新增 V19；不改已有列里的数据 |
| 8 AI 协议 | 升到 18，有字段替换，迁移说明见 spec MODIFIED-9 |
| 9 库代码禁 unwrap/expect | 遵守 |

## 风险

- **漏掉换算的读取点**：会把「只填开始」的旧待办显示成没有到期时间，或把带着旧完成记录的日程显示成已完成。用决策 2 的两个类型防住；测试 E 组让 M1–M21 的每一行走遍所有查询。
- **收 `today` 的函数很多**：改成收「现在」时漏一处，那一处的逾期就还是按天。全仓搜索 `today: &str` 逐个过，C 组的表逐行断言。
- **历史统计会变**（U4）：升级后完成数变多、热力图变深。用户确认前不实现切片 4。
- **真实模型选错类型**（U36）：「三点开会」建成待办，或「三点前交报告」建成日程。只能在模拟器上用真实模型验，用到密钥，本包的自动测试覆盖不到。
- **和同时进行的会话重叠**：主会话在改重复面板和小抽屉（`sheet/RepeatPicker.tsx`、`motion/`、`sheet/ui.tsx`）。本包的切片 8 也改 `sheet/TodoSheet.tsx`、`sheet/ui.tsx`，开工前先并入。
- **020 排在后面**：本包定下的 `remind_times`、默认提醒、09:00 基准，020 都要用。020 的 spec 里有三处和本包不一致（见 spec「给 020 的输入」），由 020 的会话改。
- **旧版本设备**：看到的日程能打勾、看不到颜色和多个提醒。约定都升级后再用。
- **`todo_repo` 按列的序号读**：`COLS` 是一份列清单，`map` 里用序号取值（`remind_minutes` 现在是第 18 个），`upsert` 逐列手写。加三列时清单、序号、写入三处要一起改，漏一处就读错列或写丢。A1、A6 和「写入再读出一致」的用例能拦住。
- **同步字段重名**：`reminders`、`color` 这两个字段名特殊日已经在用，`sync_merge` 按实体类型分发。待办的这两个字段取值规则不同（待办的 `reminders` 是分钟数，上限 527040），不能直接复用特殊日的校验。
- **撤销要认新字段**：助手的撤销按字段的时间戳判断「之后有没有被别人改过」，现在监视的是 `remind_minutes`、`schedule` 等八个字段。要换成 `reminders` 并加上 `kind`、`color`；换类型同时改了 `kind` 和 `schedule`，撤销时要像重复规则那样整组检查、整组恢复，不能只恢复一半。
- **前端没有点击交互的组件测试**：现在只有 `renderToStaticMarkup`。抽屉的确定与放弃、切换类型这类交互，测试覆盖的是纯函数和状态函数，点按手感靠截图和模拟器。
