# Design 016: 待办和日程的重复

> 主会话受用户委托代定（2026-12-28），待用户复核。代码现状指 `claude/loving-spence-81f148` 的 `e4905e4`：数据库 V14，CLI 协议 13。

## 关键决策

### 决策 1：完成只写记录，不改待办；现在该做哪一次在读取时算

- **选择**：`schedule` 存起点，`repeat` 存规则，每次完成存一条记录。现在该做的那次、漏掉的、以后的，都由这三样和今天算出来。
- **理由**：
  - 完成与改时间写的是不同字段，两台设备同时做，两边都保留。
  - 下一次不用任何设备去生成，过零点也不写数据，与 010 决策 2、013 决策 2 一致。
  - 始终从起点推算，1 月 31 日的每月重复不会在 2 月之后变成 28 日。
- **否决：完成时把日期改到下一次**（主会话最初的想法）。界面效果相同，但 `schedule` 是整体后写生效（012 决策 2），会出现：

| 两台设备同时 | 改日期的做法 | 本设计 |
|---|---|---|
| 手机打勾，电脑把 9:00 改成 10:00 | 手机后写：改的时间丢了。电脑后写：日期退回，做完的又变成没做 | 都生效 |
| 手机给子任务打勾，电脑完成父任务 | 子任务的「完成」晚于「重置」，下一次一开始就是做完的 | 子任务记在那一次，下一次仍是没做 |
| 两台都完成同一次 | 日期一致，记录要另外去重 | 同一个字段，自然只有一条 |

- **否决：每一次生成一条新待办**。两台设备会各生成一条；附件、子任务要跟着复制；改标题要改很多条。
- **后果**：库里的 `schedule` 不能直接当作「现在的日期」。所有读取都要先换算（决策 4），这是本包最容易漏的地方。

### 决策 2：完成记录是待办的合并字段，不是新实体

- **选择**：变更里写 `{"occurrence:2026-12-28": {...}}`，实体仍是 `todo`。本机落到 `todo_occurrences` 表，主键（待办，日期）。
- **理由**：
  - 沿用现有的按字段后写生效，字段名就是去重的依据，不需要新的合并规则。
  - **旧版本不会丢数据。** `apply_remote_page` 遇到不认识的字段会跳过，但变更原文已存进 `sync_ops`，升级时能补读；遇到不认识的实体类型则整条不存，而拉取位置照样前移，升级后也拿不回来。
- **否决**：新实体，编号由待办和日期拼成。去重效果相同，但有上面的丢失问题，要靠重置拉取位置补救。
- **后果**：每天重复的待办一年多约 365 行字段时间戳，合并该待办时要一起读出。个人规模可接受，测试 J3 会量耗时。
- **后果**：两台设备在不同的日子勾了同一次，以后写的为准。可能把「按时」记成「顺延」，件数不会多。

### 决策 3：下一次的日子到了，漏掉的那次就让位

- **选择**：现在该做的 = 第一天不晚于今天的最近一次；它做完了才是之后的下一次。
- **理由**：今天的会议、吃药和提醒不能因为昨天漏勾就不见。每次互相独立，也不需要「做完旧的要不要跳过今天」这类规则。
- **否决**：停在最早漏掉的一次。漏一次之后，后面各次的提醒都不再给出。
- **后果**：每天重复的不会显示延期；每周、每月、每年的最多延期到下一次之前。

### 决策 4：在取数层换算，已有规则不改

- **选择**：新文件 `core/repeat.rs`，把一条重复待办展开成若干个普通的 `TodoNode`，每个带着那一次的时间、状态和 `occurrence`。`placement`、`overdue_days`、`project`、`day_agenda`、`remind_at` 仍只看到普通待办。
- **理由**：012 的归属、逾期、父子借用等规则不用各写一份重复版。
- 展开有三种要求：只要 `current`（详情、搜索、近期待办）；`current` 加已完成（范围列表、统计）；全部（某天、日历）。
- 需要改动已有规则的只有两处：顺延组排除 `missed`；`missed` 不算逾期、没有 `remind_at`。
- **后果**：现在 `get_todo`、`lookup`、`parent_of`、`children_of` 直接给出数据库里的行。实现时把「原始行」和「某一次」分成两个类型，写入只收前者，读取只给后者，漏了换算就编译不过。

### 决策 5：`repeat` 单独一个字段，不放进 `schedule`

- **选择**：与 `schedule` 平级。规则或日期变化时，两个字段写在同一条变更里，时间戳相同。
- **理由**：旧版本的 `Schedule` 不接受未知键，放进去会让旧版本跳过整个时间安排，变成没有日期。
- **后果**：一台改规则、另一台改时间同时发生，可能是新规则配旧起点，例如「每月」落在原来的 7 日而不是 4 日。结果仍然一致，用户再改一次即可。

### 决策 6：记录里存当时的时间安排

- **选择**：记录含 `schedule`（那一次生效的时间），不含标题和标签。
- **理由**：按时与否、过去日历上的时间，不该因为以后改了时间而变。标题和标签沿用现在的值，与普通待办改名后的统计一致。
- **后果**：改了起点或停止重复之后，历史仍能显示。

### 决策 7：开启和停止重复时，把已有状态搬过去

- 不重复 → 重复：已完成的 `completion` 变成那一次的记录，`completion` 改为未完成。子任务同理。
- 重复 → 不重复：起点改为这一次；子任务在这一次的记录搬回 `completion`。父任务的历史记录不动。
- **选择**：都在同一事务里写成明确的变更，读取时不用猜。
- **例外**：旧版本完成了重复待办，或两台设备同时一台打勾、一台开启重复，会出现「有规则且 `completion` 是完成」。读取时把它当作完成日那天该做的一次；同一次已有记录时以记录为准。子任务同理，用父任务的规则对应。

### 决策 8：完成时必须说明是哪一次

- **选择**：界面总是传 `occurrence`；命令行和 AI 可以省略，省略时固定指今天该做的那次，不是「下一个没做完的」。
- **理由**：连点两下、网络重试、AI 重复调用，都不会把明天的也勾掉。

## 数据模型（SCHEMA_V15，只增）

```sql
ALTER TABLE todos ADD COLUMN repeat TEXT NOT NULL DEFAULT 'none'
  CHECK(repeat IN ('none','daily','weekly','monthly','yearly'));

-- 只存已完成的；取消完成删行，时间戳留在 sync_field_clock。记录可先于待办到达，不设外键。
CREATE TABLE todo_occurrences (
  todo_id TEXT NOT NULL, day TEXT NOT NULL,
  completed_at TEXT NOT NULL, completed_day TEXT NOT NULL, schedule TEXT NOT NULL,
  PRIMARY KEY(todo_id, day)
);
CREATE INDEX idx_occurrences_completed ON todo_occurrences(completed_day);

-- 补读旧版本跳过的字段：先定每个字段的最新时间戳，再按它取值
INSERT INTO sync_field_clock(entity_id, field, hlc)
SELECT o.entity_id, e.key, MAX(o.hlc) FROM sync_ops o, json_each(o.patch) e
WHERE o.entity_type='todo' AND (
  (e.key='repeat' AND e.value IN ('none','daily','weekly','monthly','yearly'))
  OR (e.key GLOB 'occurrence:[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
      AND date(substr(e.key,12)) = substr(e.key,12)
      AND (e.type='null' OR (e.type='object'
        AND json_type(e.value,'$.completed_at')='text'
        AND json_type(e.value,'$.completed_day')='text'
        AND json_type(e.value,'$.schedule')='object'))))
GROUP BY o.entity_id, e.key;

UPDATE todos SET repeat = (
  SELECT json_extract(o.patch,'$.repeat') FROM sync_ops o
  JOIN sync_field_clock c ON c.entity_id=o.entity_id AND c.field='repeat' AND c.hlc=o.hlc
  WHERE o.entity_id=todos.id)
WHERE id IN (SELECT entity_id FROM sync_field_clock WHERE field='repeat');

INSERT INTO todo_occurrences(todo_id, day, completed_at, completed_day, schedule)
SELECT o.entity_id, substr(e.key,12), json_extract(e.value,'$.completed_at'),
       json_extract(e.value,'$.completed_day'), json_extract(e.value,'$.schedule')
FROM sync_ops o, json_each(o.patch) e
JOIN sync_field_clock c ON c.entity_id=o.entity_id AND c.field=e.key AND c.hlc=o.hlc
WHERE e.key GLOB 'occurrence:*' AND e.type='object';
```

- 与 `user_version = 15` 同一事务，版本上限升到 15，V1–V14 不动。
- 以上 SQL 已在内存库上试跑：取最新的合法值，跳过非法规则、2 月 30 日和缺字段的记录，取消过的完成不会复活。试跑只建了 V9–V11 的表，正式的迁移测试见 A 组。
- SQL 只检查结构。`schedule` 内部是否合法由写入方保证，读取时解不开的记录跳过，不让整页读不出。
- `candidates`、`open_through` 按日期筛选，会漏掉起点很早的重复待办，要加「或 `repeat` 不为 `none`」；`completed_*`、`active_before` 要合并记录表。

## 各层落位

| 层 | 内容 |
|---|---|
| domain | `TodoRepeat`、`TodoOccurrence`（完成记录）；`Todo.repeat` |
| storage | `SCHEMA_V15`；`occurrence_repo`（按区间、按完成日、按待办取，写入、删除）；`todo_repo` 查询调整 |
| core | 新文件 `repeat.rs`，全是纯函数：第 N 次、某天之后的一次、是否为其中一次、现在该做哪次、展开、起点换算。`todo_service` 完成、编辑、改期、移动父任务；`sync_merge` 两类字段；`stats` 取数；动作清单 |
| protocol | `SCHEMA_VERSION = "14"` 与历史说明 |
| cli | `todo_cmd.rs`：`--repeat`、`--occurrence`、文字输出 |
| tauri | `todo_commands.rs`：参数与返回类型，不含规则 |
| frontend | `api/types.ts`、`model/tasks.ts` 的条目标识；`useTaskList`、日历来源、统计小窗；`TodoSheet`、`useSheets`；`links/parse.ts`；示例数据源 |

写入入口仍是 `todo_service::write` + `local_change`：每条变更写 activity log，提交后刷新一次快照。小组件快照的内容目前不含待办，字段不变，只是照例刷新。动作名沿用 `todo.create`、`todo.edit`、`todo.move`、`todo.done`、`todo.reopen`，活动记录里的 `op_id` 可以查到是哪一次。

### 改日期时的换算

设面板打开时看到的是 `d` 那次，起点第一天是 `a`，提交的第一天是 `x`：

- `x = d` 且规则没变：新起点 = 提交的时间安排整体平移 `a − d` 天，第一天仍是 `a`。
- 否则：新起点 = 提交的时间安排。子任务自己的日期平移 `x − d` 后，再按新起点存。
- 子任务面板显示的是平移后的日期，保存时减回去。

### 两台设备同时操作

| 甲 | 乙 | 合并后 |
|---|---|---|
| 完成 12-28 那次 | 完成 12-28 那次 | 一条记录，时间以后写的为准 |
| 完成 12-28 那次 | 完成 12-29 那次 | 两条都在 |
| 完成 12-28 那次 | 取消 12-28 那次 | 后写的生效 |
| 完成 12-28 那次 | 把 9:00 改成 10:00 | 都生效，记录里仍是 9:00 |
| 完成 12-28 那次 | 把这次改到 12-30 | 12-28 记为完成，12-30 还有一次没做。两边说的已不是同一天，不猜 |
| 完成 12-28 那次 | 改成不重复 | 记录保留；待办停在乙看到的那次，显示没做，再勾会多计一件 |
| 完成 12-28 那次 | 删除整条 | 删除生效，恢复后记录还在 |
| 完成父任务这次 | 新增子任务 | 这次算完成；新子任务从下一次开始出现 |

## 红线核对

| 红线 | 核对 |
|---|---|
| 1 SQL 只在 storage | 新查询在 `occurrence_repo`、`todo_repo`；补读在迁移里 |
| 2 业务只在 core | 推算、换算、展开都在 `repeat.rs`；前端只显示 `state`，不自己算下一次 |
| 3 前端不碰数据库 | 只调用 Tauri command |
| 4 变更留痕并刷新快照 | 沿用现有写入口 |
| 5 Domain 零基础设施依赖 | 新类型只依赖 serde、chrono |
| 6 时间边界 | 「今天」只取自 `context_service::local_today`；各次是本地日期，`completed_at` 存 UTC |
| 7 迁移只增不改 | 只新增 V15 |
| 8 AI 协议 | 升到 14，迁移说明见 spec MODIFIED-6 |
| 9 库代码禁 unwrap/expect | 遵守 |

## 风险

- **漏掉换算的读取点**：会显示几个月前的起点日期。用决策 4 的两个类型防住，再加一条测试，让起点在一年前的待办走遍所有查询。
- **前端按编号认条目**：总览、待办页、日历、统计小窗、左滑、动画都有。漏一处会出现勾一个动两个。`hideRepeat` 留到这部分测完再去掉。
- **与同时进行的会话重叠**：待办页、日历和助手界面都有其他会话在改。前端切片等它们合并后再开始。
- **版本号**：数据库 V15、协议 14、变更包 016 以合并时实际可用的为准。
- **旧版本设备**：升级前只看得到起点那次，日期不会往后走。
