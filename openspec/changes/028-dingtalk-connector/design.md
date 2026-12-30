# Design 028（草案，只读）

## 整体

```text
连接页 / 日历页 / 助手
        │  Tauri command（只转参数）
dashboard-core::dingtalk
  ├─ link      填写、检查、停用、断开、状态
  ├─ feed      刷新、窗口、老例会、去重
  └─ api       trait DingTalkCalendar：list / get，只有这两个
        ├─ CalDavCalendar   推荐
        ├─ McpCalendar      备选，先不做
        └─ FakeCalendar     测试用
dashboard-core::caldav        只会读的小客户端
dashboard-core::ical          解析和展开，纯函数
dashboard-storage::dingtalk_repo    本机表的 SQL
```

## 决策

### 决策 1：走 CalDAV，不走 MCP 广场

- **选择**：默认实现 `CalDavCalendar`。
- **理由**：用户定了只读。CalDAV 的短处只在改日程；它在钉钉里就能开通，凭证管得更窄，有两份真实账号的读取记录。对比表见 [proposal.md](proposal.md)。
- **后果**：重复日程要自己展开，解析要自己做，工作量比 MCP 大。MCP 会替我们展开，但返回字段没有文档，日历服务也没有人公开记录过。
- **换路的条件**：用户的钉钉里没有入口，或对照时发现成批缺日程。`DingTalkCalendar` 这一层不出现 CalDAV 的概念，换实现不动上面。

### 决策 2：只有列表和详情

- **选择**：

```rust
pub(crate) trait DingTalkCalendar {
    /// 一段时间里有哪些条目；`since` 是上次的变化标记，没变就返回 Unchanged
    fn list(&self, range: &Range, since: Option<&Tag>, with_content: bool) -> Result<Listing, ApiError>;
    /// 按编号取内容
    fn get(&self, ids: &[ItemRef]) -> Result<Vec<Item>, ApiError>;
}
```

- `caldav` 的请求方法是 `enum Method { Propfind, Report }`，没有接受字符串的入口。检查连接、列出日历也只用 `PROPFIND`，放在 `link` 里，不进这个 trait。
- **理由**：「必须去钉钉里改」由类型保证，不靠运行时检查。实测里删除是真生效的，更不能留口子。
- **去掉的**：上一版的更新方法、编辑凭据、保存前重读、冲突选择、参与人确认、`dingtalk.edit`。

### 决策 3：新增三个依赖

| 用途 | 选择 | 理由 |
|---|---|---|
| 展开重复规则 | `rrule` 0.14 | 规则种类多，自己写容易错。MIT 或 Apache-2.0 |
| 时区 | `chrono-tz` 0.10 | `rrule` 本来就要它 |
| 读 XML 应答 | `roxmltree` 0.21 | 只读、小 |

- iCalendar 的行格式自己解析：折行、转义、带时区的时间、全天日期。要的字段很少，不再加库。
- `rrule` 最近一次发版是 2025 年 4 月，不算活跃。用独立写的答案逐日对照（T10），发现错就在外面包一层或换掉。
- **否决**：把钉钉的规则转成 022 的重复规则再展开。022 表达不了截止、次数、例外和「每月最后一个周五」。

### 决策 4：窗口加老例会

- **选择**：分两部分读。

| 部分 | 范围 | 怎么读 |
|---|---|---|
| 窗口 | 过去 30 天到未来 180 天 | 一次查询，带内容 |
| 老例会 | 2014-12 到窗口开始 | 每段最多 600 天，只要编号和版本；没见过或版本变了的再按编号取内容，每批 50 条 |

- 取到的旧条目：仍在重复的，存下来；其余只记编号和版本，标题等一概不存，下次就不用再取。
- 先显示窗口，老例会读完再补上，期间写「正在找以前的例会」。
- **理由**：钉钉只在第一次发生的那段时间返回重复日程。起点取 2014-12，因为钉钉是那时发布的，Glance 也这样做。
- **后果**：第一次连接要多读一会儿，日程多的人可能要取很多条。以后只取有变化的。

### 决策 5：先问标记，再读内容

- **选择**：每次刷新先读变化标记（`ctag`）。没变就结束。变了就读窗口，再列一遍老例会的编号。
- 间隔 5 分钟；距上次完整读取超过 1 小时，即使标记没变也读一遍，防止标记漏报。
- 不用标准的增量接口，钉钉总是返回空。
- **理由**：钉钉里改动后要 30–60 秒才能读到，更密没有意义。上一版定 15 分钟，是因为 MCP 每次都要整段重读。

### 决策 6：密码存密钥库，错误先脱敏

- **选择**：用 `SecretStore`，编号 `dingtalk`，存 `{origin, user, password}`，取出时核对主机。
- `caldav` 把网络库的错误换成自己的错误类型，原错误不往外传。用户名会出现在网址路径里（`/dav/u_…/`），所以网址也不进错误和日志。
- 账号标识：保存时随机生成，只用来判断本机表里的内容是不是这个账号读来的。换账号就换标识并清表。

### 决策 7：V22 一张本机表

```sql
CREATE TABLE dingtalk_items (
  account    TEXT NOT NULL,
  calendar   TEXT NOT NULL,
  item       TEXT NOT NULL,
  version    TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK(kind IN ('single','series','old')),
  content    TEXT,             -- JSON：标题、地点、起止、时区、规则、去掉的几次、改过的几次
  fetched_at TEXT NOT NULL,
  PRIMARY KEY(account, calendar, item),
  CHECK((kind = 'old') = (content IS NULL))
);
```

- `old` 是已经过去的单次日程，只记编号和版本。
- 不存说明、参与人、会议链接、原始文本。
- 展开在读取时做，不存每一次。条目最多几百条，不需要更多索引。
- 设置键 `connector.dingtalk.connected`、`.assistant`、`.calendars`、`.tag`、`.last_refresh`、`.report`，只在本机。
- **后果**：以明文存在应用自己的数据库里，和待办一样。丢了重新读就有。

### 决策 8：去重放在显示层

- **选择**：纯函数，按（标题去首尾空格、开始、结束、是否全天）分组，两边各一条才折叠。
- **后果**：同一时间两条同名日程会都显示，宁可多显示也不藏错。

### 决策 9：系统日历里的钉钉日历在核心层拦

- **选择**：`SystemCalendar` 读进来时算出 `foreign: Option<Foreign>`，`Foreign::DingTalk` 时按不可写处理，走 024 已有的只读路径；`default_calendar` 和已固定的目标都排除它。
- 安卓插件的核对也加这一条：核心传来的可写标志为假时，编辑、删除、写入一律拒绝。
- **理由**：钉钉对改动返回成功但不生效，读回核对只能事后发现；删除则真的生效，组织者删除还会取消所有人的。
- **后果**：名字里没有「钉钉」又没连接钉钉时认不出来，靠用户自己标。读回核对失败时，在提示里加一句「如果这是钉钉的日历，请标出来」。
- 这一条和 CalDAV 无关，**可以作为 024 的后续单独先合并**。

### 决策 10：不做深链接

- **选择**：文字说明加「打开钉钉」。
- 官方 AppLink 清单没有日历和日程，能切到的页签只有消息、Ding、工作台。旧协议不再增加能力。
- 「打开钉钉」用官方的页签链接 `https://applink.dingtalk.com/action/switchtab?index=0&name=im`，并指定只由钉钉处理。打不开就提示「手机上没有钉钉」。不查手机上装了什么，不加 `<queries>`，和 026 的约定一致。
- **否决**：试探没有文档的地址。版本一升级就可能失效，或打开错的页面。

## 接口约定（Tauri 命令草案）

```ts
interface DingTalkStatus {
  phase: "available" | "connected" | "paused" | "needs_login" | "mobile_only";
  last_refresh: string | null;
  incomplete: boolean;          // 上次没有读全
  scanning: boolean;            // 正在找以前的例会
  assistant: boolean;
  calendars: { id: string; name: string; selected: boolean }[];
}
// dingtalk_status() → DingTalkStatus
// dingtalk_connect(user, password) → DingTalkStatus    错误码：login_rejected | no_calendar | network
// dingtalk_stop(clear) → DingTalkStatus
// dingtalk_settings(patch: { assistant?, calendars? }) → DingTalkStatus
// dingtalk_report() → string
// dingtalk_refresh(force) → DingTalkStatus
// dingtalk_open_app() → boolean      false：没装或打不开

interface DingTalkEvent {
  key: string; title: string; location: string | null;
  all_day: boolean; start_day: string; start_time: string | null;
  end_day: string; end_time: string | null;      // 含当天
  state: "upcoming" | "now" | "ended";
  repeat: string | null;        // 「每周二、周四」，看不懂的规则为「重复」
  calendar_name: string;
}
// dingtalk_range(start_day, end_day) → { events: DingTalkEvent[]; source: "stored" | "live" | "offline" }

// SystemCalendar 增加 foreign: "dingtalk" | null
// system_calendar_mark(id, foreign) → CalendarList
```

详情直接用列表里的这一条，不再请求。

`HubEntry`（026）给钉钉的 `grants` 为空，另加 `setup: "permission" | "account"`。图标 026 已经内置。

## 红线核对

| 红线 | 本变更 |
|---|---|
| 1 SQL 只在 storage | 新表的读写都在 `dingtalk_repo.rs` |
| 2 业务只在 core | 解析、展开、去重、间隔、钉钉日历的判断都在 core |
| 3 前端不碰数据库 | 只用上面的命令，也不直接联网 |
| 4 活动日志和快照 | 连接、停用、断开记 `dingtalk.*`，不记内容。快照里没有钉钉日程，不需要改 |
| 5 Domain 零依赖 | 新类型只依赖 serde；`rrule` 等只加在 core |
| 6 时间 | 「今天」和窗口只用 `local_today_range`；日程时区换算只在 `ical` 一处 |
| 7 迁移只增不改 | `SCHEMA_V22` 只建新表 |
| 8 协议 | 预计升到 22，只增加一个连接器、一个只读动作 |
| 9 禁 unwrap | 库代码不新增 |

## 风险

| 风险 | 怎么防 |
|---|---|
| 漏掉老例会 | 决策 4；T11 用三年前开始的例会 |
| 重复规则展开错 | 每种规则和独立答案逐日对照；看不懂的不猜，计数写出来 |
| 密码泄露，别人能删日程 | 决策 6；连接详情写明「去钉钉重新生成」 |
| 系统日历那边误删钉钉日程 | 决策 9，建议先合并 |
| 钉钉改了服务的行为 | 读不全时保留上次内容并提示；结构报告帮助定位；备选可换 |
| 公司关掉 CalDAV | 显示「需要重新填写」，断开随时可用 |
| 公司不允许 | B2 由用户确认；默认不上传、不给助手 |
| 标题里藏着给助手的指令 | 按不可信内容处理；没有能写钉钉的动作 |
