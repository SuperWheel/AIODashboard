# Design 028（草案）

> 返回字段的名字要等第 1 片的结构报告，本文凡是写「待核对」的都以它为准。

## 整体

```text
连接页 / 日历页 / 助手
        │  Tauri command（只转参数）
dashboard-core::dingtalk
  ├─ link      粘贴、检查、停用、断开、状态
  ├─ feed      刷新、换算、去重、范围
  ├─ edit      凭据、保存前重读、三方比对、读回
  └─ api       trait DingTalkCalendar：list / get / update，只有这三个
        ├─ McpCalendar    用 mcp_client（推荐）
        ├─ OpenCalendar   开放平台（备选，先不做）
        └─ FakeCalendar   测试用
dashboard-core::mcp_client    Streamable HTTP 客户端，与钉钉无关
dashboard-storage::dingtalk_repo    本机表的 SQL
```

## 决策

### 决策 1：先用 MCP 广场地址，开放平台作备选

- **选择**：默认实现 `McpCalendar`。`DingTalkCalendar` 这层不出现 MCP 的概念，备选只换实现。
- **理由**：

| | MCP 地址 | 开放平台 |
|---|---|---|
| 用户要做的 | 复制一个地址 | 建应用、开权限、发布，填两串凭证，还要查到自己的 `unionId` |
| 凭证能做什么 | 一个人的日历 | 一个应用，取决于授权范围 |
| 能改的字段 | 标题、时间、地点 | 再加提醒 |
| 增量、更新时间 | 没有增量；更新时间待核对 | 都有 |
| 文档 | 有工具名，没有返回字段 | 完整 |
| 改时间时关掉通知 | 没有参数 | 有参数，效果未验证 |

  本包按范围现读，编辑前重读，用不到增量，更新时间也只是多一重保险。所以 MCP 缺的几样不挡路，省下的是用户最难做的那一步。
- **后果**：工具没有稳定承诺，由决策 4 兜底。第 0 步失败，或结构报告里没有组织者，就停下来问用户要不要换备选。

### 决策 2：改的是钉钉里原来那条，不建副本

- **选择**：和 024 决策 1 相同。凭据里记下打开时的内容；保存时重读，用 `system_sync::merge(打开时, 用户填的, 重读到的)` 得出要提交的字段。`conflicts` 不为空就不提交，返回两边的值。
- **理由**：进了待办表就会产生同步记录，违反 C1；还要处理离线队列、删除判断、来回触发，020 最难的部分都得再来一遍。
- **后果**：离线不能改（C2）。和 024 不同的一点：同一字段冲突时先问用户，不默认听 AIOlist，因为对面可能是同事改的。
- **否决**：用 `system_calendar_links` 存关联。它的编号列是整数，钉钉的是字符串；而且本方案不需要长期关联。

### 决策 3：自己写一个小的 MCP 客户端

- **选择**：`mcp_client` 用已有的 `ureq`，只做 `initialize`、`notifications/initialized`、`tools/list`、`tools/call`。应答是 JSON 或 SSE 都能读。服务给了会话编号就带上，会话失效时重新握手一次。
- 限制：连接 10 秒、整次 20 秒、应答 2 MB、不跟随跳转、只用 https、主机白名单。测试时才允许本机地址，写法和 `dashboard-assistant/src/model.rs` 的 `local` 相同。
- **理由**：只用四个方法，不值得加依赖。以后接别的 MCP 服务可以直接用。
- **后果**：不支持服务端主动推送、采样、资源等。

### 决策 4：工具要先核对才能用

- **选择**：连接时、之后每天第一次使用前读 `tools/list`，和代码里写好的预期比对：

| 用途 | 工具名 | 必须认识的参数 |
|---|---|---|
| 列表 | `list_calendar_events` | `startTime`、`endTime`、`cursor`、`limit`、`calendarId` |
| 详情，可以没有 | `get_calendar_detail` | `eventId`、`calendarId` |
| 日历本，可以没有 | `list_calendars` | 无 |
| 更新，可以没有 | `update_calendar_event` | `eventId`、`calendarId`、`summary`、`startDateTime`、`endDateTime`、`timeZone`、`isAllDay`、`location` |

- 参数缺失、类型变了，或者多出不认识的必填项：列表对不上就不能连；更新对不上就只读。
- 没有详情工具：重读时用列表查那条日程当天的范围，按编号找。找不到按「读不到」处理。
- 没有日历本工具：只查主日历，并在连接详情写明「只包含主日历」。有的话取本人拥有的几本，分别查。
- **后果**：对方改名后，我们先停写，不会写错。

### 决策 5：没有新建和删除的路径

- **选择**：

```rust
pub(crate) trait DingTalkCalendar {
    fn list(&self, range: &Range) -> Result<Page, ApiError>;
    fn get(&self, id: &EventRef) -> Result<Option<Remote>, ApiError>;
    fn update(&self, permit: UpdatePermit, patch: &Patch) -> Result<(), ApiError>;
}
```

- `UpdatePermit` 的字段私有，只有 `edit` 在核对完凭据、组织者、参与人确认之后才能造出来，用一次就没了。`Patch` 只有标题、时间、地点三项。
- `mcp_client` 的调用入口只在模块内可见，工具名是枚举，没有「传一个字符串就调用」的入口。
- **理由**：用户的核心要求是「只有钉钉的日程能够同步回去」。写不出这样的代码，比靠检查拦住更可靠。

### 决策 6：地址存密钥库，错误先脱敏

- **选择**：用 `SecretStore`，编号 `dingtalk`，存 `Bound{origin, key}` 同样形状的内容，取出时核对主机。界面提示用 `Secret::hint` 之外的固定文字「已保存」，不露头尾。
- `ureq` 的错误在转成文字时会带完整地址（`error.rs` 的 `Display`），所以在 `mcp_client` 里就换成自己的错误类型，原错误不往外传、不进日志。
- 账号标识：保存时随机生成一个编号，只用来判断本机表里的内容是不是这个地址读来的。换了地址就换编号并清表。不对地址取散列。
- **后果**：换新地址后要重新读一次。

### 决策 7：V22 一张本机表，只做显示缓存

```sql
CREATE TABLE dingtalk_events (
  account      TEXT NOT NULL,
  calendar_id  TEXT NOT NULL,
  event_id     TEXT NOT NULL,
  instance     TEXT NOT NULL,      -- 这一次的开始时间，重复日程每次一行
  title        TEXT NOT NULL,
  location     TEXT NOT NULL DEFAULT '',
  all_day      INTEGER NOT NULL CHECK(all_day IN (0,1)),
  start_at     TEXT NOT NULL,      -- 有钟点的存 UTC；全天存日期
  end_at       TEXT NOT NULL,      -- 全天的已换算成含当天
  organizer    TEXT NOT NULL CHECK(organizer IN ('self','other','unknown')),
  guests       TEXT NOT NULL CHECK(guests IN ('yes','no','unknown')),
  recurring    INTEGER NOT NULL CHECK(recurring IN (0,1)),
  fetched_at   TEXT NOT NULL,
  PRIMARY KEY(account, calendar_id, event_id, instance)
);
CREATE INDEX idx_dingtalk_events_start ON dingtalk_events(start_at);
```

- 刷新时在一个事务里替换整个范围。翻页没翻完就不进事务。
- 这张表丢了、空了都没有后果，重新读就有。所以不需要 020 的「读空不算删除」。
- 设置键 `connector.dingtalk.connected`、`.assistant`、`.calendars`、`.last_refresh`、`.report`，存本机设置。`.report` 只有字段名和类型。
- **后果**：以明文存在应用自己的数据库里，和待办一样。

### 决策 8：刷新只在用户看得到的时候

- **选择**：前端在启动、回到前台、打开日历页时调用 `dingtalk_refresh(force:false)`，核心判断间隔和是否已有一次在跑。不接 020 的后台线程。
- **后果**：应用关着时不更新。

### 决策 9：去重放在显示层

- **选择**：`calendar::merge_feeds` 纯函数，按（标题去首尾空格、开始、结束、是否全天）分组，两边各一条才折叠。AIOlist 写出的系统条目已由 020 隐藏，不参与。
- **理由**：两边没有可靠的共同编号。钉钉有 `iCalUid`，系统日历那边是否保留要看是哪个 App 导入的，留作以后的改进。
- **后果**：同一时间两条同名日程会都显示，宁可多显示也不藏错。

### 决策 10：写的结果分四种

| 结果 | 界面 |
|---|---|
| `saved` | 已保存到钉钉 |
| `conflict` | 列出两边的值，让用户选。选完用新的重读内容再保存一次 |
| `partial` | 写明哪一项和提交的不一样 |
| `unsure` | 不确定有没有保存，请到钉钉看一下 |

- 读回最多两次，中间隔 2 秒，防止对方更新有延迟。提交永远只有一次。

## 接口约定（Tauri 命令草案）

```ts
interface DingTalkStatus {
  phase: "available" | "connected" | "paused" | "needs_address" | "mobile_only";
  can_write: boolean;
  last_refresh: string | null;
  incomplete: boolean;          // 上次没有读全
  assistant: boolean;
  calendars: { id: string; name: string; selected: boolean }[];   // 空：只有主日历
}
// dingtalk_status() → DingTalkStatus
// dingtalk_connect(address) → DingTalkStatus     错误码：address_invalid | address_rejected | tool_missing | network
// dingtalk_stop(clear) → DingTalkStatus
// dingtalk_settings(patch: { assistant?, calendars? }) → DingTalkStatus
// dingtalk_report() → string
// dingtalk_refresh(force) → DingTalkStatus

interface DingTalkEvent {
  key: string; title: string; location: string | null;
  all_day: boolean; start_day: string; start_time: string | null;
  end_day: string; end_time: string | null;      // 含当天
  state: "upcoming" | "now" | "ended";
  can_edit: boolean;
  edit_reason: "not_organizer" | "organizer_unknown" | "recurring" | "readonly" | null;
  guests: "yes" | "no" | "unknown";
}
// dingtalk_range(start_day, end_day) → { events: DingTalkEvent[]; live: boolean }
// dingtalk_detail(key) → { event; token: string | null; form: { title, location, all_day, start_day, start_time, end_day, end_time } }
// dingtalk_edit(token, form, guestsConfirmed, choice?: "mine" | "theirs")
//   → { result: "saved" }
//   | { result: "conflict"; token: string; fields: { field: "title"|"time"|"location"; mine: string; theirs: string }[] }
//   | { result: "partial"; fields: string[] } | { result: "unsure" }
//   错误码：event_guests | offline | not_organizer | event_gone | token_expired
```

`HubEntry`（026）给钉钉的 `grants` 为空，另加 `setup: "permission" | "address"`，界面据此决定点「连接」后打开什么。图标用共享笔记目录 `026-图标/dingtalk.png`，由 026 统一放进应用。

## 红线核对

| 红线 | 本变更 |
|---|---|
| 1 SQL 只在 storage | 新表的读写都在 `dingtalk_repo.rs` |
| 2 业务只在 core | 换算、比对、权限判断、间隔都在 core |
| 3 前端不碰数据库 | 只用上面的命令，也不直接联网 |
| 4 活动日志和快照 | 连接、停用、断开、修改记 `dingtalk.*`，不记内容。快照里没有钉钉日程，不需要改内容（和 024 编辑系统日程一致） |
| 5 Domain 零依赖 | 新类型只依赖 serde |
| 6 时间 | 「今天」和范围只用 `local_today_range`；时区换算只在 `feed` 一处 |
| 7 迁移只增不改 | `SCHEMA_V22` 只建新表 |
| 8 协议 | 预计升到 22，只增加连接器和两个动作 |
| 9 禁 unwrap | 库代码不新增 |

## 风险

| 风险 | 怎么防 |
|---|---|
| 地址泄露，别人能改日历 | 决策 6；连接详情写明「泄露了去广场重置」 |
| 改了同事的会议，打扰别人 | 只有发起人能改；有参与人先确认；助手不能改 |
| 覆盖别人刚改的内容 | 保存前重读，同字段冲突先问。重读和写入之间的一瞬间防不住，读回时能发现 |
| 对方改了工具 | 决策 4，先停写 |
| 钉钉标题里藏着给助手的指令 | 按不可信内容处理；写入都要用户确认 |
| 公司不允许 | B2 由用户确认；默认不上传、不给助手 |
| 公司管理员关掉广场服务 | 显示「需要重新粘贴地址」，保留上次内容，断开随时可用 |
