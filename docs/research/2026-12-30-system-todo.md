# 调研：和手机自带的待办同步

> **用户决定不做（2026-12-30）**：系统待办同步不做，滴答清单也不接。本文留作资料，文中的「推荐」「先做」不再执行。
> 用户原话：「那就不做待办的mcp了，不用滴答清单。然后你还是把待办和日程给区分好，待办不同步进系统日历，只有日程和特殊日才同步进系统日历，待办用我们的待办进行管理就行，然后还有待办的提醒可以用闹钟或者我们app的弹窗提醒」

> 调研日期：2026-12-30。方案见变更包 [027-system-todo-connector](../../openspec/changes/027-system-todo-connector/proposal.md)，要用户在手机上确认的见[手机确认清单](2026-12-30-system-todo-手机确认清单.md)。
> 只查资料和读源码，没有写产品代码，没有连接用户的手机，没有下载安装包。
> 本文更新 [2026-12-29 那份调研](2026-12-29-android-system-sync.md)的第 4 节。日历和闹钟仍以那份为准。

出处写在每条末尾：

| 标记 | 含义 |
|---|---|
| 【官方】 | 官方文档、协议或官方页面写明 |
| 【源码】 | 读过对应源码 |
| 【实测】 | 别人的实测记录 |
| 【别人说的】 | 别人的说法，没有验证 |
| 【推断】 | 由上面几种推出来的，没有直接证据 |
| 加「未复核」 | 由 Codex 查到并给出链接，我没有再打开原页核对 |

## 1、结论

**安卓没有统一的「系统待办」接口，也没有找到现成的 MCP 能让普通应用读写手机自带的待办。** 能不能接，要看是哪家手机。

| | 路线 | 能做到什么 | 判断 |
|---|---|---|---|
| 推荐 1 | 在 AIOlist 里加「检查这台手机」，只读不写 | 用户点一下就知道自己的手机能不能接 | **先做**。小米和荣耀都差这一步证据 |
| 推荐 2 | 荣耀的系统待办接口 | 读、新建、改、打勾有代码先例；删除没有先例 | 检查通过就做双向 |
| 推荐 3 | 小米的系统待办接口 | 最好的情况是**读进来加打勾**。新建、改、删没找到入口 | 检查通过就做，做不成完整双向 |
| 推荐 4 | 滴答清单官方 MCP | **真正双向**，不挑手机，字段最全 | 可以确定做成，但它**不是手机自带的待办**，用户要用滴答才有意义 |
| 备选 | tasks.org 的本机接口；CalDAV 待办（自建服务器、群晖）；Todoist | 都能双向 | 技术条件好，但国内用的人少，或者要自己有服务器。有人要再做 |
| 不做 | 小米云网页接口 | 技术上能完整双向 | 小米云协议明确禁止，凭据牵涉整个小米账号 |
| 不做 | Microsoft To Do | 接口齐全 | 客户端 2027-06-30 退役，个人账号没有接替产品 |
| 不做 | root、注入、Shizuku、无障碍、通知监听 | 部分能做到 | 见第 7 节 |
| 做不了 | OPPO、vivo、华为、三星自带的待办 | — | 没有普通应用能用的入口 |

最大的不确定性：**小米笔记的待办接口给不给普通应用读**。现有证据偏向不给，只有在用户的手机上才能确认。

## 2、小米 / HyperOS

待办在「小米笔记」（`com.miui.notes`）里，不在系统日历的公开数据里。

### 2.1 手机上的接口

| 能力 | 证据 | 对普通应用的判断 |
|---|---|---|
| 读（带提醒时间的） | 小米日历直接查 `content://com.miui.todo.provider/todo/outer`，取 9 列：`id`、`content`、`plain_text`、`remind_type`、`remind_time`、`input_type`、`is_finish`、`last_modified_time`、`create_time`【源码：反编译的[小米日历 13.18](https://github.com/comimer/rili)，`o4/a.java`、`q4/a.java`】 | **没有证实**。接口存在，但不知道放不放第三方进来 |
| 读（没有提醒时间的） | 小米日历的查询按 `remind_time` 的范围取，所以看不出 `/outer` 给不给没有时间的条目【源码】 | 不知道 |
| 勾选完成 | 小米日历对 `/todo/out_finish` 传 `id`、`is_finish`【源码：`p4/a.java`】 | 没有证实 |
| 新建、改标题改时间、删除 | 没找到任何外部应用成功调用的例子。`/todo/out_insert` 这个地址存在，但用调试权限和 root 调用都没有效果【实测：[写入验证记录](https://github.com/O-kai/Xiaomi-HyperOs-pickup-code-grabber/blob/main/docs/legacy/09-write-path-verification.md)】 | **按不能做** |
| 打开某一条 | 小米日历用 `com.miui.todo.action.INSERT_OR_EDIT` 加待办编号跳到笔记【源码：`p4/a.java`】 | 没有证实 |

反面证据要一起看：

- 取件码项目在 REDMI K90 Pro Max（HyperOS 4、安卓 17，2026-09-03）上用调试权限和 root 查 `/`、`/todo`、`/todo_list` 等地址，都返回空，也不报权限错误。查 `/outer`、`/private` 同样没有效果，作者判断它只认自家签名的应用。【实测：[侦察记录](https://github.com/O-kai/Xiaomi-HyperOs-pickup-code-grabber/blob/main/docs/legacy/08-recon.md)】
- 这不能完全证明普通应用不行：作者没有公布 `/outer` 用了哪些参数，普通应用的身份也没试过。但**总的倾向是不行**。【推断】
- 「返回空、不报错」是最危险的一种失败：看上去就像待办全删光了。020 的「读空先停下」必须照搬。

小米日历的反编译版本是 2023 年的，用户手机上的版本可能已经改了。

### 2.2 小米云

`i.mi.com` 网页版有一套待办接口，能增、删、改、勾选，也能只取有变化的部分。网上有两个做得比较完整的开源项目：

| 项目 | 做法 | 许可证 | 最近更新 | 限制 |
|---|---|---|---|---|
| [aidistan/obsidian-just-mitodo](https://github.com/aidistan/obsidian-just-mitodo) | 扫码登录小米账号，调网页接口。[接口记录](https://github.com/aidistan/obsidian-just-mitodo/blob/master/docs/xiaomi-api.md)写 2026-12-30 完整读写通过 | 没有 | 2026-12-30 | 非官方接口 |
| [nanguaren/xiaomi-todo](https://github.com/nanguaren/xiaomi-todo) | 命令行加 MCP 服务，扫码登录 | MIT | 2026-12-08 | 只支持一次性提醒；开了端到端加密的账号读不了；删除找不回来；访问太频繁可能触发风控 |

**技术上这是小米唯一能完整双向的路，但不建议做**，因为[小米云服务用户协议](https://i.mi.com/useragreement?lang=zh&region=CN)写明禁止【官方，读过原文】：

- 3.1.4：用脚本等自动化方式访问本服务。
- 3.1.5：用小米没有授权的第三方软件登录或使用本服务，以及制作、发布、传播这类工具。
- 3.1.7：未经书面同意做衍生、插件、兼容、互联。
- 3.1.8：以任何方式从用户那里取得小米账号、密码或其他登录凭据的访问权。

另外，拿到的登录凭据属于用户的整个小米账号，不是只管待办。账号被限制或凭据泄露，影响的是相册、联系人和查找手机。

### 2.3 小米的官方开放能力

- 小米账号的开放权限里有云日历和云闹钟，没有待办。【官方，未复核】
- 小爱的 MCP 和智能体平台，是让小爱来调用我们的服务，方向相反，读不到小米待办。【官方，未复核】
- 小米系统里的 AI 引擎能读「日历里的待办」，那是系统自带应用的权限。【官方：[隐私政策](https://privacy.mi.com/AIEngine/zh_CN)】

### 2.4 改系统的做法

[EricFL1998/WatchSync](https://github.com/EricFL1998/WatchSync)（2026-12-25，没有许可证）把代码注入小米笔记的进程，再从里面读写。需要 root 和 LSPosed，而且只支持普通文本和一次性提醒，清单、重复、全天都不支持。【源码】不采用。

### 2.5 实现时的一个前提

小米笔记是独立的应用。安卓 11 以后，要访问另一个应用的数据接口，得在自己的清单里写明要访问哪一个接口（`<queries>` 里加一行 `com.miui.todo.provider`），否则系统会当它不存在，检查结果就是假的「没有」。【官方：[包可见性](https://developer.android.com/training/package-visibility)】

- 这一行只写明一个接口，不需要用户授权，也不会列出手机上装了什么应用。
- 主会话要求方案里不出现包可见性相关的声明（那条要求是针对读取图标的）。所以方案里只写「有这个前提」，**加不加由主会话和用户定**。
- 荣耀不需要：它的接口在系统的日历存储里，那个组件对所有应用可见。【源码：[安卓日历存储的清单](https://android.googlesource.com/platform/packages/providers/CalendarProvider/+/refs/heads/main/AndroidManifest.xml)，荣耀自己的版本没读到】

## 3、荣耀 / MagicOS

**手机自带待办里，普通应用最有可能接上的一家。**

- 从 MagicOS 8.0 起，待办从笔记搬到了日历。【官方：[荣耀支持](https://www.honor.com/cn/support/content/zh-cn15853114/)】
- 接口是 `content://com.android.calendar.task/tasks`，贡献者记录它对外开放，只要日历的读、写权限（AIOlist 已经申请了这两个）。【别人说的：[适配文档](https://github.com/O-kai/Xiaomi-HyperOs-pickup-code-grabber/blob/0b0cbf7a198215ce62af56f2840d833500fa4dcd/docs/18-honor-adaptation.md)】
- 同一个项目有查询、新建、改标题、标记完成的代码。【源码：[HonorWriter.java](https://github.com/O-kai/Xiaomi-HyperOs-pickup-code-grabber/blob/0b0cbf7a198215ce62af56f2840d833500fa4dcd/app/src/io/github/okaidev/pickupcode/HonorWriter.java)】贡献者说在 MagicOS 11、安卓 17 上走通了，没有写型号。【实测：[PR #17](https://github.com/O-kai/Xiaomi-HyperOs-pickup-code-grabber/pull/17)】

还缺的证据：

- 这个项目在接口失败时会改用 root 直接写数据库，所以「走通了」不等于「没有 root 也走通」。
- 项目维护者自己没有荣耀手机，没有第二个人复现。
- 删除、重复、提醒时间、把已完成改回未完成，都没有例子。
- MagicOS 8 到 10 没人测过。

字段：`uuid`、`title`、`body`、`complete`、`date_completed`、`due_date`、`isAllDay`、`reminder_type`、`importance`、`create_time`、`modify_time`、`delete_flag`、`delete_time`、`folder_uuid`、`account_uuid` 等。【源码】有 `modify_time` 和 `delete_flag`，比系统日历更好判断谁改得晚、是不是真删了。【推断】

荣耀的智能体平台有 `create_todo`、`check_todo`，但那是给荣耀自己的助手用的技能，没写普通应用能直接调用。【官方：[技能开放能力](https://developer.honor.com/en/doc/guides/101776)，未复核】

## 4、其他手机

| 手机 | 待办在哪 | 普通应用 | 依据 |
|---|---|---|---|
| OPPO、一加、realme | 系统日历存储里的 `tasks.db`，接口 `content://com.oplus.task/tasks` | **不能**。要 `com.oplus.permission.safe.SECURITY`，开发者记录是系统签名才有 | 【实测：[一加 9 Pro、ColorOS 16](https://github.com/O-kai/Xiaomi-HyperOs-pickup-code-grabber/blob/0b0cbf7a198215ce62af56f2840d833500fa4dcd/docs/17-coloros-adaptation.md)】权限级别没有读到原厂清单 |
| vivo、iQOO | 系统日历存储里的 `Todos` 表 | **不能**。没找到对外接口，现有做法都靠 root | 【实测：[V2606A、安卓 17](https://github.com/O-kai/Xiaomi-HyperOs-pickup-code-grabber/blob/0b0cbf7a198215ce62af56f2840d833500fa4dcd/docs/21-vivo-todo.md)】iQOO 没有单独的记录 |
| 华为（EMUI、鸿蒙 4 及以前） | 备忘录 | **不能**。没查到接口 | 【官方：[备忘录云同步](https://consumer.huawei.com/cn/support/content/zh-cn15879349/)，未复核】 |
| 华为（鸿蒙 5 及以后） | 备忘录，会显示在日历月视图里 | **不能**。Calendar Kit 只管日程，代理提醒只管应用自己的提醒；而且安卓应用只能装在兼容环境里 | 【官方：[创建待办事项](https://consumer.huawei.com/cn/support/content/zh-cn16078512/)、[代理提醒](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/agent-powered-reminder/)，未复核】 |
| 三星 | 提醒事项 | **不能直接接**。有专门的读写权限名，级别和接口地址都没查到。能和 Microsoft To Do 的一个列表互通，国行有没有没查到 | 【官方：[微软说明](https://support.microsoft.com/en-us/todo/sync-microsoft-to-do-with-the-samsung-reminder-app)，未复核】 |
| 原生安卓、Google | 没有系统待办，Google Tasks 是单独的应用加云端 | 走云端接口，见第 5 节 | 【官方】 |

安卓系统本身：

- `CalendarContract` 只有日历、日程、参与人、提醒，没有待办类型。【官方：[日历存储指南](https://developer.android.com/identity/providers/calendar-provider)】
- AppFunctions（让应用把功能开放给系统助手）早期有过「新建任务」的模板，后来移除了；要调用别的应用还需要额外授权。【源码：[历史模板](https://android.googlesource.com/platform/frameworks/support/+/e09075098f173d02d07f6fad55cdc337a678f9cd/appfunctions/appfunctions-schemas/src/main/java/androidx/appfunctions/schema/tasks/Tasks.kt)，未复核】

## 5、不靠手机厂商的通道

### 5.1 滴答清单

**这是唯一一条现在就能确定做成双向的路**，而且官方已经提供 MCP。

- 地址 `https://mcp.dida365.com`，用 Streamable HTTP。工具有查询、新建、修改、完成、移动、删除（移到垃圾箱），还有清单和标签管理。【官方：[滴答清单 MCP](https://help.dida365.com/articles/7438132116019216384)】
- 官方说明里列了豆包、千问办公、超级小爱、灵光等应用怎么连它。【官方：同上】第三方应用接入是它支持的用法。【推断】
- **安装包里不用放密钥**：它的授权服务支持应用自己登记（动态登记）、PKCE，并允许不带密钥换取令牌。【官方：[授权服务的公开配置](https://dida365.com/.well-known/oauth-authorization-server)】
- 用户也可以在网页版「设置 → 账户与安全 → API 口令」里自己建一个口令粘贴进来。【官方：同第一条】
- 另有一套开放接口，要先登记应用、保管应用密钥，不适合放进安装包。字段写得更清楚，下面的对应关系以它为准。【官方：[Dida365 Open API](https://developer.dida365.com/docs/openapi.md)】

要注意的：

| 问题 | 影响 |
|---|---|
| 没有「上次之后改了什么」的接口 | 只能每次把选中的清单读一遍再比对 |
| 查不到「哪些被删了」 | 不见了的要按编号再查一次；移动到别的清单、没有权限、被删，返回可能一样 |
| 按条件查询一次最多 200 条，已完成的也是 200 条 | 按清单读，不能靠一次大查询，也不能把「没读到」当成删除 |
| 修改时不能要求「没人改过才写入」 | 写之前先读一次，写完再读回来核对 |
| 有频率限制，超了返回 429，没写具体数字 | 按它给的等待时间重试 |
| 令牌能不能自动续期，两处说法不同：说明页写自动刷新，公开配置只列了授权码 | 要登录后实测 |
| 各工具的具体参数 | 要登录后才能看到，没看到 |

### 5.2 本机的开源待办应用

| 应用 | 普通应用能不能读写 | 问题 |
|---|---|---|
| **tasks.org**（GPL-3.0，2026-12-30 还在更新） | **能**。2026-09-11 的 15.12 版起有正式的第三方接口 `content://org.tasks.api/v0`，用户点同意就能读写任务、提醒、标签、清单【官方：[接口说明](https://github.com/tasks/tasks/blob/main/CONTENT_PROVIDER.md)】 | 官方写明 v0 还不稳定，字段可能变。删除后按编号查不到，没有删除记录。重复待办打勾后直接跳到下一次，看不出是打勾还是改了日期 |
| OpenTasks | 能，运行时权限【源码：[清单](https://github.com/dmfs/opentasks/blob/master/opentasks-provider/src/main/AndroidManifest.xml)】 | 最近一次提交在 2021-03-30【源码】 |
| jtx Board | **不能当公共接口用**。权限用户可以给，但代码要求以同步适配器的身份访问，本地清单也不给别的应用【源码：[SyncContentProvider](https://github.com/TechbeeAT/jtxBoard/blob/develop/app/src/main/java/at/techbee/jtx/SyncContentProvider.kt)】 | — |

- tasks.org 不要账号，数据都在手机上，是**安卓本机上最正规的一条待办通道**。代价是用户要多装一个应用，国内用的人少。所以列为第一备选。
- 国产手机自带的待办和它们互通、和滴答清单直接互通，都没找到证据。
- 小米日历的清单里声明了 OpenTasks 的权限，但没找到它使用的地方，可能是遗留的，不能当线索。【源码】

### 5.3 其他云端待办

| 服务 | 双向 | 缺什么 | 判断 |
|---|---|---|---|
| CalDAV 待办（VTODO） | 能。几条里同步条件最好：有增量、能查到删除、能要求「没人改过才写入」【官方：[RFC 6578](https://www.rfc-editor.org/rfc/rfc6578.html)、[RFC 4791](https://www.rfc-editor.org/rfc/rfc4791.html)，未复核】 | 要有 Nextcloud、群晖这类服务器。飞书、钉钉、企业微信、QQ 邮箱的 CalDAV 只查到日程，没查到待办 | 备选，给自建用户 |
| 飞书任务 | 授权范围内能，删除有事件通知 | 事件要服务器来收；重复任务打勾后会生成一条新的【官方，未复核】 | 以后可选 |
| 钉钉、企业微信待办 | 部分能 | 读不全个人的全部待办，要企业授权【官方，未复核】 | 不做。钉钉日程见 028 |
| Todoist | 能。有增量游标和删除标记【官方：[API](https://developer.todoist.com/api/v1/)，未复核】，也有官方 MCP | 国内用户少 | 备选，不用自己有服务器里同步条件最好的 |
| Google Tasks | 能。可以按修改时间查，能查到已删除的【官方：[tasks.list](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks/list)】，2026-11 起有官方 MCP | 到期只有日期没有钟点，没有重复和提醒字段；国内要能连 Google | 不推荐 |
| Microsoft To Do | 能。有增量接口，字段较全【官方：[任务增量](https://learn.microsoft.com/en-us/graph/api/todotask-delta?view=graph-rest-1.0)，未复核】 | 客户端 2027-06-30 退役，个人账号没有接替产品，接口的停用日期还没公布【官方：[退役公告](https://support.microsoft.com/en-us/planner/to-do-to-planner)】 | **不做**。三星提醒事项经它中转的路也因此不做 |

系统日历不能当待办用：没有待办类型，也没有「完成」。而且用户已经定了待办不写成日程（由 024 处理）。

## 6、「做成 MCP」是什么意思

### 6.1 现成项目

没有一个项目读写的是手机自带的待办。名字里带「提醒」「待办」的，读源码后实际是这样：

| 项目 | 许可证 | 最近更新 | 「创建提醒」实际做了什么 |
|---|---|---|---|
| [stixez/droid-mcp](https://github.com/stixez/droid-mcp) | Apache-2.0 | 2026-12-29 | 手机上跑 MCP 服务。[提醒工具](https://github.com/stixez/droid-mcp/blob/809f0970671beeeed2803529278ada5ef2946f5e/droid-mcp-alarms/src/main/kotlin/io/droidmcp/alarms/CreateReminderTool.kt)写的是一条 **30 分钟的日历日程**【源码】 |
| [AAswordman/Operit](https://github.com/AAswordman/Operit) | MITNC-1.0 为主，未复核 | 2026-12-20 | 安卓助手。[提醒工具](https://github.com/AAswordman/Operit/blob/5311d673a40ab013bec183b727b4ce69e79427b3/app/src/main/assets/packages/daily_life.js)打开的是**日历的新建页**【源码】 |
| [mobile-next/mobile-mcp](https://github.com/mobile-next/mobile-mcp)、[CursorTouch/Android-MCP](https://github.com/CursorTouch/Android-MCP) | Apache-2.0、MIT | 2026-12-30、2026-11-22 | 电脑通过调试连接看屏幕、点屏幕【源码，未复核】 |
| [premex-ab/phone-mcp](https://github.com/premex-ab/phone-mcp) | MIT | 2026-12-21 | 把 AppFunctions 转成 MCP。要系统放行，而且待办应用得主动开放功能【源码，未复核】 |
| [LaelLuo/mi_note_mcp](https://github.com/LaelLuo/mi_note_mcp)、[Lpmvb/minote-mcp](https://github.com/Lpmvb/minote-mcp) | 没有、MIT | 2026-08-30、2026-11-12 | 用小米云网页登录读写**笔记**，没有待办【源码，未复核】 |
| [nanguaren/xiaomi-todo](https://github.com/nanguaren/xiaomi-todo) | MIT | 2026-12-08 | 真的能读写小米待办，走的是小米云网页接口，见 2.2【源码】 |

第一、二行正是用户不想要的做法：把待办写成日程。

### 6.2 MCP 能不能负责同步

- MCP 规定的是助手怎么调用工具。它**没有规定**怎么查变化、怎么知道删除、两边都改了听谁的。【官方：[规范 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28)，未复核】
- 有「资源变了」的通知，但属于可选，而且新版规范不支持断线后补发。手机经常锁屏断网，不能靠它。【官方：[传输](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)，未复核】
- 所以：**MCP 当接线，同步规则自己做**。助手能调用，同步也走同一个连接，但比对、冲突、删除由 AIOlist 的核心负责。

### 6.3 厂商的 MCP 平台

小米、华为、OPPO、vivo、荣耀都在推 MCP，但方向都是**他们的助手调用我们**，不是我们读他们的待办。【官方，未复核】

反过来有一个用处：超级小爱的设置里能添加自定义 MCP 服务，填地址和口令即可。【官方：滴答的[接入说明](https://help.dida365.com/articles/7438132116019216384)】以后 AIOlist 的服务器如果提供 MCP，就能对小爱说「在 AIOlist 里加一条待办」。这不是同步，本包不做，记为后续想法。

## 7、旁路做法为什么不用

| 做法 | 能做到什么 | 不用的原因 | 什么情况下可以用 |
|---|---|---|---|
| root、LSPosed | 小米、OPPO、vivo 都有人做成 | 每家每个版本都要适配，写坏了会丢数据；小米应用审核规范不允许申请 root【官方：[审核规范](https://dev.mi.com/xiaomihyperos/documentation/detail?pId=1080)】 | 只适合自己研究，不进产品 |
| Shizuku | 用调试身份访问。对要系统签名的接口没有普遍效果；取件码项目用同样身份读小米待办，读到的是空【实测】 | 要开开发者选项和无线调试；没有 root 时每次重启都要重新启动【官方：[使用说明](https://shizuku.rikka.app/zh-hans/guide/setup/)，未复核】 | 不用 |
| 无障碍 | 看到当前屏幕上的待办，模拟点击 | 只看得到这一屏，没有编号，分不清同名的；锁屏时不能用；Google Play 对这类自动操作有专门限制【官方：[政策](https://support.google.com/googleplay/android-developer/answer/10964491?hl=en)，未复核】。020 已经定了不用 | 不用 |
| 通知监听 | 到点的那条待办标题 | 没设提醒的看不到，划掉通知不等于完成 | 不用 |
| 截图识别 | 把一张待办截图变成待办 | 不是同步 | **可以作为一次性导入**，助手已经规划了看图能力（018） |
| 系统分享 | 用户把内容分享到 AIOlist | 不是同步 | 可以作为一次性导入，另行考虑 |

## 8、别的助手怎么接的

| 助手 | 日历 | 手机自带的待办 | 出处 |
|---|---|---|---|
| 豆包 | 安卓申请了读写日历的权限 | **安卓的权限说明里没有待办**；iOS 有「提醒事项」 | 【官方：[权限说明](https://www.doubao.com/legal/permissions)】 |
| Claude | 安卓能读、能建 | 官方写明提醒事项**只有 iOS 有** | 【官方：[帮助](https://support.claude.com/en/articles/11869629-use-claude-with-android-apps)】 |
| Gemini | 支持多家厂商日历 | 只有 Google Tasks 和三星提醒事项，三星限部分新机型 | 【官方：[帮助](https://support.google.com/gemini/answer/15230285?hl=en)】 |
| Perplexity | Galaxy S26 上支持 | Galaxy S26 上支持，属于和三星的预装合作 | 【官方，未复核】 |
| 千问 | 用于预约写入日历 | 查不到 | 【官方，未复核】 |
| 元宝、Kimi、讯飞星火 | 查不到 | 查不到 | — |
| 小米自己的 AI 引擎 | 能读 | 能读「日历里的待办」 | 【官方：[隐私政策](https://privacy.mi.com/AIEngine/zh_CN)】这是系统自带的，不代表别人能用 |

- 用户截图里那个「管理应用」页，列了日历、闹钟、联系人、短信等，**没有待办**。内容和豆包的生态很像（汽水音乐、番茄小说、飞书），但没有找到官方页面能证实是哪个应用、哪个版本。【推断】
- 能接手机自带待办的助手，要么是手机厂商自己的，要么和厂商有合作。没有看到普通第三方应用做成的例子。

## 9、字段怎么对应

「—」表示没有对应的字段或没有证据。

| AIOlist 待办 | 小米（系统日历用的读接口） | 荣耀 | 滴答清单 |
|---|---|---|---|
| 标题 | `plain_text`，没有就用 `content` | `title` | `title` |
| 备注 | — | `body` | `content` |
| 到期（只有日期） | — | `due_date` 加 `isAllDay`，未测 | `dueDate` 加 `isAllDay` |
| 到期（日期加钟点） | `remind_time`。小米只有提醒时间，没有到期时间 | `due_date`，含不含钟点未测 | `dueDate` 加 `timeZone` |
| 没有到期 | 读不读得到不知道 | 能 | 能 |
| 重复 | 读接口里没有 | 没有例子 | `repeatFlag`（RRULE），`repeatFrom` |
| 提醒（最多 5 个） | 只有一个，和时间是同一个字段 | `reminder_type`，写法未知 | `reminders`，可以有多个 |
| 子任务 | `content` 里可能是 JSON，没有编号和到期 | 没有例子 | 子任务（`parentId`）或检查项（`items`） |
| 标签（只有一个） | — | —（有文件夹） | `tags`，可以有多个 |
| 地点 | — | — | — |
| 完成 | `is_finish`，可能能写 | `complete`、`date_completed` | `status`，2 是完成，-1 是放弃 |
| 修改时间 | `last_modified_time` | `modify_time` | `modifiedTime` |
| 删除 | 分不清是删了还是没给看 | `delete_flag`，读不读得到未测 | 没有标记，按编号查不到 |
| 稳定的编号 | `id`，只在这台手机上有效【推断】 | `uuid` | `id` |

对不上的地方和处理办法：

- **对方没有的字段**（地点、小米的备注和标签）：只留在 AIOlist，不写过去，也不因为对方没有就清空。
- **对方有、我们没有的**（滴答的优先级、多出来的标签、附件，荣耀的重要程度）：不导入，修改时也不碰。
- **小米的提醒时间**：读进来当作到期时间，提醒设为准时。在 AIOlist 改了时间也写不回去，见 2.1。
- **每月 31 号这类重复**：AIOlist 短月取月末，标准 RRULE 会跳过那个月。020 已经有换算办法，照用。
- **重复待办打勾**：滴答和小米打勾后都会出现下一次。小米网页接口里是另建一条新的【源码】，滴答怎么表现没写清楚，要实测，否则会多出一条。另外，打勾后没收到回应就重试，会连跳两次（tasks.org 的说明里明确写了这一点），所以重试前要先读一次。
- **滴答里有开始又有结束的任务**：AIOlist 的待办只有到期，取结束时间；没在 AIOlist 改过时间就不写回。

冲突和删除沿用 020 的规则，细节在 [design.md](../../openspec/changes/027-system-todo-connector/design.md)：

1. 逐个字段比对，只有一边改就用那边的；两边都改了听 AIOlist 的，对方的值留一份。
2. 没读到、读到空，都不算删除，先停下。
3. 少了的要隔一会儿再查一次，一次少 3 条以上先问用户。
4. 对方原有的待办，AIOlist 删它之前要用户确认。

## 10、对应的应用和图标来源

用户要求连接列表显示原应用的图标，随安装包内置。下面**只列来源，没有下载**。

| 连接 | 应用（厂商） | 包名 | 官方图标来源 |
|---|---|---|---|
| 小米系统待办 | 小米笔记（小米） | `com.miui.notes` | **没找到官方的独立图标**。小米应用商店没有它的条目，Google Play 也没有。只在 APKMirror 这类第三方站见到。建议用户自己截桌面图标，或者用 AIOlist 画的「待办」图标 |
| 荣耀系统待办 | 日历（荣耀） | `com.hihonor.calendar` | 没找到。小米应用商店、应用宝都没有。荣耀支持页有[操作说明](https://www.honor.com/cn/support/content/zh-cn15869250/)，有没有图标没核对 |
| 滴答清单 | 滴答清单（杭州随笔记） | `cn.ticktick.task` | [小米应用商店](https://app.mi.com/details?id=cn.ticktick.task)、[官网](https://dida365.com/) |
| Todoist（备选） | Todoist（Doist） | `com.todoist`，未核对 | [官网](https://www.todoist.com/) |
| Google Tasks（备选） | Google Tasks（Google） | `com.google.android.apps.tasks` | [Google Play](https://play.google.com/store/apps/details?id=com.google.android.apps.tasks) |
| 三星提醒事项（不做） | 提醒（三星） | `com.samsung.android.app.reminder` | [Galaxy Store](https://galaxystore.samsung.com/detail/com.samsung.android.app.reminder) |

滴答清单的使用条款写明商标归它所有，使用图标前看一下它官网的「媒体素材」页。

## 11、没能核实的

- 小米待办的读接口给不给普通应用用，能不能读到没有提醒时间的待办。
- 荣耀的接口在没有 root 时能不能用；删除、重复、提醒怎么写。
- 用户的手机型号和系统版本。**需要用户确认**，目前只是猜测是小米。
- 滴答 MCP 各工具的参数、令牌多久过期、免费账号有没有限制、手机应用能用哪种回调地址。都要登录后才知道。
- 小米日历的源码是反编译的 2023 年版本，新版可能变了。
- 模拟器只读探查**没有做**：模拟器从 22:17 起一直被别的会话占用。它是原生安卓，本来也没有这几家的待办，不影响结论。

## 12、怎么查的

- 四路 Codex（gpt-6.3-astra，high，只读）分别查小米、其他厂商、通用通道、MCP 项目与旁路。通用通道那一路建议先做 CalDAV、再做滴答，理由是同步条件更好；我按「用户要多做多少事」排，把滴答放在前面，CalDAV 和 tasks.org 列为备选。
- 我直接核对过原文的：取件码项目的小米和荣耀记录、小米日历源码、小米云协议、小米待办网页接口文档、滴答的 MCP 说明和开放接口文档及授权配置、tasks.org 的接口说明、OpenTasks 和 jtx Board 的清单与源码、droid-mcp 和 Operit 的提醒代码、Google Tasks 字段、微软退役公告、豆包权限说明、Claude 和 Gemini 帮助页、小米 AI 引擎隐私政策。
- 其余标了「未复核」。
