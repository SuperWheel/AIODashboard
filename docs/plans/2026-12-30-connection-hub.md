# Plan：连接管理（026）

> 级别：Plan（改造一个设置子页 + 几个界面命令；不改数据库、不改命令行 JSON 字段，协议不升级）
> 状态：已确认·进行中
> 提出日期：2026-12-30 · 完成日期：
> 关联：设计 `docs/design/0.0.4/mobile-glass/README.md`「连接管理（2026-12-30 用户定稿）」· 规格 `openspec/changes/020-system-sync/` · 并行变更 024、025

## 需求

用户原话：「做一个统一的mcp设置界面…以后我会接入很多的mcp工具，我希望像这样统一管理，然后有很多申请和授权我希望通过一个开启按钮全部进行管理」「按这版定，但是提醒通知不算连接，还有一点就是这里面的图标我希望采用app原本的图标」。

- 现状：设置里的「系统连接」页（020 做的，没有设计稿）把连接状态、系统日历开关、写入、提醒权限放在一页。
- 预期：设置页分成「连接」「提醒」两组；连接页列出已连接和可连接；一个按钮申请完授权；每个连接有自己的详情和菜单；图标读手机上那个应用自己的。

## 查到的事实

1. **同步发生的时机**（只在「写进系统日历」开着时）：前端在启动、回到前台、系统日历有变化时调 `system_export_sync`（`system/exportWatch.ts`）；Rust 后台线程在本机条目变化、应用恢复、队列到点时跑 `Request::Background`（`system_host.rs::start_worker`）。只读显示没有同步这一步，打开日历页就现读。
2. 所以「打开应用时自动同步一次」只是其中一个触发点。只关掉它，后台照样写；全关掉要改引擎的唤醒和「提醒交给谁弹」的判断，属于 024 的范围。**这次不渲染「自动同步」**。
3. 读、写日历在安卓是同一个权限组，系统只弹一次窗。
4. `disable("clear")` 只在写入开着时删得到东西；写入已经关掉（保留）时，它什么都不删。

## 约定

### 连接的几种阶段

设置键 `connector.calendar.connected`：`true` 已连接；`false` 停用；没有值时按「显示或写入开着」判断（兼容旧数据）。

| 阶段 | 条件 | 在哪张卡 |
|---|---|---|
| connected | 键为 true，或没有值且显示/写入开着 | 已连接 |
| paused | 键为 false | 可连接，写「已停用，数据都保留着」，点行进详情 |
| available | 其余 | 可连接，「连接」 |
| unsupported / mobile_only | 登记表状态 | 可连接，灰胶囊 |

- **连接**：必需的授权（读取日历）有了才能连。没停用过时打开显示，日历用保存过的；没有就用建议的（可见且可写），再没有就用全部可见的。不打开写入、不打开助手。
- **停用**：写入按「保留」关掉，显示和助手关掉，选过的日历留着。
- **断开并清除**：写入开着时按「清除」关掉（失败就整件事不做），再清掉选过的日历和连接标记。
- **重新连接**：补申请缺的授权，再连接，再同步一次。写入不会自动恢复，要用户再过一次清单（020 的规则）。

### 界面命令

```ts
type Phase = "connected" | "paused" | "available" | "mobile_only" | "unsupported";
interface Grant {
  id: string; name: string;      // "read" 读取日历 / "write" 修改日历
  purpose: string;               // 把手机日历里的日程和特殊日显示进来
  effect: string;                // 没开时的后果：现在只读不写
  icon: string;                  // "eye" | "pencil"
  required: boolean;             // 没有它就连不上
  access: Access;
}
interface HubEntry {
  id: string; name: string; summary: string;
  phase: Phase; state: ConnectorState; note: string | null;
  glyph: string;                 // 读不到图标时的底栏同款字形："calendar" | "todo" | "link"
  grants: Grant[];
  written: number;               // AIOlist 写进去、现在还有关联的条数
}
interface AppIcon { src: string; full: boolean }  // src 是 data:image/png；full：铺满方形，由界面裁圆角

connector_hub() → HubEntry[]
connector_request({ id }) → HubEntry          // 依次申请缺的授权；已经不再弹窗的直接返回 blocked
connector_connect({ id }) → HubEntry
connector_stop({ id, clear }) → HubEntry
connector_icon({ id }) → AppIcon | null
```

- `connector_list / connector_show` 的 JSON 字段不变，新字段在登记表里 `#[serde(skip)]`。
- 图标：登记表给出「对应哪个应用」（系统应用分类或包名候选），安卓用 PackageManager 解析；清单里用 `<queries>` 声明，不申请 `QUERY_ALL_PACKAGES`。Rust 和前端各缓存一次成功的结果。

## 分步计划

- [ ] 1. core：登记表加授权、应用、字形；`hub.rs` 的 list / connect / stop；单元测试
- [ ] 2. 安卓：`appIcon`、`<queries>`、授权申请的两处修正；Rust 桥接和命令；覆盖表与例外
- [ ] 3. 前端：设置页「连接」「提醒」两组
- [ ] 4. 前端：连接页、授权抽屉、详情、菜单、图标；纯函数和测试
- [ ] 5. 文案里的「系统连接」统一成「连接」

## 验证

- [ ] `scripts/check.sh coverage`、`full`
- [ ] 模拟器走一遍：没连接 → 连接并开启 → 详情 → 收回一项 → 提示条 → 一键开启 → 停用 → 重新连接
- [ ] 逐页截图和 `renders/` 对照

## 结果记录（完成后填写）
