# Design 013: 特殊日

## 关键决策

### 决策 1：独立实体，不并入待办

- **选择**：新表 `special_days`，新文件 `special_day.rs`（纯函数）与 `special_day_service.rs`。
- **理由**：它没有完成、逾期、子任务，却每年再来，并要算年数。并入待办会让每条待办规则都多一个例外。
- **否决**：复用 003 的日期主库。那是打卡任务的归属对象，带生命周期与区间，不同步。

### 决策 2：只存起始日，下一次在读取时算

- **选择**：不存「下一次」，不逐年生成记录。
- **理由**：不需要后台进程，多端不会各生成一份。
- **后果**：查某一天时取全部特殊日在内存里判断。个人规模下数量很少，不加索引。

### 决策 3：首页选择存成每条的 `home_rank`

- **选择**：不存一份编号列表。
- **理由**：设置表只在本机；放在条目上就能随条目同步。
- **后果**：两台设备同时改选择，合并后可能多于 5 张或次序相同，由读取规则取前 5。

### 决策 4：`special_days` 放进 `DayAgenda`

- **选择**：日历的一天只要一次查询。
- **后果**：首页的「今天」也会带上这个字段，不用可以忽略。

## 数据模型（SCHEMA_V12，只增）

```sql
CREATE TABLE special_days (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('birthday','anniversary','countdown')),
  name TEXT NOT NULL, notes TEXT NOT NULL, day TEXT NOT NULL, color TEXT NOT NULL,
  repeat TEXT NOT NULL CHECK(repeat IN ('yearly','none')),
  reminders TEXT NOT NULL,
  sort_order REAL NOT NULL, home_rank INTEGER,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
```

`reminders` 是 JSON 数组。条目先收到零散字段时，`day`、`name` 以空字符串占位。

## 红线核对

| 红线 | 核对 |
|---|---|
| 1 SQL 只在 storage | `special_day_repo` |
| 2 业务只在 core | 下一次、年数、首页取哪几张都是 core 纯函数 |
| 3 前端不碰数据库 | 只有 Tauri command |
| 4 变更留痕并刷新快照 | 走与待办相同的写入口 |
| 5 Domain 零依赖 | 只依赖 serde、chrono |
| 6 时间边界 | 「今天」只取自 `context_service`；特殊日是本地日期 |
| 7 迁移只增不改 | 只新增 V12 |
| 8 AI 协议 | 升到 10，只增 |
| 9 禁 unwrap/expect | 遵守 |
