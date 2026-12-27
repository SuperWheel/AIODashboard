# Spec 014: 统计与日历查询、搜索、批量删除

> 协议影响：`meta.schema_version` "10" → "11"，只增。数据库不变（仍为 V12）。

## 给前端的契约

命令参数 camelCase，返回字段 snake_case；出错时 reject 一个中文字符串。

```ts
type StatsScope = "week" | "month" | "year";
type DayBand = "early" | "morning" | "afternoon" | "evening";   // 早上 0–9、上午 9–12、下午 12–18、晚上 18–24
type Level = 0 | 1 | 2 | 3 | 4;

interface StatsReport {
  scope: StatsScope; rolling: boolean;
  from: string; to: string;          // 整段时间；本周、本月、今年的 to 可以晚于今天
  today: string;
  done_count: number; on_time_count: number; late_count: number;
  on_time_rate: number | null;       // 0–100 的整数；一件都没完成时为 null
  open_count: number;                // 剩余 / 未完成，= open_items.length
  planned_count: number;             // done_count + open_count
  active_days: number;               // 有完成的天数
  current_streak: number | null;     // 到今天为止；这段时间不含今天时为 null
  longest_streak: number;
  average_done: number;              // 周、月是日均，年是月均；一位小数

  series: {                          // 周、月逐日；年逐月
    key: string;                     // "2026-12-24" 或 "2026-12"
    done_count: number; on_time_count: number; late_count: number;
    on_time_rate: number | null;
    is_future: boolean;
  }[];
  time_heatmap: { weekday: number; band: DayBand; done_count: number; level: Level }[];  // 28 格；1 = 周一
  busiest_band: DayBand | null;
  day_heatmap: { day: string; done_count: number; level: Level; is_future: boolean }[];  // 逐日连续
  weekday_average: { weekday: number; average: number }[];   // 7 项，一位小数
  busiest_weekday: number | null;
  tags: {
    tag_id: string | null;           // null = 其他，排最后
    name: string; color: string;
    done_count: number;
    percent: number;                 // 整数，全部相加为 100
  }[];
  open_items: TodoView[];            // 待处理的事项，延期的在前
  words: { word: string; count: number }[];   // 至多 60 个，次数多的在前
  records: {
    best_day: { day: string; done_count: number } | null;
    best_month: { month: string; done_count: number } | null;
    longest_streak: { days: number; from: string; to: string } | null;
  };
}

interface CompletedItem {
  id: string; title: string; parent_id: string | null;
  completed_day: string;
  completed_time: string;            // 本地 "21:10"
  weekday: number; band: DayBand;
  tag_id: string | null;             // 已按父任务补上，与 tags 的归类一致
  on_time: boolean; late_days: number;
}

interface DayCounts {                // 原有字段不变，新增后四项
  day: string;
  planned_count: number; open_count: number; done_count: number; carried_count: number;
  total_count: number;               // 与当天 DayAgenda.total_count 相同
  level: Level;                      // 由 total_count 分档
  has_open: boolean;                 // 还有没做完的
  special_days: SpecialDayView[];
}
```

| 命令 | 参数 | 返回 |
|---|---|---|
| `stats_report` | `{ scope, rolling?: boolean, anchor?: string, weekStart?: "monday" \| "sunday" }`；`anchor` 是那段时间里的任意一天，缺省今天，不能与 `rolling` 同时给 | `StatsReport` |
| `stats_completed` | `{ from, to }`，至多 366 天 | `CompletedItem[]`，最近完成的在前。点开折线、热力格、扇形的小窗由它筛选 |
| `todo_range_summary` | `{ from, to }`，至多 124 天 | `DayCounts[]`。月历连着前后两个月一起读时用它 |
| `todo_month_summary` | `{ month }` | `DayCounts[]`，增加了字段 |
| `todo_set_deleted_many` | `{ ids: string[], deleted: boolean }` | `Todo[]` |
| `todo_search` | `{ query, limit?: number }`，缺省 50，至多 200 | `TodoView[]` |

整月展开、当天清单、单周视图用 012 的 `todo_calendar` 与 `todo_day_agenda`，已含「没有日期、在这一天完成」的待办和特殊日。

## ADDED

### ADDED-1：统计时间段

- **要求**：自然周取包含 `anchor` 的 7 天，`weekStart` 缺省为 `monday`（周一至周日），选 `sunday` 时为周日至周六，月、年和滚动窗口忽略该参数，`weekday` 仍以周一为 1。
- **要求**：月、年为自然月、自然年。最近一周、一月、一年分别是最近 7 天、30 天、含本月的 12 个自然月，止于今天。
- **要求**：段的开始不能晚于今天。
- **验收**：纯函数测试覆盖跨年的周、2 月、闰年、滚动窗口跨年、未来拒绝。

### ADDED-2：完成、按时与未完成

- **要求**：完成按 `completed_day` 计入，含子任务；已删除的、父任务已删除的不计。
- **要求**：按时 = 没有生效日期，或 `completed_day` 不晚于生效的最后一天；否则为顺延，`late_days` 为差值。子任务用生效的时间安排。
- **要求**：未完成只含顶层：未完成、第一天不晚于 `to`，且最后一天不早于 `from`；段内含今天时不要求后者。次序：延期的在前（延期久的先），其余按日期与时间。
- **要求**：`done_count` = `on_time_count` + `late_count`，且等于 `series`、`day_heatmap`、`time_heatmap`、`tags` 各自的合计。
- **验收**：设计稿的数字（68 + 12、5）能由造出的数据得到；上述合计关系在随机数据上成立；取消完成后减少。

### ADDED-3：序列、热力图与连续

- **要求**：序列与日热力图覆盖整段，未来部分 `is_future` 为真、数量为 0。日热力图分档：0、1–2、3–4、5–6、7 以上。
- **要求**：时段热力图的档位 = 数量 × 4 ÷ 本段最大格，向上取整；0 件为 0 档。时段取 `completed_at` 的本地时刻，星期取 `completed_day`。
- **要求**：`busiest_*` 取最大者，相同取较早的一个，全为 0 时为 null。
- **要求**：平均只除以已过去的天数、月数或该星期几已出现的次数。
- **验收**：测试覆盖边界时刻 00:00、09:00、12:00、18:00；空数据；段内只过了一天；首页热力图与本命令同一段的数量一致。

### ADDED-4：标签分布

- **要求**：按归类后的标签计完成数。标签不存在或已删除归「其他」（名称「其他」，颜色 `#B4BAC5`）。按数量从多到少，「其他」最后，数量为 0 的不列。
- **要求**：百分比用最大余数法取整，相加为 100；没有完成时返回空数组。
- **验收**：测试覆盖取整、已删除标签、子任务借用父任务的标签、全部没有标签。

### ADDED-5：词频

- **要求**：每个完成的条目，把标题按空白与标点切开；去掉「第 N 单位」「N 单位」和单独的数字；剩余 2–10 个字符的片段各计一次，同一标题内重复的只计一次。英文不分大小写合并，显示最近一次的写法。
- **要求**：次数多的在前，相同按字符序；至多 60 个。
- **验收**：测试覆盖设计稿例子、全角标点、纯数字、长句、大小写合并。

### ADDED-6：纪录

- **要求**：段内完成最多的一天、最多的一个月、最长连续及其起止。相同取较近的一个；没有完成时为 null。

### ADDED-7：日历区间汇总

- **要求**：`total_count`、`has_open` 与同一天 `DayAgenda` 的 `total_count`、`done_count` 一致。特殊日取自 013 的「某一天有哪些」。
- **要求**：一次读取，不逐天查库。
- **验收**：跨月区间逐日与 `day_agenda` 比对一致；含没有日期而在当天完成的、跨天的、`child_due` 的条目。

### ADDED-8：批量删除与恢复

- **要求**：同一事务，任一编号不存在则全部不做，至多 500 个。同时选了父任务和它的子任务时，只对父任务写变更，子任务随之隐藏或恢复。重复删除幂等。
- **要求**：每条有活动记录，提交后刷新一次快照。
- **验收**：core 测试覆盖父子同选、回滚、幂等、恢复后子任务仍在。

### ADDED-9：搜索待办

- **要求**：在标题、备注、地点里找，忽略大小写，查询去首尾空白后不能为空；`%`、`_` 按普通字符。已删除的、父任务已删除的不出现。子任务命中时返回子任务本身。
- **要求**：标题命中的在前，再按日期从近到远，没有日期的在后。
- **验收**：core 测试覆盖各字段、特殊字符、排序、上限。

### ADDED-10：CLI

- **要求**：`dashboard stats report --scope week|month|year [--rolling | --anchor <日期>] [--week-start monday|sunday]`、`stats completed --from --to`、`todo summary --from --to`、`todo delete-many <ID>...`、`todo restore-many <ID>...`、`todo search <文字> [--limit N]`，都支持 `--json`。
- **验收**：`integration.rs` 覆盖各命令与 `schema_version = "11"`。

## 非本变更范围

- 界面；中文分词；导出；番茄钟与旧打卡数据的统计；日期跳转、日期推算（纯前端计算）。
