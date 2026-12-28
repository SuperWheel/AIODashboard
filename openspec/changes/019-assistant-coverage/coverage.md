# 功能覆盖对照表

> 2026-12-28 按代码逐项核对，基线 `e4905e4`。来源：`apps/desktop/src/next/` 各页面和面板、`apps/desktop/src-tauri/src/` 的命令、`crates/dashboard-core/src/` 的用例、`apps/cli/src/`、`crates/dashboard-core/src/actions/`、`crates/dashboard-assistant/src/prompt.rs`。

## 怎么看

- **core / Tauri / 命令行**：有没有对应的用例、界面命令、`dashboard` 子命令。命令行都支持 `--json`。
- **助手动作**：动作清单里有没有。
- **提示词**：有没有教模型用。动作说明会自动进工具说明，所以有动作时默认「有」，只在需要额外规则时单独写。
- **缺口**：`命令行`、`动作`、`提示词` 是缺在哪一层；`有意` 是故意不开放；`界面` 是应用自己也没做。
- **建议**：`本轮` 是 019 已补；`补`、`以后`、`不补` 要用户定，理由见 [proposal.md](proposal.md)「其余缺口」。

## 结论

- 手机端能做的事，core 都有用例，界面都走 Tauri 命令。
- 待办、标签、特殊日、统计在命令行里基本齐全，字段够 AI 用。命令行真正缺的是：模型服务的查看与切换、界面设置的读取和两项设置、助手会话的确认、撤销、删除，附件排序。
- **主要缺口在动作清单。** 改动前有 14 个动作，待办只能带标题和时间，标签、地点、提醒、备注、子任务、链接都带不了；不能取消完成、不能删；特殊日只能新建，不能改。
- 提示词没有把现有标签告诉模型，所以即使动作支持标签，它也不知道该用哪个。本轮一起补了。

## 待办

| 功能 | core | Tauri | 命令行 | 助手动作 | 提示词 | 缺口 | 建议 |
|---|---|---|---|---|---|---|---|
| 新建，填标题 | `todo_service::create` | `todo_create` | `todo add` | `todo.create` | 有 | 无 | — |
| 开始、结束、全天、时段 | 有 | 有 | `--start --end --all-day` | `schedule` | 有 | 无 | — |
| **新建时带标签** | 有 | 有 | `--tag` | 原来写死为空 | 没教 | 动作、提示词 | **本轮** |
| **给已有待办加、改、去掉标签** | `edit` | `todo_edit` | `todo edit --tag / --no-tag` | 原来没有 | 没教 | 动作、提示词 | **本轮** |
| **批量归类** | 逐条 `edit` | 逐条 | 逐条 `todo edit` | 原来没有 | 没教 | 动作、提示词 | **本轮** |
| 备注 | 有 | 有 | `--notes` | 没有 | — | 动作 | 补 |
| 地点 | 有 | 有 | `--location` | 没有 | — | 动作 | 补 |
| 提醒 | 有 | 有 | `--remind / --no-remind` | 没有 | — | 动作 | 补 |
| 新建时带子任务 | `children` | 有 | `todo add --stdin` | 没有 | — | 动作 | 补 |
| 给已有待办加子任务 | `parent_id` | `todo_create` | `todo add --parent` | 没有 | — | 动作 | 补 |
| 子任务改名、改时间、改标签 | `edit` | `todo_edit` | `todo edit` | `todo.update`，要先拿到代号 | 有 | 无 | — |
| 换父任务、提成顶层 | `set_parent` | `todo_set_parent` | `todo edit --parent / --no-parent` | 没有 | — | 动作（界面也没有入口） | 以后 |
| 改标题、改时间 | `edit` | 有 | 有 | `todo.update` | 有 | 无 | — |
| 完成 | `set_done` | `todo_set_done` | `todo done` | `todo.complete` | 有 | 会连带子任务时不代做，有意 | — |
| 取消完成 | `set_done` | 同上 | `todo reopen` | 没有 | — | 动作 | 补 |
| 批量完成 | 逐条 | 逐条 | 逐条 | 一张卡片最多 30 条 | 有 | 无 | — |
| 添加链接 | `attach_link` | `todo_attach_link` | `todo attach-link`、`--link` | 没有 | — | 动作 | 补 |
| 添加图片 | `attach_image*` | `todo_attach_image_bytes` | `todo attach-image` | 没有 | — | 动作，归 017、018 的附件 | 以后 |
| 移除链接、图片 | `detach` | `todo_detach` | `todo detach` | 没有 | — | 动作 | 以后 |
| 附件排序 | `reorder_attachment` | `todo_reorder_attachment` | 没有 | 没有 | — | 命令行、动作（界面也没有入口） | 不补 |
| 查看图片 | `blob_store` | `todo_read_image` | 只给摘要，不能取出文件 | 没有 | — | 命令行 | 以后 |
| 待办手动排序 | `edit.sort_order` | 有 | `--sort-order` | 没有 | — | 界面没有入口 | 不补 |
| 删除一条、批量删除 | `set_deleted*` | `todo_set_deleted*` | `todo delete / delete-many` | `data.clear` 只带路 | 有 | 有意 | 补，条件见 proposal |
| 恢复已删除 | `set_deleted*` | 有 | `todo restore / restore-many` | 没有 | — | 动作（界面也没有入口） | 随删除一起定 |
| 搜索 | `search` | `todo_search` | `todo search` | `todo.search`，只搜未完成 | 有 | 搜不到已完成的 | 补 |
| 按标签筛选 | 前端筛 | `todo_range` | 没有按标签筛的参数，要自己过滤 JSON | 没有 | — | 命令行、动作 | 补 |
| 列出没有日期的、逾期的 | `undated`、`day_agenda` | 有 | `todo list --undated / --overdue` | `todo.list`（本轮新增）能列全部未完成，不能只要逾期 | 有 | 部分 | 随「按标签筛选」一起 |
| 看一条的详情 | `show` | `todo_show` | `todo show` | 没有，只能打开那一条 | — | 动作：助手读不到备注、地点、子任务 | 补 |
| 重复 | 没有 | 没有 | 没有 | 没有 | — | 归 016 | 016 |

## 标签

| 功能 | core | Tauri | 命令行 | 助手动作 | 提示词 | 缺口 | 建议 |
|---|---|---|---|---|---|---|---|
| **看有哪些标签** | `tag_service::list` | `tag_list` | `tag list` | 不用动作，直接写进提示 | 原来没有 | 提示词 | **本轮** |
| **新建标签（归类时顺带）** | `create` | `tag_create` | `tag add` | 随待办一起，卡片标明 | 原来没有 | 动作 | **本轮** |
| 单独新建标签 | 同上 | 同上 | `tag add` | 没有 | — | 动作 | 补 |
| 改名、改颜色 | `edit` | `tag_edit` | `tag edit` | 没有 | — | 动作（界面也没有入口） | 补 |
| 排序 | `edit.sort_order` | `tag_edit` | `tag edit --sort-order` | 没有 | — | 动作（界面也没有入口） | 以后 |
| 删除、恢复 | `set_deleted` | `tag_set_deleted` | `tag delete / restore` | 没有 | — | 有意（界面也没有入口） | 以后 |
| 合并两个标签 | 没有 | 没有 | 没有 | 没有 | — | 应用没有这个功能 | 以后 |

## 特殊日

| 功能 | core | Tauri | 命令行 | 助手动作 | 提示词 | 缺口 | 建议 |
|---|---|---|---|---|---|---|---|
| 新建生日、纪念日、倒数日 | `create` | `special_day_create` | `special-day add` | `special_day.create` | 有 | 无 | — |
| 新建时带提醒、颜色、备注 | 有 | 有 | `--remind --color --notes` | 没有，颜色固定暖金 | — | 动作 | 补 |
| 改名称、日期、重复、提醒、颜色、备注 | `edit` | `special_day_edit` | `special-day edit` | 没有 | — | 动作 | 补 |
| 图标 | 按类型固定，不能单独改 | — | — | — | — | 应用没有这个功能 | — |
| 删除、批量删除 | `set_deleted` | `special_day_set_deleted` | `special-day delete` | 没有 | — | 有意 | 随待办删除一起定 |
| 恢复 | `set_deleted` | 有 | `special-day restore` | 没有 | — | 动作（界面也没有入口） | 同上 |
| 拖动排序 | `reorder` | `special_day_reorder` | `special-day reorder` | 没有 | — | 动作 | 不补 |
| 选首页显示哪几张 | `set_home` | `special_day_set_home` | `special-day set-home` | 没有 | — | 动作 | 以后 |
| 看最近的 | `list` | `special_day_list` | `special-day list` | `special_day.upcoming` | 有 | 看不到已过去的倒数日 | 以后 |
| 看一个的详情 | `show` | `special_day_show` | `special-day show` | 只能打开 | — | 动作 | 以后 |

## 日历

| 功能 | core | Tauri | 命令行 | 助手动作 | 提示词 | 缺口 | 建议 |
|---|---|---|---|---|---|---|---|
| 看某一天 | `day_agenda` | `todo_day_agenda` | `todo list --day` | `day.agenda` | 有 | 不列当天已完成的 | 以后 |
| 看一段时间 | `calendar`、`list_range` | `todo_calendar`、`todo_range` | `todo list --from --to` | 没有，只能一天一天查 | — | 动作：「下周有什么安排」要查七次 | 补 |
| 每天几件、深浅 | `range_summary` | `todo_month_summary` | `todo summary` | 没有 | — | 动作 | 以后 |
| 打开日历的某一天 | — | — | `action run open.page` | `open.page` | 有 | 无 | — |
| 月、周视图切换 | 纯界面 | — | — | 没有 | — | 纯界面操作 | 不补 |
| 搜索日程、日期跳转、日期推算 | 前两项有数据 | — | — | — | — | 界面：面板还是空的 | 等设计 |

## 统计

所有的数都由 `stats_service::report` 一次算好，界面走 `stats_report`、`stats_completed`，命令行是 `stats report`（给出全部字段）和 `stats completed`。缺的只在助手这一层：原来 `stats.summary` 只取了四个数。

| 页面上的内容 | 出现在 | 命令行 `stats report` 字段 | 助手能不能读到 | 缺口 | 建议 |
|---|---|---|---|---|---|
| 完成、按时、顺延完成、未完成的件数 | 周、月、年 | `done_count` 等 | 能 | 无 | — |
| **每天完成几件、日均、哪天最多** | 周、月 | `series`、`average_done` | 原来不能 | 动作 | **本轮** |
| **每月完成几件、月均** | 年 | `series` | 原来不能 | 动作 | **本轮** |
| **标签分布** | 周、月、年 | `tags` | 原来不能 | 动作 | **本轮** |
| **哪个时段最多** | 周 | `busiest_band` | 原来不能 | 动作 | **本轮** |
| **活跃天数、连续天数** | 月、年 | `active_days`、`current_streak`、`longest_streak` | 原来不能 | 动作 | **本轮** |
| **本年的纪录（最多的一天、一个月）** | 年 | `records` | 原来不能 | 动作 | **本轮** |
| 每天各时段的格子、一周里哪天完成得多（平均）、每月按时完成率 | 周、月、年 | `time_heatmap`、`weekday_average`、`series` | 不能 | 动作 | 以后：很少这样问 |
| 待处理的事项 | 周 | `open_items` | 只有件数；内容可用 `todo.list`、`day.agenda` 查 | 部分 | 不补 |
| 词云 | 月、年 | `words` | 不能 | 动作 | 不补：看图更直接 |
| 看以前的某一周、月、年，最近 7 天、30 天 | 周、月、年 | `--anchor`、`--rolling` | 不能，问「上周」会答成本周 | 动作（要加参数） | 补 |
| 某天完成了哪几件、某个标签最近完成的 | 小窗 | `stats completed` | 不能 | 动作 | 补 |

## 设置

| 功能 | core | Tauri | 命令行 | 助手动作 | 提示词 | 缺口 | 建议 |
|---|---|---|---|---|---|---|---|
| 主题色、明暗、每周第一天、顺延提醒 | `preferences` | `preferences_set` | `action run settings.update` | `settings.update` | 有 | 无 | — |
| 读取当前设置 | `preferences::get` | `preferences_get` | 没有 | 没有 | — | 命令行、动作：问「现在是什么主题色」答不了 | 补 |
| 长按小球说话 | `preferences` | `preferences_set` | 没有（`settings.update` 只收四项） | 有意不收 | — | 命令行、有意 | 补 |
| 助手在哪里运行 | 有键，没有用处 | 有 | 没有 | 有意不收 | — | 应用只支持本机 | 不补 |
| 立即同步、看同步状态 | `sync_service` | `sync_run`、`sync_status` | `sync run / status` | 没有 | — | 动作 | 以后 |
| 同步服务器、访问令牌 | `config_set` | `sync_config_set` | `sync config`，令牌只走标准输入 | `sync_account.manage` 只带路 | 有 | 有意 | 保持 |
| 看用的哪个服务和模型 | `assistant_provider` | `assistant_settings_get` | 没有 | 没有 | — | 命令行、动作 | 补（只读，不含密钥） |
| 换模型、思考强度 | 有 | `assistant_model_set`、`assistant_thinking_set` | 没有 | 没有 | — | 命令行、动作 | 以后 |
| 换服务、增删改第三方服务 | 有 | `assistant_provider_*`、`assistant_models_*` | 没有 | 没有 | — | 有意：换服务要用户看过提示并同意，数据会发往别处 | 不补 |
| 填、清除密钥 | 有 | `assistant_key_*` | 没有 | `model_key.manage` 只带路 | 有 | 有意：密钥只能用户自己填 | 保持 |
| 导出我的数据 | 没有 | 没有 | 没有 | 没有 | — | 界面：没有后端，入口不显示 | 以后 |
| 打开设置的某一页 | — | — | `action run open.page` | `open.page` | 有 | 无 | — |

## 助手自身

| 功能 | core | Tauri | 命令行 | 助手动作 | 提示词 | 缺口 | 建议 |
|---|---|---|---|---|---|---|---|
| 说话、停止 | `dashboard-assistant` | `assistant_send`、`assistant_cancel` | 没有 | — | — | 命令行：外部 AI 不需要经助手做事 | 不补 |
| 确认、撤销卡片 | `confirm`、`undo` | `assistant_confirm`、`assistant_undo` | 没有 | 模型不能替用户点，有意 | — | 有意：确认必须由用户点 | 保持 |
| 看以前的会话 | `list_sessions`、`load_session` | 有 | `assistant sessions / show` | 没有 | — | 模型只带最近六轮 | 不补 |
| 删除会话、清空会话 | `delete_session`、`clear_sessions` | `assistant_session_delete`、`assistant_sessions_clear` | 没有 | 没有 | — | 命令行（界面也没有入口） | 以后 |
| 附带近期待办的开关 | `set_include_todos` | `assistant_include_todos_set` | 没有 | 没有，有意 | — | **界面没有入口**，关不掉也打不开 | 补界面，不给助手 |
| 打开页面、某条待办、新建面板 | `actions::navigation` | — | `action run open.*` | `open.page`、`open.new` | 有 | `open.new` 不能预填标签 | 以后 |

## 经典界面里的功能

打卡任务、项目、笔记、收件箱、重要日、插件、全局搜索只在桌面端的经典界面，手机端没有入口。命令行都有对应命令（`task`、`project`、`note`、`inbox`、`library`、`plugin`、`search`）。助手一项都没有，这是有意的：手机端看不到的东西，助手写进去用户也找不到。`dashboard search` 只搜这几类，不搜待办和特殊日，找待办要用 `todo search`。建议不补，等电脑端界面重做时再看。
