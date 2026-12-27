# Spec 013: 特殊日（生日、纪念日、倒数日）

> 协议影响：`meta.schema_version` "9" → "10"，只增。Schema 影响：SCHEMA_V12，新增 `special_days` 表。
> 同步影响：`sync.protocol/v1` 不变，新增实体 `special_day`。

## 给前端的契约

命令参数 camelCase，返回字段 snake_case；出错时 reject 一个中文字符串。日期为本地 `YYYY-MM-DD`。

```ts
type SpecialDayKind = "birthday" | "anniversary" | "countdown";
interface SpecialDayReminder { days_before: number; time: string }   // 0–30；"09:00"

interface SpecialDay {
  id: string;                        // spd_…
  kind: SpecialDayKind;
  name: string; notes: string;
  day: string;                       // 出生日 / 起始日 / 目标日
  color: string;                     // "#C08424"，返回时一律大写
  repeat: "yearly" | "none";
  reminders: SpecialDayReminder[];
  sort_order: number;                // 0 = 从没手动排过；界面直接用返回的次序
  home_rank: number | null;          // 手动选过首页卡片时的次序，界面请用 home_position
  created_at: string; updated_at: string; deleted_at: string | null;
}

interface SpecialDayView extends SpecialDay {
  occurrence: {
    day: string;                     // 列表里是下一次（含今天）；日历里是所查的那一天
    days_until: number;              // 相对今天；0 = 今天，负数 = 已过
    years: number | null;            // 几岁 / 几周年；倒数日为 null
  };
  elapsed_days: number | null;       // 从 day 到今天的天数（「已经 1095 天」）；day 在今天之后为 null
  is_past: boolean;                  // 不重复且已过
  home_position: number | null;      // 当前在首页第几张（1 起），不在首页为 null
  next_remind_at: string | null;     // 下一个提醒，本地 "2026-12-30T09:00"
}
```

| 命令 | 参数 | 返回 |
|---|---|---|
| `special_day_list` | — | `SpecialDayView[]`，已排好：手动排过的按手动次序，没排过的按离今天远近 |
| `special_day_home` | — | `SpecialDayView[]`，首页要显示的几张，已按显示次序 |
| `special_day_show` | `{ id }` | `SpecialDayView` |
| `special_day_create` | `{ params: { kind, name, day, notes?, color?, repeat?, reminders? } }` | `SpecialDay` |
| `special_day_edit` | `{ id, patch: { name?, day?, notes?, color?, repeat?, reminders? } }`，缺键 = 不改 | `SpecialDay` |
| `special_day_reorder` | `{ ids: string[] }`，拖动后的完整次序 | `SpecialDayView[]` |
| `special_day_set_home` | `{ ids: string[] }`，按点选次序，最多 5 个；空数组 = 恢复默认的前 3 张 | `SpecialDayView[]`（同 `special_day_home`） |
| `special_day_set_deleted` | `{ ids: string[], deleted: boolean }` | `SpecialDay[]` |

日历：`DayAgenda` 增 `special_days: SpecialDayView[]`，`todo_day_agenda` 与 `todo_calendar` 都带。不计入 `done_count`、`total_count`。

## ADDED

### ADDED-1：特殊日实体

- **要求**：id 前缀 `spd`。名称去空白后 1–50 字符；备注纯文字，至多 2000 字符；颜色 `#RRGGBB`，缺省 `#C08424`；日期为合法的 `YYYY-MM-DD`，可以在今天之后。
- **要求**：`repeat` 缺省：生日、纪念日 `yearly`，倒数日 `none`，三种都可以改。类型建好后不能改。
- **要求**：提醒至多 5 个，不能重复，存储时按提前天数从多到少、再按时间排好。
- **验收**：core 测试覆盖缺省值与每条校验。

### ADDED-2：下一次与年数

- **要求**：重复的，下一次 = 今天或之后最近的同月同日，且不早于起始日；2 月 29 日在平年取 2 月 28 日。不重复的就是 `day` 本身。
- **要求**：`years` = 那一次的年份 − 起始年份；倒数日恒为 null。
- **要求**：`next_remind_at` 是现在之后最近的一个提醒时刻；这一次的都过了就看下一年；没有则为 null。
- **要求**：「今天」只取自 `context_service`；计算是纯函数，今天和现在由参数传入。
- **验收**：纯函数测试覆盖今天、昨天、跨年、2 月 29 日平年与闰年、起始日在未来、不重复已过、提前提醒跨月跨年。

### ADDED-3：某一天有哪些

- **要求**：重复的在起始日及以后每年的那天出现；不重复的只在 `day` 出现。同一天多个时按列表次序。
- **验收**：测试覆盖起始日前一年不出现、起始日当天 `years = 0`、过去与未来日的 `days_until`、跨年区间；`calendar` 与逐天查询一致。

### ADDED-4：排序与首页

- **要求**：从没手动排过的（`sort_order` 为 0）按离今天的远近排，已过的在最后；排过的在前，新建的接在后面。第一次手动排序把所有条目的位置固定下来。
- **要求**：`reorder` 里没列出的排在列出的之后，彼此次序不变；含不存在或已删除的编号时整体拒绝。只写次序变了的条目。
- **要求**：首页取选中且未删除的，按 `home_rank`，相同时按编号，最多 5 张；一个都没有时，取排序前 3 个未过期的。
- **要求**：`set_home` 覆盖上一次的选择，同一事务；超过 5 个、重复或不存在的编号拒绝。
- **验收**：测试覆盖默认前 3、跳过已过期、手动选择、清空、删掉选中的、全部选中的都被删后回到默认、合并后超过 5 个。

### ADDED-5：删除与恢复

- **要求**：批量软删除与恢复，同一事务，幂等；任一编号不存在则全部不做。恢复后次序与首页选择保持原样。
- **验收**：测试覆盖多条、部分不存在回滚、重复删除、恢复。

### ADDED-6：同步

- **要求**：合并字段 `kind`、`name`、`notes`、`day`、`color`、`repeat`、`reminders`、`sort_order`、`home_rank`、`deleted`，各自后写生效；`reminders` 整体合并。
- **要求**：创建变更尚未到达、还没有名称或日期的条目不显示。
- **要求**：每个写操作写 activity log 并刷新快照。
- **验收**：乱序与重复回放收敛；两端改不同字段都保留；两库一服互见。

### ADDED-7：CLI

- **要求**：`dashboard special-day list | home | show | add | edit | reorder | set-home | delete | restore`，支持 `--json`，编号可用唯一后缀。`--remind` 可重复，写作 `1@09:00`（提前 1 天 9 点）。
- **验收**：`integration.rs` 覆盖一条完整链路、不存在退出码 3、`schema_version = "10"`。

## 非本变更范围

- 农历；没有年份的生日；提醒弹窗；写入系统日历；界面；与 003 日期主库的迁移。
