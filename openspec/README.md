# OpenSpec · 变更包规范

本目录管理 AIODashboard 的全部 Spec 级变更。**每个 Spec = 一个变更包目录**，内含固定四件套：

```text
openspec/
├── README.md                  # 本文件：规则 + 索引
├── project.md                 # 项目背景速览（细节指向 README/AGENTS，不重复维护）
└── changes/
    └── <NNN>-<slug>/          # 变更包，编号三位递增
        ├── proposal.md        # 提案：Why / What I Want / What I Know / What I Don't Know
        ├── spec.md            # 需求：ADDED-N / MODIFIED / REMOVED，每条带「要求 + 验收」；末尾「非本变更范围」
        ├── design.md          # 设计：关键决策（选择/理由/后果）+ 红线核对 + 数据模型/风险
        └── tasks.md           # 任务：分阶段勾选清单（含 TDD 测试清单）；允许补充文档（如 algorithm.md）
```

## 流程（对齐 AGENTS.md Spec 级）

1. **提案**：建 `NNN-slug/` 目录，写 proposal.md，状态 = 提案。先对齐确认，不动代码。
2. **确认**：proposal 拍板后，补全 spec.md（需求与验收）与 design.md（决策记录）；**TDD：tasks.md 里先列测试用例清单，确认后再实现**。
3. **实施**：按 tasks.md 切片推进，**每片提交前同步勾选**（代码进了库而复选框没动 = 状态失真）。
4. **完成**：proposal.md 头部标注「已完成（日期）」；实施偏离如实记入 tasks.md「实施记录」；记 dev-log 并回链变更包。
5. 跨变更包的规划用 tasks.md 互链（参照 001 的 Phase 索引写法），不复制内容。

## 约定

- 命名：`NNN-kebab-slug`（NNN 三位递增，不复用）；文件名固定 `proposal.md / spec.md / design.md / tasks.md`。
- spec.md 写法：`### ADDED-N：名称`，每条用 `- **要求**：…` / `- **验收**：…`；变更写 `## MODIFIED`，删除写 `## REMOVED`；明确不做写 `## 非本变更范围`。
- design.md 写法：`### 决策 N：标题`，每条给出 **选择 / 理由 / 后果（或否决理由）**；必须含「红线核对」表（七条架构红线逐条对照）。
- Plan 级任务不进本目录，走 `docs/plans/`（轻量模板）；Plan 影响面超界 → 升级为变更包。
- 状态标记：进行中的变更包在 proposal.md 头部标「进行中」；本项目无归档移动操作，历史变更包永久保留在 changes/ 下。

## 索引

| 变更包 | 标题 | 状态 | 完成日期 |
|---|---|---|---|
| [001-plugin-system](changes/001-plugin-system/proposal.md) | 插件系统（plugin-system/v1） | 已完成 | 2026-08-30 |
| [002-ui-redesign-bento](changes/002-ui-redesign-bento/proposal.md) | UI 重设计 · Bento 总控台 | 已完成 | 2026-08-30 |
| [003-task-checkin-cards](changes/003-task-checkin-cards/proposal.md) | 打卡式任务 + 日期主库 + 四种任务卡片 | 进行中 | — |
| [007-plugin-platform](changes/007-plugin-platform/proposal.md) | 插件平台演进（plugin-platform/v1.1） | 历史记录，008 接续 | — |
| [008-plugin-security-hardening](changes/008-plugin-security-hardening/proposal.md) | 插件安全与生命周期加固 | 已完成 | 2026-09-08 |
| [009-job-tracker-plugin](changes/009-job-tracker-plugin/proposal.md) | 求职台插件：表格、面试与进度管理 | 提案（设计及独立 UI 试用完成，正式领域待实施） | — |
| [010-todo-sync-mobile](changes/010-todo-sync-mobile/proposal.md) | 按日待办 + 多端同步 + 安卓 + AI 梳理 + 新界面（0.0.4） | 进行中 | — |
| [011-assistant-harness](changes/011-assistant-harness/proposal.md) | 助手运行环境：手机本机运行 DeepSeek Harness（取代 010 切片 5） | 进行中（切片 1 已完成，切片 2 实施中） | — |
| [012-todo-schedule-unified](changes/012-todo-schedule-unified/proposal.md) | 待办与日程统一：开始 / 结束时间、地点、提醒设置、标签（取代 010 的部分决定） | 进行中（后端与界面已完成，助手示例后端归 011） | — |
| [013-special-days](changes/013-special-days/proposal.md) | 特殊日：生日、纪念日、倒数日 | 已完成 | 2026-12-27 |
| [014-stats-calendar](changes/014-stats-calendar/proposal.md) | 统计与日历查询、搜索、批量删除 | 已完成 | 2026-12-27 |
| [015-assistant-actions](changes/015-assistant-actions/proposal.md) | 助手的动作清单：一处登记，助手和命令行共用 | 进行中 | — |
| [016-todo-repeat](changes/016-todo-repeat/proposal.md) | 待办和日程的重复：每天、每周、每月、每年 | 已完成（0.0.3.1），真机未测 | — |
| [017-assistant-process-stream](changes/017-assistant-process-stream/proposal.md) | 助手过程的流式显示：思考、工具、回答与用时 | 已完成（0.0.3.1），官方模型和真机未测 | — |
| [018-assistant-attachments](changes/018-assistant-attachments/proposal.md) | 给助手发图片和文件：加号菜单、看图能力 | 提案（留到下一版） | — |
| [019-assistant-coverage](changes/019-assistant-coverage/proposal.md) | 助手能做的事覆盖到全部功能：审查对照表、待办归类 | 归类已完成，其余缺口待确认 | — |
| [020-system-sync](changes/020-system-sync/proposal.md) | 和手机的日历、闹钟、待办同步：连接器底座、系统日历双向，提醒和闹钟由系统日历负责（取代 011 切片 7） | 已完成；模拟器走查过，真机和用户验收待做 | 2026-12-30 |
| [021-cli-coverage-gate](changes/021-cli-coverage-gate/proposal.md) | 命令行与助手的功能补齐，加自检门禁 | 已完成（2026-12-29），真实模型待验收 | — |
| [022-repeat-rules](changes/022-repeat-rules/proposal.md) | 更多重复规则：工作日、每 N 天/周/月/年、选周几 | 已完成，模拟器和真机未测 | — |
| [023-todo-event-split](changes/023-todo-event-split/proposal.md) | 待办和日程重新区分：类型字段、待办单一到期时间、日程自动结束、多个提醒、日程颜色（推翻 012 的统一） | 已完成；模拟器走查过，真机和用户验收待做 | 2026-12-30 |
| [025-reminder-default-off](changes/025-reminder-default-off/proposal.md) | 默认不提醒，随时能取消提醒；助手只在用户要求时加提醒（推翻 023 的默认准时） | 已完成；模拟器走查过，真机和用户验收待做 | 2026-12-30 |
| [024-system-calendar-round2](changes/024-system-calendar-round2/proposal.md) | 系统日历第二轮：导入的日程可编辑、待办不再写成日程、特殊日双向同步、待办闹钟由 AIOlist 自己响 | 已完成；模拟器走查过，真机和用户验收待做 | 2026-12-31 |
| [027-system-todo-connector](changes/027-system-todo-connector/proposal.md) | 和手机自带的待办同步：先检查手机能不能接，再做小米 / 荣耀；滴答清单走官方 MCP（取代 020 第 6 片） | 不做（用户 2026-12-30 决定），留作资料 | — |
| [028-dingtalk-connector](changes/028-dingtalk-connector/proposal.md) | 接入钉钉日程：只读显示，修改到钉钉里做 | 提案（用户已定只读，等确认钉钉里有没有入口） | — |
