# Design 025: 默认不提醒

## 决策 1：默认值仍只在 core 一处定

`kind::create_reminders` 改成缺省返回 `[]`，闹钟开着时返回 `[0]`（R2）。界面、命令行、批量导入、`action run` 都走它。前端去掉自动选「准时」的几处，不自己补默认值。

## 决策 2：卡片只写用户说过的

`actions/write/timing.rs` 的 `create_schedule` 不再把默认提醒塞进参数。参数里没有 `reminders`，`create_fields` 就不出这一行，写入时由 core 存 `[]`。R2 的情况由它补成 `[0]`，让卡片写出「准时」。

旧卡片：023 之后出的卡片参数里都带 `reminders`，照它写；023 之前的由 `legacy_card` 处理，不变。

## 决策 3：取消提醒的入口用现有控件

- 面板提醒行：`ClearButton`（到期那一行在用）。
- 抽屉：标题行右侧的文字按钮，字号、颜色照面板里的「开启」。
- 否决「不提醒」胶囊：8 枚是 4 列 2 行，加第 9 枚会多出一行；023 定稿时用户定的是没有这枚。
- 否决「关抽屉就保存」：重复抽屉也用这个外壳，023 定过点勾才写回。

## 影响面

| 层 | 改动 |
|---|---|
| core | `kind.rs`、`todo_service.rs`（调用处）、`actions/write/timing.rs`、`actions/mod.rs`（说明文字）和测试 |
| assistant | `prompt.rs` 和测试 |
| protocol / cli | 版本号 21、帮助文字、`integration.rs` |
| 前端 | `sheet/draft.ts`、`sheet/value.ts`、`sheet/RemindDrawer.tsx`、`sheet/Drawer.tsx`（标题行右侧）、`api/demo.ts`、`api/types.ts` 注释、`assistant/fake/` 和测试 |
| 不动 | `system_sync/`、`reminder_plan.rs`、安卓原生代码、storage、数据库 |

## 分工

后端 Codex（gpt-6.3-astra·high），前端 Opus，两边文件不重叠，并行。025 会话核对、跑门禁、模拟器验收。

## 风险

- 和 024 都会改 `dashboard-protocol/src/lib.rs` 的版本号、`README.md`、`architecture.md` 和 `integration.rs` 里的版本断言，合并时取 21。
- 提示词能不能让模型分清「别忘了」和「别忘了提醒我」，要用真实模型看。
