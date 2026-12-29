# Tasks 023: 待办和日程重新区分

> 状态：主会话已对齐（2026-12-29），实施中。U4 用户已确认；日历「+」入口和没有到期时间的待办面板两张画板已补，用户还没看过。
> 切片提交时同步勾选。先写测试再实现；测试用例清单在 [test-cases.md](test-cases.md)，按组对应到切片。
> 切片的依赖、负责人、哪些能并行见 [design.md](design.md) 的「切片」一节。
> 门禁：Rust 套 `lockf -k /tmp/aiolist-rust-gate.lock`，前端套 `lockf -k /tmp/aiolist-frontend-gate.lock`；跑测试前把 `DASHBOARD_WIDGET_SNAPSHOT_PATH` 设到临时目录。

## 切片 0：对齐（主导会话）

- [x] 读 012、016、020、021、022 的 spec 和 design，读设计稿和六张画板，梳理前后端现状
- [x] 四件套和测试用例清单初稿
- [x] 主会话对齐 U1–U38：除 U4 外都按推荐做（见 proposal「确认记录」）；用例清单按 test-cases.md 定稿
- [x] 用户回答 U4：按推荐做（原话「可以」，2026-12-29，主会话转达）
- [ ] U1–U3、U5、U6 待用户复核
- [x] 主会话的小抽屉组件（`3881135`）并入本分支（合并提交 `b93de48`）
- [x] 主会话补了两张画板：`GlassSplitCalNew`（日历的加号）、`GlassSplitTodoNoDue`（不填到期时间的待办）
- [ ] 用户看过这两张画板（切片 8 交回时这两处截图单独列出）

## 切片 1：存储和规则（后端 Codex）

测试组 A、B、C。完成后没有入口能写出日程，现有行为不变。

- [x] 在内存库上试跑 V19 的 SQL，确认 `json_array`、`CHECK`、加列默认值在 bundled SQLite 上可用
- [x] 写 A 组测试（先失败）
- [x] domain：`TodoKind`；`Todo` 增 `kind`、`color`、`reminders`（`remind_minutes` 这一片先留着）
- [x] storage：`SCHEMA_V19`、`MAX_VERSION = 19`、`todo_repo::backfill_kind_fields`、三列的读写（`COLS`、`map` 的序号、`upsert` 三处一起改）、「生效类型」的 SQL 写法
- [x] 写 B、C 组测试（先失败）
- [x] core：新文件 `kind.rs`（生效类型和时间、按类型校验、换类型换算、日程状态、逾期、提醒整理、提醒时刻、颜色）
- [x] core：`context_service::local_now`，`local_today` 从它取；测试里的固定办法
- [x] 核对 diff 里没有改 V1–V18
- [ ] `check.sh rust` 通过——fmt、clippy、build 通过，测试 653 过、2 不过（两项覆盖检查，等切片 3、5、6 接入后才会过，见实施记录）

## 切片 2：读取（后端 Codex，依赖 1）

测试组 E、G。

- [x] 写 E、G 组测试（先失败）；造数据直接写库
- [x] 原始行和生效值分成两个类型，全部查询经过换算
- [x] `todo_repo`：`open_roots`、`open_through` 放宽，`ordinary_counts_through` 排除日程，新增 `events_between`；`occurrence_repo` 的按天计数排除日程
- [x] `Schedule` 的解析分成对外的新写法和读旧数据的宽松写法（design「旧写法还留在哪些地方」）
- [x] 逐个过 design「有记录才算完成」列出的位置
- [x] `repeat.rs`：`plain`、`instance`、`expand` 接入换算；重复日程各次的状态
- [x] `todo_view.rs`：视图字段（`kind`、`color`、`reminders`、`remind_times`、`event_state`）、排序、按日计数（`event_count`、`ended_event_count`）
- [x] 收 `today: &str` 的函数改成收「现在」，全仓搜索逐个过。后端梳理列出的有：`todo_service` 的 `family_nodes`、`load_range`、`agenda_on`、`calendar_rows`、`heatmap_on`、`month_summary_on`、`range_summary_on`、`search_on`、`search_all`，以及十来处直接调 `local_today()` 的；`todo_view` 的 `overdue_days`、`project`、`retain_tag`、`day_agenda`、`month_summary`、`range_summary`、`heatmap`；`context_today`
- [x] 去掉 `schedule::borrow` 和 `effective_from = "children"`（U19）
- [x] `context_today` 的剩余数（U3）
- [x] protocol：`SCHEMA_VERSION = "18"`；现有断言一起改
- [ ] `check.sh rust` 通过（671 过、2 不过，不过的是两项覆盖检查，见实施记录）；016、022 的场景都在，涉及协议 18 的断言跟着改了

## 切片 3：写入和同步（后端 Codex，依赖 2；可与切片 4 并行）

测试组 D、H。

- [x] 写 D、H 组测试（先失败）
- [x] `CreateTodoInput`、`EditTodo` 增 `kind`、`color`、`reminders`；去掉 `remind_minutes`
- [x] `create`、`create_batch`：按类型校验、没给 `kind` 时推断、默认提醒、日程补结束
- [x] `save_edit`：换类型（`kind` 和 `schedule` 同一条变更）、有子任务时拒绝、第一次改时间时写 `kind`
- [x] `set_done_tx` 拒绝日程；`set_parent` 拒绝挂到日程下面；`move_todo` 两种类型
- [x] `repeat_write.rs`：日程不写完成记录
- [x] `sync_merge`：`kind`、`color`、`reminders` 三个字段；没收到过时的推断；非法值跳过
- [x] Tauri：`todo_commands.rs` 参数透传
- [ ] `check.sh rust` 通过（695 过、2 不过；不过的是两项覆盖检查）；两库一服互见

## 切片 4：统计和热力图（后端 Codex，依赖 2；可与切片 3 并行）

测试组 F。U4 用户已确认，U5 主会话代定（待用户复核）。

- [x] 写 F 组测试（先失败）
- [x] `stats.rs`、`stats_service.rs`：日程一路取数、`event_count`、按时率和连续天数只看待办
- [x] `todo_service::heatmap_on`、`completion_counts`、`month_summary`、`range_summary`
- [x] 完成列表里的日程（`CompletedItem.kind`）
- [x] F11 的耗时记进实施记录
- [ ] `check.sh rust` 通过（合并后见实施记录；不过的是两项覆盖检查）

## 切片 5：命令行（后端 Codex，依赖 3）

测试组 I。

- [x] 写 I 组测试（先失败），含 `integration.rs` 的链路
- [x] `todo_cmd.rs`：`--kind`、`--due`、`--color`、`--remind` 多值、`list --kind`
- [x] 待办用 `--start` 的兼容、`/morning` 的拒绝说明
- [x] 文字输出、`--stdin` 的新旧键
- [x] `coverage.rs`：`PACKED`、`REMIND`
- [ ] `check.sh rust`、`check.sh coverage` 通过（717 过、2 不过；覆盖检查只剩助手那一半的 10 条，切片 6 接）

## 切片 6：助手（后端 Codex，依赖 5）

测试组 J。

- [x] 写 J 组测试（先失败）
- [x] `actions/mod.rs`：`todo.create`、`todo.update` 的参数说明；`todo.list` 的 `kind`；`open.new` 的 `type: event`
- [x] `actions/write.rs`、`write/details.rs`、`labels.rs`：卡片标题和字段、提议时的校验、默认提醒写进卡片、旧卡片的兼容
- [x] 撤销：新建日程、换类型（`kind` 和 `schedule` 整组检查、整组恢复）、改提醒；监视的字段换成 `reminders` 并加上 `kind`、`color`；旧撤销记录的 `remind_minutes` 仍能用
- [x] `actions/read.rs`、`read/extended.rs`：查询结果的新字段
- [x] `actions/navigation.rs`：`aiolist://new/event`、`new/todo` 的 `due` 和多个 `remind`
- [x] `dashboard-assistant/src/prompt.rs`：三段新说明，去掉 `period`、`remind_minutes`
- [x] `coverage.rs`：三种「故意弄坏」的自测
- [x] `check.sh rust`、`check.sh coverage` 通过

## 切片 7：前端数据层（前端 Opus，依赖契约和小抽屉并入；可与切片 2–6 并行）

测试组 K1。

- [x] 写 K1 组测试（先失败）
- [x] `api/types.ts`、`api/source.ts`、`api/demo.ts`、`api/demoCalendar.ts`
- [x] `model/types.ts`、`model/schedule.ts`、`model/tasks.ts`、`model/groups.ts`、`model/heatmap.ts`
- [x] `sheet/types.ts`（去掉重复声明的 `Schedule`）、`sheet/schedule.ts`、`sheet/value.ts`、新文件 `sheet/remind.ts`
- [x] `links/parse.ts`、`links/useLinks.tsx`
- [x] 共用的日历图标（从 `shell/BottomNav.tsx` 提出来）
- [x] 清掉四份「上午、下午、晚上」的文字
- [x] `check.sh frontend` 通过

## 切片 8：面板和提醒抽屉（前端 Opus，依赖 7；可与切片 9 并行）

测试组 K2、K3。

- [x] 写 K2、K3 组测试（先失败）
- [x] 顶栏「待办｜日程」切换；`sheet/ui.tsx` 的标题位
- [x] `sheet/TodoSheet.tsx`：待办布局（到期一行）、日程布局（开始、结束、全天、颜色行）
- [x] 新文件 `sheet/RemindDrawer.tsx`：预设、自定义、说明行、上限
- [x] `sheet/CreateSheet.tsx`、`TypeTabs`：五个页签，对照 `GlassSplitCalNew`；没有到期时间的待办面板对照 `GlassSplitTodoNoDue`。这两处的截图单独列出
- [x] `shell/useSheets.tsx`、`shell/sheetStore.ts`：打开日程面板、从某一天打开
- [x] `assistant/Cards.tsx`、`assistant/format.ts`、`assistant/fake/*`、`assistant/demo/boards.ts`
- [x] 390×844 对照 `GlassSplitTodoNew`、`GlassSplitEventNew`、`GlassSplitRemind`、`GlassSplitRemindCustom` 截图
- [x] `check.sh frontend` 通过

## 切片 9：首页、日历、统计、待办页（前端 Opus，依赖 7；可与切片 8 并行）

测试组 K4。

- [x] 写 K4 组测试（先失败）
- [x] `home/TaskCard.tsx`、`home/TaskChips.tsx`、`home/Hero.tsx`、`home/TodayCard.tsx`、`home/TaskDetailDialog.tsx`
- [x] `calendar/DayList.tsx`、`calendar/source.ts`、`calendar/DayCell.tsx`、`calendar/DayPopover.tsx`、`calendar/calendar.css`、`calendar/useCalendar.ts`
- [x] `stats/source.ts`、`stats/describe.ts`、`stats/reports.tsx`
- [x] `todo/TodoPage.tsx`、`todo/form.ts`、`todo/PickRow.tsx`
- [x] 到下一个整分重读的定时
- [x] 390×844 对照 `GlassSplitHome`、`GlassSplitCalendar` 截图
- [x] `check.sh frontend` 通过

## 切片 10：收尾（主导会话）

测试组 L。

- [x] 各分支并到一起后 `check.sh full` 通过（并入 `claude/loving-spence-81f148` 的 a4c9906 之后）
- [x] 画板没画的状态逐个截图（34 张在共享笔记 `023-截图/`，交主会话拿给用户看；用户还没看过）
- [x] 模拟器验收（主会话 2026-12-30 在 `295176f` 的包上做，结果见 `docs/dev-log.md`）
- [x] 真实模型验收（主会话 2026-12-30 在模拟器上做，用的是用户自己填的服务）
- [x] 把最后定下的 `remind_times`、默认提醒、09:00 基准告诉 020 的会话，由它改 020 的 spec（写在共享笔记 `023-待办日程拆分-交接.md` 的「给 020 的会话」一节，由主会话转达）
- [ ] `proposal.md` 和 `openspec/README.md` 的状态改成已完成（现在写的是「实现完成，待合并和验收」，模拟器和真实模型验过后再改）；`docs/dev-log.md`、`docs/architecture.md`、`README.md` 由主会话统一更新

## 实施记录

（实施时逐片填写：提交、门禁结果、与 spec 不一致的地方、代定的事项、截图位置。）

### 覆盖门禁在切片 6 之前是红的（2026-12-29）

前端表单 `TodoFormValue`（切片 7，`a666a5c`）已经有 `kind`、`color`、`reminders`，命令行和助手还没接，所以 `coverage::real_coverage`、`coverage::broken_coverage` 两项不过。这是自检门禁该拦的情况，没有加例外去绕开。它们随切片 3（`CreateTodoInput`、`EditTodo`）、5（命令行）、6（助手）逐步接入，到切片 6 做完才会全绿。在那之前，每个后端切片的门禁按「fmt、clippy、build 通过，测试除这两项外全部通过」核对。

### 切片 1（存储和规则，Codex gpt-6.3-astra·high）

- 门禁（主导会话核对 diff 后复跑，2026-12-29）：`cargo fmt --check` 通过；`cargo clippy --workspace --all-targets -- -D warnings` 通过；`cargo test --workspace` 653 过、2 不过、6 忽略，不过的就是上面两项覆盖检查；`cargo build --workspace` 通过。实现的会话在不含切片 7 的隔离副本上跑出 655 过、0 不过。
- 测试先行：V19 的 SQL 先在内存库（bundled SQLite 3.46.0）上试跑通过；A 组先失败 6 项，B、C 组先因缺类型和函数编译不过。
- 新增 `crates/dashboard-core/src/kind.rs`、`kind_tests.rs`、`crates/dashboard-storage/tests/support/kind.rs`（M1–M21 样本）；迁移与 design 的草案一致，V1–V18 没有改。
- **和 spec 不一样、切片 2 要收回的**：`Todo` 的 `kind`、`color`、`reminders` 暂时加了 `skip_serializing`，JSON 里不输出（协议仍是 17）。切片 2 升协议 18 时去掉。在那之前，如果有代码把整条 `Todo` 转成 JSON 再写回，这三个字段会丢；实现的会话查过同步合并、本地写入、助手确认和撤销，没有这样的路径，并加了回归测试 `v19_fields_survive_v17_edit_replay_confirm_and_undo`。
- A6（升级与从头回放一致）目前是测试代码调用共用的解析函数来回放；`sync_merge` 还不认这三个字段，完整回放的等价性在切片 3 之后补验（H 组）。
- spec 自己的出入，已按 ADDED-9 定：`remind_times` 和 `reminders` 一一对应（所以时刻是从晚到早），测试清单 B8 原来写的「按时间先后排」已改。
- 同步来的 `reminders` 必须已经是升序、不重复，否则整个字段跳过（spec ADDED-14 原文就是这样要求的）；本地写入才会帮着排序去重。
- 补读到旧版本跳过的字段时会补写该字段的时间戳，不产生新的同步操作。
- `fixed_day` 固定在当天 00:00；要固定到分钟用 `fixed_now(day, minute)`。

### 切片 10（收尾，主导会话）

- 并入 `claude/loving-spence-81f148` 的 a4c9906（助手撤销修复、毛玻璃五个提交），合并提交 45b7cee，五个两边都改过的文件自动合并，没有冲突。
- 完整门禁（沙盒外，两把锁加临时快照路径，`bash scripts/check.sh full`）退出码 0：Rust 741 过、0 不过、7 忽略，fmt、clippy、build 通过；前端 vitest 108 个文件 1189 项全过，`tsc && vite build` 通过。
- 合并后主导会话在浏览器里用示例数据点了一遍：首页的日程行、日历、日历加号的面板、提醒小抽屉、统计页，正常，控制台没有报错。
- 没做的：模拟器验收（主导会话没用过模拟器、没装过包）、真实模型验收、接真后端跑完整的应用。交接说明在共享笔记 `023-待办日程拆分-交接.md`。

### 切片 6（助手，Codex）

- 门禁（主导会话在沙盒外复跑）：fmt、clippy、build 通过；`cargo test --workspace --no-fail-fast` **737 过、0 不过**、7 忽略；`check.sh coverage` 通过。**覆盖门禁到这里全绿**，切片 1–5 里留着没勾的「check.sh rust 通过」都是因为那两项覆盖检查，现在已经没有不过的测试。助手模拟服务的 24 项这次实际跑过。
- 测试先行：J 组 18 项新测试，实现前 17 项失败，J5（给日程打勾被拒绝）切片 3 已经做了。J12 里新加的「真实卡片缺字段」「`PACKED` 过期」两个自测分支是和实现一起写的，没有单独跑过红灯。
- 测试对应（`crates/dashboard-core/src/assistant_split_tests.rs` 15 项，其余在 `dashboard-assistant` 的 `assistant_detail_tests.rs` 和 `apps/cli/src/coverage.rs`）：J1 `j1_create_event_and_undo`；J2 `j2_due_defaults_and_validation`、`j2_child_and_inactive_reminders`；J3 `j3_convert_and_reject_children`、`j3_reverse_conversion_and_stale_fields`；J4、J6 `j4_reminders_and_j6_restore_array`、`j6_restore_kind_schedule_and_completion`；J5 `j5_no_event_completion`；J6b `j6b_guard_changes_and_color_undo`、`j6b_stale_complete_and_reopen`；J6c `j6c_legacy_clock_and_undo`；J7 `j7_confirm_legacy_draft`；J8 `j8_queries_and_brief`；J9 `j9_panel_urls`、`j9_panel_reminder_types_are_separate`；J10 `j10_prompt_and_action_contract`；J11 `j11_fake_engine_event_and_due`；J12 `j12_split_assistant_bindings` 加两项覆盖检查。
- 和前端对过：Codex 用 Node 把三种卡片（新建日程、待办换成日程、改提醒）的实际 JSON 交给前端现有的 `format.ts`、`client.ts`、`parse.ts`，标题、时间、改前改后、颜色、提醒、地址解析的结果都对。没有启动界面看。
- 新文件：`actions/write/timing.rs`（时间换算、类型切换、字段冲突检查、旧卡片迁移）。
- 动了一处切片 3 的代码：`todo_service/repeat_write.rs` 的整组撤销原来不存类型和换类型时写入的颜色，普通（不重复）的事项也不走这条路；补齐了记录和冲突检查，免得只恢复一半。
- Codex 代定：换类型的卡片 `object` 用原来的对象（「待办」），方向由 `kind` 一行的改前改后表示；没有到期时间时主动设非空的提醒直接拒绝，已有提醒的待办清掉时间时提醒数组保留、卡片写「填了到期时间才会提醒」；旧草稿没展示过提醒的，确认时不凭空加默认提醒；`todo.list` 给 `kind=event` 时默认列出全部没结束的日程；统计卡片在日程数不是 0 时才单列「已结束日程」。
- 已知的小限制：前端的地址解析只保留非空的提醒数组，地址里表达不了「不提醒」；确认写入时 `[]` 能正确保存。

### 切片 5（命令行，Codex）

- 门禁（主导会话在沙盒外分四步复跑）：fmt、clippy、build 通过；测试 717 过、2 不过、7 忽略。
- 覆盖检查：命令行那一半的 10 条缺口和旧改名映射的 2 条都消掉了。`real_coverage` 还报 10 条，全是助手的（`todo.create`、`todo.update` 各缺 `kind`、`kind=todo`、`kind=event`、`color`、`reminders`），切片 6 接。`broken_coverage` 被这 10 条挡在第一步，后面故意弄坏的分支要等切片 6 之后才会完整跑到。没有加例外。
- 测试先行：I 组 14 项定向测试，实现前 1 过 13 不过（I7 给日程打勾被拒绝，切片 3 已经做了）。I5 后来补的粗略时段提示断言单独跑过红灯。
- 测试对应：`apps/cli/tests/integration.rs` 的 `split::i1_i2_due_and_defaults`、`split::i3_event_time_and_color`、`split::i4_multiple_reminders`、`split::i5_legacy_start`、`split::i6_change_kind`、`split::i7_event_cannot_complete`、`split::i8_list_kind_and_counts`、`split::i9_show_state_and_text`、`split::i10_stdin_keys`、`split::i11_stats_and_heatmap`、`split::i12_yesterday_to_tomorrow`；`coverage::i13_split_cli_bindings`。I9 的「当天逾期」文字没有固定时间的开关，靠本地时间过了 00:00 来验。
- 桥接中途断过一次，同一个 Codex 会话续接，续接时没有再传推理强度；工作区里已写的改动保留。
- `--json` 输出这一片没有新增或改名的字段。
- 动了一处 core：`todo_view.rs` 加 `retain_kind` 和共用的 `filter_groups`（原来只能按标签筛，筛完要重算完成数，规则留在 core 里）。
- Codex 代定：`--remind` 可以重复给，也可以逗号分隔，可以混用；`--kind event` 和 `--undated`、`--overdue` 一起给时返回空数组；六个中文颜色名（暖金、玫红、藤紫、湖蓝、青玉、石墨）由命令行换成色值；`--stdin` 里的 `remind_minutes`、`period` 即使传 null 也拒绝；`--start`、`--due`、`--end` 遇到 `/morning` 这类写法都给出改写的例子。

### 切片 3（写入和同步，Codex）

- 门禁（主导会话在沙盒外分四步复跑）：fmt、clippy、build 通过；测试 695 过、2 不过、6 忽略。不过的仍是两项覆盖检查。同步服务的 `h7_tagged_interval_and_concurrent_completion_converge`（现在按日程断言）和新增的 `h8_event_and_todo_exchange_then_convert`（两库一服）这次实际跑过并通过。
- 覆盖检查的报错条数从 6 条变成 22 条（`broken_coverage` 24 条）：写入结构接上三个字段后，检查器开始逐项查命令行和助手有没有入口。Codex 归类为命令行 10 条、助手 10 条、旧 `remind_minutes` 的改名映射过期 2 条——都是切片 5、6 的内容。没有加例外。
- 测试先行：`todo_tests::split`（`todo_split_tests.rs`）23 项，实现前 1 过 22 不过。H7 在旧代码上本来就过；D13 的第一次失败是测试数据编号不合法造成的，不能证明旧实现有问题。后补的几条断言（A6 的后两条样本、转换边界、旧助手多提醒恢复）和同步服务的 H7、H8 没有单独跑过红灯。
- 测试对应：D1–D13、H1–H9、A6 各一个同名前缀的函数（`d1_due_defaults_and_audit` … `h9_legacy_event_completion_and_occurrence_are_hidden`、`a6_v18_upgrade_matches_remote_replay`）。H3 枚举了全部 24 种到达顺序。A6 用 V18 的实际迁移和 V19 的 `apply_remote_ops` 回放，比较原始行、字段时钟、日志和详情。
- 收回的过渡代码：`Todo`、`CreateTodoInput`、`EditTodo` 的 `remind_minutes`；`legacy_reminder_ids`；重复写入里把读取结果改回旧端点的逻辑；助手直接读旧字段的适配。库里的旧列和旧同步字段的解析保留，供回放和兼容。
- 为了编译做的最小适配（留给后面）：命令行旧的 `--remind` 转成单元素数组、`--no-remind` 清除（切片 5 做 `--kind`、`--due`、`--color`、多个 `--remind`）；助手旧的单个提醒参数转数组、提议阶段拒绝给日程打勾（切片 6 做参数说明、卡片、撤销）。旧的单提醒操作改到多提醒的条目时，改前的值保留完整数组，恢复时不截断。
- 代定并写进 spec ADDED-1：新建时没给 `kind` 又带子任务的一律是待办，起止都填时到期取结束。
- Codex 代定：换类型放在 `repeat_write::edit`（普通编辑和重复编辑共用的写入路径）；重复日程改结束日期也算改日期，从所选那一次重新起算，只改钟点、标题、颜色、提醒不重置。

### 切片 4（统计和热力图，Codex，在单独的工作区里做）

- 在 `.claude/worktrees/r3-023-slice4`（本地分支 `claude/r3-023-slice4`）里和切片 3 并行做，做完拣回主分支。
- 门禁（那个工作区里沙盒外复跑）：fmt、clippy、build 通过；测试 681 过、2 不过、7 忽略。拣回主分支后（切片 3、4 合在一起）复跑：705 过、2 不过、7 忽略，三个两边都改过的文件自动合并，没有冲突。
- 测试先行：F1–F11（`f1_end_day_and_minute` … `f11_year_1000_tasks_50_daily_events`）先写，10 条失败、F8 本来就过（待办原来就按天比）。
- F11 的耗时：1000 条已完成待办加 50 条从两年前起每天重复的日程，读 2026 自然年，一次约 665 毫秒（调试构建，内存库，不含造数；18250 次已结束日程）。Codex 测的，是 `#[ignore]` 的手动计时测试，没有时限断言。
- 字段和前端的 `stats/types.ts`、`api/types.ts` 逐项对过，没有出入。
- 范围外的适配：`v10_baseline.json` 的热力图 7 天各补 `event_count: 0`；`apps/desktop/src-tauri/src/stats_commands.rs` 的旧测试补新字段（主导会话改的）。
- Codex 代定：`planned_count` 是全部完成数加未完成待办数（已结束的日程计入，没结束的不计）；全天日程在完成列表里排在同一天有钟点的后面；`completion_counts` 仍只数待办，供连续天数用，首页另用 `ended_events` 合并日程。
- 留给后面：命令行的完成明细把已结束的日程写成「按时」（切片 5）；助手的统计卡片没有单列日程数（切片 6）。

### 切片 2（读取，Codex）

- 门禁（主导会话在沙盒外分四步复跑）：fmt 通过；clippy（全工作区，含桌面端）通过；`cargo test --workspace --no-fail-fast` 671 过、2 不过、6 忽略；`cargo build --workspace` 通过。不过的是 `coverage::real_coverage`、`coverage::broken_coverage`（见上面「覆盖门禁在切片 6 之前是红的」）。
- Codex 的沙盒不能监听本地端口，助手模拟服务、插件回环、同步服务这 50 项测试在它那边跑不了，以主导会话的复跑为准。它申请过沙盒外运行，转交的会话没有放行。
- 测试先行：先因缺三个查询入口编译失败，补入口后 15 项按预期失败（E3 的行为本来就对），实现后 16 项新测试通过。收尾修正的 4 项回归测试也是先失败。
- 测试对应：E1–E11 在 `todo_tests.rs`（`e1_migration_matrix_all_reads` … `e11_legacy_period_snapshot_is_read_as_due_date`，另有 `e8_context_counts_same_day_overdue_without_carrying`），G1–G4、G6 在 `repeat_tests.rs`（`g1_event_occurrences_follow_time_only` 等；同文件里另有更早变更包的同前缀函数）。G5 没有单独的测试。
- **两处口径以 spec 为准，是任务说明和测试清单写错了**，已改回并改了清单的 E6、E8：月汇总和区间汇总的 `done_count` 含已结束的日程（ADDED-6）；`overdue_todo_count` 含当天过了钟点的（ADDED-4）。
- 三个新字段去掉了切片 1 留的 `skip_serializing`；`Todo` 的 JSON 去掉了 `remind_minutes`（Rust 内部字段还在，切片 3 去掉）。
- 过渡代码，切片 3 收回：`legacy_reminder_ids`（旧入口仍写单个提醒时，读取时换成数组）；助手和重复写入里读旧字段的适配（动到 `actions/write.rs`、`write/details.rs`、`repeat_write.rs`）；收旧日期参数的转换适配（统计、助手还在用，所以不是所有调用都改成了「现在」）。
- 范围外的测试跟着改了：`apps/desktop/src-tauri/src/todo_commands.rs` 的 `day_counts_response_matches_typescript`（补两个新字段）、`apps/sync-server/tests/client.rs` 的 5 条（待办读出来只有 `end`）。其中 `h7_tagged_interval_and_concurrent_completion_converge` 改成两台设备读出来的互相比，留了注释：写入接上类型后（切片 3）这里应读成日程。
- 另改了 `todo summary` 的文字输出：待办完成数里扣掉已结束的日程，免得重复。

### 切片 8（面板和提醒抽屉，Opus）

- 门禁：`check.sh frontend` 通过，vitest 104 个文件 1163 项（切片 9 之后是 1118 项），`tsc && vite build` 通过。实现的会话跑了一次，主导会话复跑一次。
- 测试先行：K2、K3 每条都有测试，先写、先跑出 7 个文件 33 项失败（`draft.test.ts`、`remindDrawer.test.tsx` 因实现不存在整个文件没载入，不在 33 项里）。实现后改过一处断言：去掉了对内部属性 `active` 的检查。
- 截图 23 张（「面板-」开头 22 张 + 「首页-点开日程-编辑面板」）在共享笔记目录 `023-截图/`。主导会话逐张对照了 `GlassSplitTodoNoDue`、`GlassSplitCalNew`、`GlassSplitRemindCustom` 三张画板，布局、颜色、文字一致，只有示例数据不同。**`面板-不填到期时间的待办.png`、`面板-日历的加号.png` 两张对应用户还没看过的画板，要单独拿给用户看。**
- 在 `?demo` 里点过：首页点日程开编辑面板、长按仍是详情、点待办没反应；日程切待办再切回时间还在；没有到期时间时提醒点不动；日历选一天点加号、五个页签来回切、保存；助手卡片「打开面板」。
- 没看过的：真机、安卓模拟器、真实键盘弹起时的样子、真后端。
- 新文件：`sheet/draft.ts`（草稿的状态函数）、`sheet/RemindDrawer.tsx`；`sheet/Drawer.tsx` 补了圆形加号 `AddButton`。
- 过渡代码已删：`settle`、`REMIND_CHOICES`、`remindText`、`withRepeatDay`、`clearStart`、`clearEnd`。
- 范围外只碰了 `home/HomePage.tsx`、`home/TodayCard.tsx`（接 `onOpenEvent`，D2）。
- 和画板的出入：`GlassSplitEventNew` 的重复一行写「每周 · 周一」，现在只写「每周」（022 的重复行，没改）。
- 代定的事记在 proposal 的 D10–D14。
- 留着没改的同类情况：日历加号里，待办填了子任务后切到生日、纪念日或倒数日，只带走名称、备注和日期，子任务不带过去也没有提示。这是换页签原有的做法，不在本包范围，留给主会话定。
- 要后端对上的（切片 6）：助手卡片靠字段名 `kind` 省掉重复的「类型」一行；「当天 09:00 起算」「填了到期时间才会提醒」这两句由后端给文字，前端原样显示。

### 切片 9（首页、日历、统计、待办页的日程行，Opus）

- 门禁：`check.sh frontend` 通过，vitest 101 个文件 1118 项（切片 7 之后是 1089 项），`tsc && vite build` 通过。实现的会话跑了一次，主导会话核对 diff 和截图后复跑一次。
- 测试先行：29 条新测试先于实现写，首次运行 24 条失败、5 条当时就过（如 `msToNextMinute`，本来就有）。
- 截图 11 张（示例数据源，390×844 两倍图，本机无界面浏览器截的）在共享笔记目录 `023-截图/`。主导会话对照了 `GlassSplitHome`、`GlassSplitCalendar` 两张画板：日程行的图标取色、没有勾选框、胶囊、已结束变灰与画板一致；示例数据不同。
- 浏览器里实测过：日程 17:59 是「进行中」、18:00 后变「已结束」；16:30 到期的待办 16:30 不逾期、16:31 变「已逾期」；日历里日程行短按开编辑、长按开详情、左滑出操作。
- 没在浏览器里看过的：统计页含日程的小窗、完成列表和没有按时率时的「–」（示例数据里统计没有日程，只有静态渲染测试）。
- 改了范围外的共用文件：`model/types.ts`（`TaskItem.location`、胶囊加 `ongoing`）、`model/tasks.ts`、`model/day.ts`（`minuteOf`）、`model/deletion.ts`（日程的删除问句）、`api/demoCalendar.ts`。
- 代定（主导会话认可）：地点胶囊只给日程显示；日程的链接、图片胶囊排在地点后面；左滑删除日程问「删除这条日程？」；整月色块上日程颜色太浅时用现成的 `coverColor` 压深（白字要看得清）；待办页没有另加整分定时，它本来每 4 秒重读一次。
- **等主会话或用户定的**：
  1. 首页点日程行现在没有反应（长按看详情），spec 只写了日历里点开是编辑面板。要首页也能点开，给 `TaskCard` 传 `onOpenEvent` 即可。
  2. 月报「完成情况」的「计划 N 件」改成了按时 + 顺延 + 未完成，只算待办（原来是完成 + 未完成，会把日程混进去）。
- 留给切片 8：从日历点开日程，面板还是「编辑待办」，带勾选框、子任务和「删除待办」。

### 切片 7（前端数据层，Opus）

- 门禁：`check.sh frontend` 通过，vitest 97 个文件 1089 项（原 1027 项），`tsc && vite build` 通过。实现的会话跑了一次，主导会话核对 diff 后复跑一次。
- 新增 `api/demoRules.ts`、`sheet/remind.ts`、`home/icons.tsx` 的 `CalendarIcon` 及对应测试；`api/types.ts` 与 spec 契约逐项核对过。
- **没有严格先失败再实现**：三个新测试文件写在实现之前但没有先跑；K1.3–K1.6、K1.8、K1.9 的测试是实现之后补的。
- 没有在浏览器或模拟器里看过界面，也没有和真实后端连起来跑。
- **过渡状态**（切片 8、9 完成前本分支的界面不能单独发出去）：
  - `sheet/TodoSheet.tsx` 仍是「开始、结束」两行，保存时由 `when.settle()` 定类型；提醒仍是单选，读写 `reminders[0]`，已有多个提醒的在这里重选会覆盖成一个；颜色没有入口。→ 切片 8
  - `links/useLinks.tsx` 的 `new/event` 打开的还是现有面板。→ 切片 8
  - 日程行仍有勾选框，点了请求会发出、后端拒绝。→ 切片 9
  - `stats/describe.ts` 的按时率和顺延件数还在用 `done_count` 当分母，要先减去 `event_count`。→ 切片 9
  - `calendar/source.ts` 的 `entryKind` 还没认日程状态和当天过钟点的逾期。→ 切片 9
- 代定（主导会话认可，spec 没写清）：远期日期沿用现有写法带星期；地址里提醒超过 5 个时保留靠前的 5 个；`new/event` 只有开始时补一小时；新建总是写明 `kind`，有日期时总是写明 `reminders`。

### 切片 0

- 2026-12-29：四件套和测试用例清单初稿。只读了代码和文档，没有跑任何门禁、构建或测试。
- 自己读代码核实过的：domain 的 `Schedule` 和 `Todo`、storage 的迁移写法和 `todo_repo` 的查询、core 的 `schedule.rs`、`todo_view.rs`、`context_service.rs`、`stats.rs`、`sync_merge.rs`、`todo_service.rs` 的函数清单、`repeat.rs`、`special_day.rs`、助手的动作清单、命令行的 `todo_cmd.rs` 和 `coverage.rs`。
- 前端现状来自一次只读梳理（Opus），design 里的前端文件清单按它写，没有逐个文件自己复核。
- 另派了一次后端只读梳理（Codex）。它在初稿提交（`1fc232f`）之后交回，全文约 20 万字符，我读了其中的「今天」入口、旧库构造、同步跳过规则、撤销数据、耦合点末尾几节和不确定项，据此补了 design 的「旧写法还留在哪些地方」「有记录才算完成写在哪些地方」两节和几条用例。其余章节（各层逐项的行号）没有逐条读，实现各切片时由负责的后端会话对照原文。它的结论来自读源码，没有跑构建和测试，也没有读真实的用户数据库。
