# Design 024

## 取证记录（2026-12-30，模拟器 `emulator-5554`，安装包 build 3005）

建了两本本地测试日历：`calendar_displayname_local`（可写、主日历）、`calendar_displayname_birthday`（只读）。用完已删，写出的条目用「关闭并清掉」清干净。

1. `system_export_preview`：特殊日共 5 个，`write` 里 3 个（Mom's birthday、在一起、小林生日），`skipped` 里 0 个。两个倒数日完全没出现。同一张清单里有 3 条待办。
2. 确认后 `content query --uri content://com.android.calendar/events`：写出 6 条，其中 3 条是待办（`item=tdo_…`）。
3. 写入开着时新建生日 2000-12-12：系统里 `dtstart=1828569600000`（2027-12-12）。查 2026-12-12 的实例，0 条。
4. 写入开着时新建倒数日 2027-01-20：系统里没有，`waiting`、`failed` 都是 0。
5. 在系统日历里插入全天、每年重复的「妈妈的生日」：`system_calendar_range` 里是普通日程，`special_day_list` 里没有；`calendar_name` 是 `calendar_displayname_local`。
6. 整月展开截图（笔记目录 `024-截图/00-修前-*.png`）：17、18 日默认视图有小圆点，展开后是空的。

## 决策

### 决策 1：编辑的是系统里原来那条，不在 AIOlist 里存副本

- **选择**：沿用 020 的一次性凭据（`Ticket::Event`）。`detail` 多返回一份表单；`edit` 用凭据找回当时看到的内容，核对没变后计算差异、写回、读回。
- **理由**：用户要的是改日历里的那条。存副本会进同步服务器、统计和搜索，违反 020 T7。
- **后果**：改完只重读系统日程，不写待办表，不产生同步记录。活动日志只记动作，不记标题。

换算复用现有的 `read_entry`、`to_write`、`entry_update`、`reminder_delta`：把表单和当时的内容逐字段比较，只把变了的字段放进 `Merge.to_system`。时间一律按手机时区换算。改系列时，新起点 = 原起点 + 用户改动的天数，钟点用新的。

单次编辑：先用 `occurrence` 生成例外，再改例外。例外一旦生成、后一步失败，内容和原来相同，不算改坏；返回错误让用户重试。

### 决策 2：参与人确认是凭证的一部分

- **选择**：`Guard` 增加 `guests_confirmed: bool`（默认 false，序列化给插件）。只有会话里带用户确认的编辑和删除能设成 true。Kotlin 的 `blockedBy(writable, guests, confirmed)` 同步放行。
- **理由**：两层都要拦，漏传时的结果是拒绝。
- **后果**：`Automatic`、`Converted` 两种后台动作仍然遇到参与人就拒绝。

### 决策 3：待办在三个入口拦住，旧条目单独走撤回

- **选择**：
  1. 候选清单只给日程和特殊日。
  2. 登记变更时，只有「现在是日程、刚才是日程、或已有关联」的顶层条目入队。
  3. 执行器遇到待办：没有关联就结束；有关联且基准里原来是日程，说明用户刚改了类型，去掉写出的条目；有关联且基准里原来就是待办，是旧条目，不动。
- 比对时跳过旧条目，不读回、不当成删除。待办已删除的，照旧去掉写出的条目。
- 撤回用新的凭据 `Ticket::Withdraw`。确认时逐条重新读、核对标记，再走现有的 `remove_written` / `delete_marked`。单条失败不影响其他条。
- **理由**：不需要在库里加标志，基准里的时间类型就能区分新旧。
- **后果**：origin=system 的关联（用户点过「转成待办」的）不受影响。

### 决策 4：读入的特殊日复用 020 的关联和比对

- **选择**：读入的特殊日是一行真正的 `special_days`，加一条 `origin='system'` 的关联。双向合并、删除判断、批量不见时的询问，全部走现有的 `round()`。
- 只开「读入特殊日」、没开「写进系统日历」时没有目标日历。`round()` 允许没有目标，这时只处理 `origin='system'` 的特殊日关联。写回也由 `round()` 完成，不需要队列。
- **理由**：另写一套会把「读空不算删除」这类保护再实现一遍，风险最大的正是这一段。
- **后果**：`Session` 的入口条件从「写入开着」变成「写入或读入开着」。

编号：`spd_` + 由日历散列、去掉「的生日/生日」和标点后的名称、月日算出的固定 UUID。两台手机读到同一条会得到同一个编号，同步后自然是一行。那一行已被删除时不再读入。

基准：`logical` 用读到的内容，但名称取本机的（两边只差「的生日」时不算不同），生日日历里不重复的条目把 `repeat` 记成每年。这样第一次比对没有差异，不会反过来写系统日历。

年份：系统的系列起点不等于出生年份。`items.apply` 对每年重复的特殊日只取月日，保留本机年份；写出时用「最近一次已经过去的那次」。

### 决策 5：V21 只加一张「不要读入」的表

```sql
CREATE TABLE system_day_skips (
  calendar_key TEXT NOT NULL,     -- 同 system_calendar_links.calendar_key
  event_id     INTEGER NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY(calendar_key, event_id)
);
```

- **理由**：用户去掉勾选、或在 AIOlist 里去掉的，要记住。通讯录生日可能有上百条，不适合放进一个设置值里。
- **后果**：只存编号，不存标题。「清空数据」一起清掉。开关本身存在设置键 `connector.calendar.days`。

### 决策 6：标签和名称在界面层换

- **选择**：`calendar_name` 仍返回原名，界面用一个 `calendarLabel()` 换算。
- **理由**：原名参与日历身份核对，不能改；命令行和日志里保留原名便于排查。

## 接口约定（Tauri 命令，字段名就是 JSON 里的名字）

```ts
// system_calendar_detail(eventId, calendarId, begin) 在原有字段上增加
interface EventForm {
  title: string; location: string; all_day: boolean;
  start_day: string; start_time: string | null;   // 打开的那一次
  end_day: string; end_time: string | null;       // 含当天
  reminders: number[];          // 和 AIOlist 一致：全天的从当天 09:00 往前算
  repeat: "none"|"daily"|"weekly"|"monthly"|"yearly";
  repeat_interval: number; repeat_weekdays: number[];
}
interface EventDetail {
  /* 原有字段 */
  form: EventForm;
  can_edit: boolean;
  edit_reason: "calendar_readonly" | null;
  rule_locked: boolean;         // true：规则表达不了，改系列时时间和重复不能动
  remind_locked: boolean;       // true：有表达不了的提醒或超过 5 个，提醒不能动
}
// can_delete 不再因为有参与人变成 false；has_guests 仍返回，由界面决定要不要弹确认

// system_calendar_edit(token, scope, form, guestsConfirmed)
type EditResult =
  | { saved: true; changed: string[] }            // changed：读回和提交不一致的字段名，通常是空的
  | { saved: false; reason: "calendar_guests"|"calendar_readonly"|"calendar_permission" };
// 内容变过：报错 preview_changed；规则锁定时改了时间：报错 rule_locked

// system_calendar_delete(token, scope, guestsConfirmed) 返回值不变

// system_export_status 增加
interface ExportStatus {
  /* 原有字段 */
  unwritten: number;            // 写入开着时，还没写进去也没被用户排除的条数
  withdraw: number;             // 旧待办条目数，写入关着也给
  days: { on: boolean; count: number };
}

// system_todo_withdraw_preview()
interface WithdrawPreview {
  token: string | null;         // 没有可撤回的为 null
  items: { id: string; title: string; day: string | null; time: string | null; repeat: boolean; calendar_name: string }[];
  kept: { title: string; reason: "calendar_guests"|"calendar_readonly"|"identity" }[];
}
// system_todo_withdraw(token) → { removed: number; failed: number; status: ExportStatus }

// system_days_preview()：会先申请权限
interface DaysPreview {
  access: Access;               // 不是 granted 时 token 为 null
  token: string | null;
  items: { key: string; name: string; kind: "birthday"|"anniversary"; day: string; calendar_name: string;
           readonly: boolean; matches: string | null }[];   // matches：会和哪个已有特殊日关联
}
// system_days_confirm(token, skip: string[]) → ExportStatus
// system_days_disable(mode: "keep"|"remove") → ExportStatus

// special_day_* 返回的视图增加
interface SpecialDayView { source: "aiolist" | "system"; source_readonly: boolean }
```

### 钉钉的日历（切片 8）

```ts
interface SystemCalendar { /* 原有字段 */ dingtalk: boolean }   // 为真时 writable 一定是 false
// EventDetail 增加 dingtalk: boolean；edit_reason 增加 "calendar_dingtalk"
// 编辑、删除返回的 reason，撤回预览的 kept.reason，都增加 "calendar_dingtalk"
// ExportPreview 增加 blocked: "dingtalk" | null   // 默认日历是钉钉的，calendar 和 token 为 null，choices 里没有它
// ExportStatus.paused 增加 "dingtalk"            // 写入目标是钉钉的日历
// 存进数据库的 note 仍用 "calendar_readonly"，不动迁移
```

判定放在 `SystemCalendar` 上，读日历列表的地方统一处理，不靠各处自己记得判断。

### 待办的闹钟提醒（切片 9）

**现状（代码取证，2026-12-30）**：`remind_alarm` 只在写系统日历时用到，AIOlist 自己的提醒清单（`reminder_plan`）没有这一项。切片 2 起待办不写系统日历，所以待办上的开关能打开、能存，到点只弹普通通知；没连接时还写着「连接系统日历后才按闹钟方式提醒」。小米以外的手机不显示这个开关。

- `reminder_plan::Item` 增加 `alarm: bool`。只有待办、开了 `remind_alarm`、并且是这一次最晚的那个提醒时为真。已核实由系统弹的旧待办条目照旧不在清单里。
- Kotlin 的 `Reminder` 增加 `alarm`；清单文件升到版本 3，能读版本 2（没有的按 false）。只改了开关、时间没变，也要重新登记。
- 到点登记用 `AlarmManager.setAlarmClock`；没有精确权限时用 `setAndAllowWhileIdle`。
- 响铃用单独的通知渠道「闹钟提醒」：系统默认闹钟铃声、`USAGE_ALARM`、`CATEGORY_ALARM`，加 `FLAG_INSISTENT` 反复响。按钮「知道了」。5 分钟由 `setTimeoutAfter` 停。
- 安卓对同一应用 1 秒内的第二次提示直接静音，被静音的闹钟之后也不会响。所以刚弹过会震动的普通提醒时，闹钟等够 1.2 秒再发；判断是纯函数 `alarmDelayMillis`。

没选的做法：前台服务播放铃声加全屏页面，更像系统闹钟，但要 `FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_MEDIA_PLAYBACK`、`USE_FULL_SCREEN_INTENT` 三个权限，最后一个在安卓 14 起默认不给非闹钟应用。真机上通知方式不够响或被系统压掉时再考虑。

## 红线核对

| 红线 | 本变更 |
|---|---|
| 1 SQL 只在 storage | 新表的读写都在 `system_link_repo.rs` |
| 2 业务只在 core | 判定规则、差异计算、撤回都在 core；Kotlin 只按条件查询和做第二道核对 |
| 3 前端不碰数据库 | 只用上面的命令 |
| 4 活动日志和快照 | 读入、撤回、写回都记 `calendar.*`；只改系统日历的编辑不改快照内容 |
| 5 Domain 零依赖 | 只在 `SystemCalendar` 加一个 `birthday` 布尔字段 |
| 6 时间 | 「今天」只用 `local_today_range` |
| 7 迁移只增不改 | `SCHEMA_V21` 只建新表 |
| 8 协议 | 升到 20，说明写进 dev-log |
| 9 禁 unwrap | 库代码不新增 |

## 风险

- 通讯录生日读入后会同步到用户的服务器。开关说明里写明，默认关。
- 降级：V21 的库旧安装包打不开。模拟器上升级前备份。
- 同一个生日在两本日历里都有时，月日和名称相同会关联到同一个特殊日；第二条不再读入，仍按普通日程显示。
