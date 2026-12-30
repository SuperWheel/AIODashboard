# 调研：安卓系统日历、闹钟、待办的双向同步

> 调研日期：2026-12-29。方案见变更包 [020-system-sync](../../openspec/changes/020-system-sync/proposal.md)。
> 只查资料和读源码，没有写产品代码，没有在任何手机或模拟器上试过。

出处分五种，写在每条末尾：

| 标记 | 含义 |
|---|---|
| 【官方】 | 官方文档或开发者规范写明 |
| 【源码】 | 读过对应源码 |
| 【实测】 | 别人的实测文章、问题单、用户反馈 |
| 【推断】 | 由上面几种推出来的，没有直接证据 |
| 【未复核】 | 由 Codex 查到并给出链接，我没有再打开原页核对 |

## 1、结论

| 系统组件 | 能做到什么程度 | 原因 |
|---|---|---|
| 日历 | **真正双向**：能读、能新建、能改、能删 | 安卓有公开接口，权限由用户同意 |
| 日程的闹钟提醒 | **小米上可以写**，到点由系统日历响，能指定任何日期。没有官方文档，要真机确认 | 见 2.7 |
| 系统时钟里的闹钟 | **只能单向新建**：打开系统时钟，填好几点几分，由用户保存。另外能看到下一次闹钟的时间 | 没有公开接口能列出、修改、删除系统时钟里的闹钟 |
| 待办 | **取决于手机**：安卓没有统一的待办接口。所有手机都能用的办法，是把有日期的待办写成日历日程 | 小米能不能直接读写还不知道，要在真机上试 |

「做成 MCP」的结论：**按 MCP 的工具格式登记，但不在手机上跑 MCP 服务**。连接器放在应用内部，助手、界面、命令行共用一套，以后可以再接真正的 MCP 服务。理由见第 5 节。

## 2、系统日历

### 2.1 普通应用能做什么

- 读要 `READ_CALENDAR`，写要 `WRITE_CALENDAR`，两个都是运行时权限，由用户点同意。【官方：[日历存储指南](https://developer.android.com/identity/providers/calendar-provider)】
- 能写的：标题、说明、地点、起止时间、时区、全天、重复规则、状态、提醒，以及 `CUSTOM_APP_PACKAGE`、`CUSTOM_APP_URI`、`UID_2445`。【官方：[Events 列说明](https://developer.android.com/reference/android/provider/CalendarContract.Events)】
- 写不了的：`_SYNC_ID`、`DIRTY`、`SYNC_DATA1`–`10`，以及整张「扩展属性」表，只有同步适配器能写，普通应用会直接收到异常。【源码：[CalendarProvider2](https://android.googlesource.com/platform/packages/providers/CalendarProvider/+/refs/heads/main/src/com/android/providers/calendar/CalendarProvider2.java) 的 `verifyTransactionAllowed`、`verifyNoSyncColumns`】
  - 影响：要标记「这条是 AIOlist 写的」，**只能用 `CUSTOM_APP_*`**。`UID_2445` 虽然也能写，但日历服务拿它认日程，有应用占用后引发了同步问题。【实测：[DAVx⁵ #523](https://github.com/bitfireAT/davx5-ose/discussions/523)，未复核】
- 重复日程不用自己展开：查 `Instances` 时系统会按日期范围展开，例外也算好了。【官方】
  - 它的标准查询只返回系统日历里正在显示的日历。所以 `Instances` 只适合拿来显示，**不能用来判断有没有被删**。【源码】
- 事件没有给普通应用看的「最后修改时间」。【源码：[CalendarContract](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/core/java/android/provider/CalendarContract.java) 的列清单里没有】
  - 影响：两边都改过时，**没法判断谁改得更晚**，只能事先定好听谁的。

### 2.2 删除

- 普通应用删除一条日程时，系统看这条有没有云端编号：没有就立刻真删；有就先标记删除，等账号同步时再删云端。【源码：`deleteEventInternal`】
- 两种情况都没有回收站，**删了就找不回来**，而且会跟着账号传到用户的其他设备。【推断】
- 退出某个账号后，它名下的日历会从手机上整个移除，本地日历（`ACCOUNT_TYPE_LOCAL`）不受影响。【源码：`removeStaleAccounts`】
  - 影响：「日程不见了」可能只是用户退出了账号，**不能当成删除**。
- Google 日历在手机上最多保留一年以前的日程，更早的会从手机上消失，网页上还在。【官方：[同步说明](https://support.google.com/calendar/answer/6261951?hl=en)，未复核】
- 日程编号是自增的，正常情况下不会重复使用。清掉「日历存储」的数据后会从头编号，旧编号可能指到别人的日程。【源码：[CalendarDatabaseHelper](https://android.googlesource.com/platform/packages/providers/CalendarProvider/+/refs/heads/main/src/com/android/providers/calendar/CalendarDatabaseHelper.java) 建表语句；后半句是推断】
  - 影响：改和删之前，必须编号和标记两样都对得上。

### 2.3 知道系统日历变了

- 应用开着时用 `ContentObserver` 监听。它只说「变了」，不说哪条变了，要自己重新比对。【官方】
- 系统还会发 `PROVIDER_CHANGED` 广播，1 秒内的多次变化合并成一次；账号同步引起的变化合并窗口是 30 秒。【源码】
- 应用没开时能不能及时收到，取决于国产系统的自启动和省电限制，不能依赖。【推断，与 [dontkillmyapp](https://dontkillmyapp.com/xiaomi) 的整理一致】
- 可靠的做法：**回到前台时比对一次，前台期间监听**。

### 2.4 重复规则

系统用 RRULE，AIOlist 正在做的 022 支持每 N 天、周、月、年，以及按周选周几。

- 每 N 天、每 N 周加周几、每 N 年都能准确写出。周从周一算，两边一致（`WKST` 缺省就是周一）。【源码：[RecurrenceProcessor](https://android.googlesource.com/platform/frameworks/opt/calendar/+/refs/heads/main/src/com/android/calendarcommon2/RecurrenceProcessor.java)】
- 每月 31 日：AIOlist 的规则是短月取最后一天，写成 `BYMONTHDAY=-1` 结果一致。每年 2 月 29 日同理。【源码】
- **每月 29、30 日没有可靠写法**：
  - 标准写法要用 `BYSETPOS`，但安卓的展开器只在「按周几」的每月规则里认它，其他情况直接忽略。照写会在同一个月出现两次。【源码：`filter` 里 `BYSETPOS not supported with these rules`】
  - 退一步写 `BYMONTHDAY=30`，2 月没有这一天，系统日历里 2 月就不显示。
- 重复日程要用时长（`DURATION`），不能用结束时间。官方这样要求；三星 S10、华为 Mate 30 上有用结束时间失败的报告。【官方】【实测：[device_calendar #447](https://github.com/builttoroam/device_calendar/issues/447)，未复核】
- 反过来，系统日历能表达而 AIOlist 不能的：每月第几个周几、重复到某天、重复 N 次、单独改或删其中一次。

### 2.5 权限与商店规则

- 小米和 OPPO 都有日历权限标准，内容基本相同。【官方：[小米](https://dev.mi.com/xiaomihyperos/documentation/detail?pId=2204)、[OPPO](https://open.oppomobile.com/documentation/page/info?id=13707)】
  - 日程管理类应用可以申请读；「批量同步到系统日历」可以申请读和写。AIOlist 两条都符合。
  - 用户用到这个功能时才能申请；拒绝后不能影响其他功能；同一场景 48 小时内最多再提示 1 次；只读就不要声明写。
  - 这是上架审核标准。自己装的安装包是否受限，两份文档都没写。
- 小米有一个不需要权限的「日历写入控件」（Android 16 起）：每次都要用户手动确认，不支持地点和提醒，查询和删除「后期将支持」。【官方：[控件说明](https://dev.mi.com/xiaomihyperos/documentation/detail?pId=2222)】
  - 做不了自动同步，只能当用户拒绝权限时的备用办法。
- Android 17 的行为变更页没有提到日历权限变化。【官方：[全部应用](https://developer.android.com/about/versions/17/behavior-changes-all)】接口差异页的类级细节没读到。

### 2.6 国内手机的坑

- **「空白通行证」会让已授权的应用读到空日历**。小米的隐私白皮书写明，开启后应用读日历时系统给的是空白信息。vivo 也有类似功能，覆盖「日程」。【官方：[MIUI 白皮书](https://trust.mi.com/pdf/MIUI_Security_and_Privacy_White_Paper_CN_April_2020.pdf)第 26–27 页，2020 年版；[vivo 社区说明](https://bbs.vivo.com.cn/newbbs/thread/38771977)，未复核】OPPO 的「隐私替身」相同。【官方：[ColorOS 14 安全白皮书](https://privacy.oppo.com/privacy-center/pdf/ColorOS%E5%AE%89%E5%85%A8%E6%8A%80%E6%9C%AF%E7%99%BD%E7%9A%AE%E4%B9%A6.pdf#page=44)，未复核】
  - 影响很大：如果把「读不到」当成「被删了」，会**一次误删全部**。
- 主日历常属于小米、华为等账号，写进去的标题会随账号上云。【推断】
- 有人报告 HyperOS 2 上看不到第三方账号的日历，最后确认是应用里没打开那个日历，不是系统问题。【实测：[Fossify #976](https://github.com/FossifyOrg/Calendar/issues/976)】
- 写入返回成功，系统日历里却看不到，是多个项目都收到过的反馈，常见原因是那个日历没有打开显示。【实测：[device_calendar #221](https://github.com/builttoroam/device_calendar/issues/221)，未复核】
- 写了日程提醒也不保证会弹：真正弹通知的是日历 App，要它装着、有通知权限、那个日历可见。【源码】
- 改动带参与人的日程，可能让日历服务给对方发邮件。【实测：[Etar #2264](https://github.com/Etar-Group/Etar-Calendar/issues/2264)，未复核】
- `CUSTOM_APP_*` 标记经过小米、Google 等账号同步一圈后还在不在，**没有查到资料，要真机测**。所以身份以本机的对应表为准，标记只用来找回。

### 2.6.1 没有「完成」，也没有统一的「默认日历」

- 日程只有待定、已确认、已取消三种状态，没有能打勾的字段。【源码：`CalendarContract.EventsColumns`】
- `IS_PRIMARY` 表示某个账号的主日历，登几个账号就可能有几个；没有统一接口能查「用户设的默认日历」。【源码；后半句是没查到】
- 重复日程可以只改一次，系统会把提醒一起复制到那一次，可以单独删。【源码：`CalendarProvider2.handleInsertException`】

- 全天日程要在当天 9 点提醒，可以把提前量写成 −540 分钟。系统按「开始时间减去分钟数」算，没有拦负数，但文档没写可以这样用。【源码：Android 17 `CalendarAlarmManager`；小米未验证】

### 2.7 日程的「闹钟提醒」

- 小米日历的开关存在日程的扩展属性里：名称 `agenda_info`，值 `{"need_alarm":true}`；同时要有一条提醒，并把 `HAS_EXTENDED_PROPERTIES` 设为 1。只设 `HAS_ALARM` 没有用。
  - 开源待办 [spiderxi/todo](https://github.com/spiderxi/todo) 的 `CalendarEventManager.kt` 这样写，2026-12 仍在更新，说明里写适用 MIUI 和 HyperOS，没写在什么手机上试过。【源码】
  - [2020 年掘金文章](https://juejin.cn/post/6844904198769754126)、[2023 年 CSDN 文章](https://blog.csdn.net/Spy003/article/details/128886982)写了同样的值，后者称在小米手机上响了，用的是自建的本地日历，没写系统版本。【实测】
  - 也有人写了没生效，没给出原因。【实测：[V2EX](https://www.v2ex.com/amp/t/733296)】
- 扩展属性要带同步适配器参数才能写。只写这一项不会把日程标成待上传，所以不影响云端，但也可能传不到云端。【源码；后半句是推断】
- 小米官方的「日历写入控件」把「是否闹钟提醒」列为暂不支持。所以这个功能确实存在，但没有公开的写法。【官方】
- 安卓原版日历只处理 `METHOD_ALERT` 的提醒，`METHOD_ALARM` 只存不响。【官方：[RemindersColumns](https://developer.android.com/reference/android/provider/CalendarContract.RemindersColumns)】
- 其他品牌：掘金文章说当时 OPPO、vivo 的日历没有闹钟提醒；没查到第三方打开华为、OPPO、vivo、荣耀、三星闹钟提醒的办法。

## 3、系统闹钟

> 用户 2026-12-29 决定不做这一部分，改用 2.7。以下保留作依据。

- 公开接口只有打开系统时钟的 Intent。`ACTION_SET_ALARM` 能带小时、分钟、每周哪几天、名称、是否震动。【官方：[AlarmClock](https://developer.android.com/reference/android/provider/AlarmClock)】
  - **没有年月日**，所以「1 月 5 日 9 点」设不了，只能设「下一个 9 点」。
  - 没有返回闹钟编号，设完就联系不上了。
  - 「跳过界面」只是请求，各家时钟可以不理。
- 系统时钟的数据不对外开放。【源码：[DeskClock 清单](https://android.googlesource.com/platform/packages/apps/DeskClock/+/refs/heads/main/AndroidManifest.xml) 里 `ClockProvider` 是 `exported="false"`】厂商时钟也没查到公开接口。
- 能读到的只有「下一次闹钟」的时间，而且别的应用设的也算在内。【官方：[AlarmManager](https://developer.android.com/reference/android/app/AlarmManager#getNextAlarmClock())】
- 后台不能自己打开时钟，必须由用户点按钮。【官方】
- 手机自带助手能管理闹钟，是因为它和时钟同属系统应用，不是用了公开接口。【推断】

应用自己提醒（不响铃，只弹窗）：

- 可以指定日期，做法是系统定时器加通知。Android 13 起要通知权限；Android 14 起新装应用默认没有「准时闹钟」权限，不给就可能晚几分钟。【官方：[准时闹钟](https://developer.android.com/develop/background-work/services/alarms)】
- 重启后要重新登记。小米、OPPO 等的自启动和省电设置会影响能不能弹出。【实测：dontkillmyapp】

## 4、系统待办

> 这一节已由 [2026-12-30 的系统待办调研](2026-12-30-system-todo.md)更新，以那份为准。

### 4.1 手机自带的待办

| 手机 | 现状 | 普通应用能用吗 |
|---|---|---|
| 小米 | 小米笔记里有 `com.miui.todo.provider`。开源项目用调试权限能连上，但只读到空结果 | **不知道，要在真机上试** |
| 荣耀 | `com.android.calendar.task`，要日历权限，有贡献者自述在 MagicOS 11 上能写 | 可能可以，只有一处来源 |
| OPPO | `com.oplus.task`，要系统签名权限 | 不能 |
| vivo | 待办存在日历数据库里，没有公开入口 | 不能 |
| 华为、三星 | 没查到公开接口。三星提醒事项能和微软待办互通 | 没查到 |

- 小米、荣耀、OPPO、vivo 几行都来自同一个开源项目 [Xiaomi-HyperOs-pickup-code-grabber](https://github.com/O-kai/Xiaomi-HyperOs-pickup-code-grabber) 的实测记录。【实测】三星见[微软说明](https://support.microsoft.com/en-us/todo/sync-microsoft-to-do-with-the-samsung-reminder-app)。【官方，未复核】
- 即使小米能用，也是**没有公开承诺的内部接口**，系统升级后可能随时失效。

### 4.2 通用的办法

| 办法 | 能同步什么 | 国内现实 | 建议 |
|---|---|---|---|
| 写成日历日程 | 有日期的待办，字段最全 | 所有手机都有日历 | **先做** |
| Microsoft To Do | 字段较全，有增量接口 | 世纪互联版不支持；国内能否稳定连接没有实测 | 以后可选 |
| Google Tasks | 截止只有日期，没有钟点、重复、提醒 | 要能连 Google | 不建议 |
| Tasks.org、OpenTasks 等应用的接口 | 较全 | 用的人很少，OpenTasks 已停滞 | 不建议 |
| CalDAV 待办（VTODO） | 较全 | Nextcloud、群晖可用；飞书、钉钉、QQ 邮箱没查到支持 | 以后可选，给自建用户 |

出处：[Google Tasks 字段](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks)、[Microsoft To Do API](https://learn.microsoft.com/en-us/graph/api/resources/todo-overview)、[Tasks.org 同步说明](https://tasks.org/docs/sync_google_tasks/)。【官方，未复核】

## 5、「做成 MCP」怎么落

### 5.1 引擎现状（读仓库得到）

- 助手引擎是手机上的 Node 子进程，只通过标准输入输出和 Rust 主进程说话，只有 `query`、`propose` 两个工具。
- 引擎上游带 MCP 客户端，但我们打包时裁掉了；`guard.mjs` 禁止联网和开端口，Node 权限也不许开子进程。
- 上游的 MCP 工具由模型直接调用，**会绕过确认卡片**。
- `dashboard action run` 会直接执行写动作，没有确认。系统写入不能自动获得这个能力。

### 5.2 三种接法

| | A. 应用内连接器 | B. 手机上跑 MCP 服务 | C. 只加进动作清单 |
|---|---|---|---|
| 手动改的、别的设备同步来的，会不会同步到系统 | 会 | 不会，只有助手调用时才动 | 不会 |
| 写入先出确认卡片 | 沿用现有流程 | 要重做 | 沿用 |
| 安全 | 不开端口 | 本机端口别的应用也能连 | 不开端口 |
| 要改引擎 | 不用 | 要放开联网或子进程限制 | 不用 |
| 以后加连接器 | 登记一条，实现一个接口 | 每个写一个服务 | 每次各写各的 |

- **推荐 A，动作清单作为助手的入口。** 自动同步必须由数据变化触发，MCP 只在模型调用时才工作，本身做不了自动同步。
- 每个连接器按 MCP 工具的格式写说明：名称、用途、参数的 JSON Schema、是否只读、是否有破坏性。【官方：[MCP 规范](https://modelcontextprotocol.io/specification)】以后接飞书等云端 MCP 时，由 Rust 主进程当客户端，转成同一种登记，引擎的限制不用放开。
- 远端 MCP 自称「只读」不可信，规范要求当作提示看待。只有我们核对过的工具才能不出卡片。
- 本机端口能被同一台手机上的其他应用连接。【实测：[Local Mess](https://localmess.github.io/)】

### 5.3 让手机助手反过来用 AIOlist

- Android 16 起有 AppFunctions，应用可以把功能提供给系统助手调用。【官方：[AppFunctions](https://developer.android.com/ai/appfunctions)】小米、vivo、荣耀、华为也各有平台接 MCP 或智能体。【官方，未复核】
- 方向相反：那是「小爱能操作 AIOlist」，不是「AIOlist 能操作系统闹钟」。没有查到哪家把系统闹钟、待办反向开放给第三方。
- 本轮不做，连接器登记的格式以后可以复用。

## 6、同行怎么做

| | 完成 | 在日历里删掉 | 在应用里删掉 | 关掉同步 | 防重复 |
|---|---|---|---|---|---|
| Todoist（新版） | 日程前加 ✔，保留 | 任务保留 | 日程删除 | 删掉它写的整个日历 | 专用日历，别的日程只读 |
| 滴答清单（关联模式） | 没写 | 没写 | 没写 | 两边内容都留着，自己清 | 关联全部清单后不能再连新账号；早于今天的不参与 |
| Fossify 日历（开源） | — | 跟着删 | 跟着删 | 可选 | 用日历编号加日程编号当身份 |

- 出处：[Todoist 帮助](https://www.todoist.com/help/todoist/integrations/use-the-calendar-integration-rCqwLCt3G)、[滴答帮助](https://help.dida365.com/articles/6950000554735042560)。【官方】[Fossify 源码](https://github.com/FossifyOrg/Calendar/blob/main/app/src/main/kotlin/org/fossify/calendar/helpers/CalDAVHelper.kt)。【源码】
- Todoist 旧版是完全双向，后来放弃，理由是数据不可靠。【实测：[团队在 Reddit 的说明](https://www.reddit.com/r/todoist/comments/1ipa5f7/)，未复核】
- Fossify 比对时把「系统里没读到的」直接从自己这边删除，只在读取报错时中止。这正好会踩到 2.6 的「空白通行证」。【源码】它的问题单里有重复导入（[#978](https://github.com/FossifyOrg/Calendar/issues/978)）、误删无关日程（[#1465](https://github.com/FossifyOrg/Calendar/issues/1465)）、每次同步都重写带例外的重复日程（[#1436](https://github.com/FossifyOrg/Calendar/issues/1436)）。【实测】

Tasks.org 是另一种参考：任务单向写成日程，保存返回的日程地址，任务改了跟着改，没有反向比对。【源码：[GCalHelper](https://github.com/tasks/tasks/blob/main/app/src/main/java/com/todoroo/astrid/gcal/GCalHelper.kt)，未复核】

可以直接借鉴的四条：

1. 别的日程默认只读，不变成任务。
2. 日历里删了，任务留着。
3. 过去的不参与。
4. 每次写完把系统里的结果读回来当基准，内容没变就不动，避免来回触发。

## 7、没能核实的

- 小米日历的「闹钟提醒」：第三方写入后在用户的手机上会不会响，静音和勿扰时怎么样，经账号同步后还在不在。
- 小米待办接口：普通应用能不能读写。
- `CUSTOM_APP_*` 标记经小米账号、Google 账号同步后还在不在。
- 「空白通行证」在当前 HyperOS 上是否还是这个行为（白皮书是 2020 年的）。
- 厂商日历的重复展开是否和安卓原版一致；厂商日历 App 会不会显示第三方写入的条目。
- 国内各家时钟对「跳过界面」「每周哪几天」的支持。
- 金标联盟的权限标准页面打不开，没读到。
- 应用没打开时，小米系统多久能把日历变化通知给应用。
- 各家日历账号的具体名称和类型。

## 8、核对方式

- 闹钟、待办、同行、MCP 由一路 Codex 查，系统日历由另一路 Codex 查，助手引擎和待办模型由两路 Codex 读仓库。
- 我另外直接读了安卓日历存储、日历接口、重复展开器和 Fossify 的源码，以及小米和 OPPO 的权限标准、Todoist 和滴答的帮助页。没有重新打开原页的都标了「未复核」。
