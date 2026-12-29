# 缺口表

> 2026-12-29 按代码核对，基线 `3be579c`。以界面上能设置或操作的每一项为准。
> 「前 → 后」是改动前后。卡片：确认卡片上看不看得到。读回：`--json` 里有没有。
> 以后由自检门禁保证，本表只记录这一次的结果。

## 待办明细（新建、编辑面板）

| 功能项 | 界面 | 命令行 | 助手 | 卡片 | 读回 |
|---|---|---|---|---|---|
| 标题 | 有 | `--title` | 有 | 有 | `title` |
| 开始、结束、全天、时段 | 有 | `--start --end --all-day` | 有 | 有 | `schedule` |
| 重复 | 有 | `--repeat` | 有 | 有 | `repeat` |
| **提醒** | 有 | `--remind --no-remind` | **没有 → `remind_minutes`** | **没有 → 有** | `remind_minutes`、`remind_at` |
| 地点 | 有 | `--location` | 没有 → `location` | 没有 → 有 | `location` |
| 备注 | 有 | `--notes` | 没有 → `notes` | 没有 → 有 | `notes` |
| 标签 | 有 | `--tag` | 有 | 有 | `tag_id` |
| 子任务（新建时） | 有 | 只有 `--stdin` → `--child` | 没有 → `children` | 没有 → 有 | `children` |
| 子任务（已有待办） | 有 | `--parent` | 没有 → `parent` | 没有 → 有 | `children` |
| 子任务改名 | 有 | `todo edit` | 有，用子任务代号 | 有 | `title` |
| 链接 | 有 | `--link`、`attach-link` | 没有 → `links`、`add_links` | 没有 → 有 | `attachments` |
| 图片 | 有 | `attach-image` | 例外：以后 | — | `attachments` |
| 移除附件、删子任务 | 有 | `detach`、`delete` | 例外：随删除一起定 | — | — |

## 待办操作

| 功能项 | 界面 | 命令行 | 助手 |
|---|---|---|---|
| 完成 | 点圈、左滑 | `todo done` | 有 |
| 取消完成 | 点圈 | `todo reopen` | 没有 → `todo.reopen` |
| 改日期（左滑、顺延） | 有 | `todo move`、`edit` | `todo.update` |
| 批量完成、改期、归类 | 有 | 逐条 | 一张卡片 30 条 |
| 删除、批量删除 | 有 | `delete`、`delete-many` | 例外：等设计稿 |
| 看详情 | 有 | `todo show` | 没有 → `todo.show` |
| 按标签筛选 | 有 | 没有 → `list --tag` | 没有 → `todo.list tag` |
| 逾期、没有日期的 | 有 | `--overdue`、`--undated` | 没有 → `todo.list scope` |
| 看附件图片 | 有 | 没有 → `export-image` | 例外：以后 |
| 附件排序 | 接口有、没有入口 | 没有 → `move-attachment` | 例外：拖动更快 |

## 特殊日

| 功能项 | 界面 | 命令行 | 助手 | 卡片 | 读回 |
|---|---|---|---|---|---|
| 类型、名称、日期、重复 | 有 | 有 | 有 | 有 | 有 |
| **提醒（提前几天、几点）** | 有 | `--remind 1@09:00` | **没有 → `reminders`** | **没有 → 有** | `reminders` |
| 颜色 | 有 | `--color` | 写死暖金 → `color` | 写死 → 实际颜色 | `color` |
| 备注 | 有 | `--notes` | 没有 → `notes` | 没有 → 有 | `notes` |
| 修改以上各项 | 有 | `special-day edit` | 没有 → `special_day.update` | 没有 → 有 | 有 |
| 放到首页 | 有 | `set-home` | 没有 → `home` | 没有 → 有 | `home_position` |
| 看详情、看已过去的 | 有 | `show`、`list` | 没有 → `special_day.show`、`past` | — | 有 |
| 删除 | 有 | `delete` | 例外：等设计稿 | — | — |
| 拖动排序 | 有 | `reorder` | 例外：拖动更快 | — | — |

## 标签、日历、统计

| 功能项 | 界面 | 命令行 | 助手 |
|---|---|---|---|
| 看标签 | 有 | `tag list` | 没有 → `tag.list` |
| 新建标签 | 有 | `tag add` | 只能随待办 → `tag.create` |
| 改名、改颜色 | 没有入口 | `tag edit` | 没有 → `tag.update` |
| 看某一天 | 有 | `todo list --day` | 有 |
| 看一段时间 | 有 | `--from --to` | 没有 → `day.agenda to` |
| 本周、本月、本年 | 有 | `stats report` | 有 |
| 以前的时段、最近 7 或 30 天 | 有 | `--anchor`、`--rolling` | 没有，会答成本周 → 有 |
| 完成了哪几件 | 有 | `stats completed` | 没有 → `stats.completed` |

## 设置、同步、助手自身

| 功能项 | 界面 | 命令行 | 助手 |
|---|---|---|---|
| 主题色、明暗、每周第一天、顺延提醒 | 有 | 没有专门命令 → `settings set` | 有 |
| 长按小球说话 | 有 | 没有 → `settings set` | 没有 → `settings.update` |
| 读当前设置 | 有 | 没有 → `settings get` | 没有 → `settings.get` |
| 助手在哪里运行 | 固定显示 | 没有 → `settings set` | 例外：只有一种可用 |
| 看用的模型 | 有 | 没有 → `assistant model` | 没有 → 写进提示 |
| 换模型、思考强度 | 有 | 例外：以后 | 例外：以后 |
| 换服务、填密钥 | 有 | 例外 | 例外：本人操作 |
| 看同步状态 | 有 | `sync status` | 没有 → `sync.status` |
| 立即同步 | 有 | `sync run` | 例外：不能放进确认事务 |
| 同步地址和令牌 | 有 | `sync config` | 例外：本人操作 |
| 看会话 | 有 | `assistant sessions/show` | 例外：只带最近六轮 |
| 确认、撤销、发消息、附件 | 有 | 例外：外部 AI 直接用 `action run` | 例外：必须用户点 |
| 能做什么 | — | `action list` | 没有 → `capabilities.list` |

## 例外与理由

正文以 `crates/dashboard-core/src/actions/exceptions.rs` 为准，`dashboard action run capabilities.list --json` 可查。
