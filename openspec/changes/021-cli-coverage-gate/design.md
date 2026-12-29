# Design 021

### 决策 1：通用办法用「自检门禁」，单一来源只到动作清单

- **比较**：

| | 单一来源：由一份声明生成表单、命令行、动作 | 自检门禁：比对各层，缺了就失败 |
|---|---|---|
| 新功能自动出现 | 是 | 否，但漏了会被拦住 |
| 对已发布命令的影响 | 命令名、参数、校验都要改成生成的，会破坏已有脚本 | 没有 |
| 表单 | 界面的分组、默认值、联动无法从声明生成 | 不涉及 |
| 能覆盖例外 | 仍需要例外机制 | 本身就有 |

- **选择**：自检门禁必须有。动作清单本来就是单一来源：助手的工具说明、`action list`、`action run`、`capabilities.list` 都由它生成，本包继续扩大它，不再往外推。
- **后果**：新功能不会自动出现在命令行里，但不接就提交不了。

### 决策 2：能从代码取的不手写

- **选择**：

| 内容 | 来源 |
|---|---|
| 界面调用的命令 | 扫描 `apps/desktop/src/next/**/*.ts(x)` 里的 `invoke("…")`，跳过测试 |
| 桌面端登记的命令 | `generate_handler![…]` |
| 表单字段 | `sheet/types.ts` 的 `TodoFormValue`、`DayFormValue` |
| 输入字段 | 对 core 输入结构做一次 serde 探测，取出它声明的字段名 |
| 设置项 | `preferences` 的键 |
| 命令行 | clap 的命令树 |
| 助手 | 动作清单的参数说明 |

- 只手写一张「命令 ↔ 子命令 ↔ 动作」的对应表，因为 `todo_create`、`todo add`、`todo.create` 的名字推不出来。漏登记、登记了不存在的名字都会失败，所以它不会悄悄过期。
- **后果**：对应表放 `apps/cli/src/coverage.rs`，只在测试时编译。

### 决策 3：例外清单是产品数据，放 core

- **选择**：`crates/dashboard-core/src/actions/exceptions.rs`，每条有名称、层（命令行或助手）、涉及的命令或字段、理由、状态（不开放、以后、待用户定）。门禁和 `capabilities.list` 读同一份。
- **理由**：「为什么做不了」用户也会问。写在测试里就只有开发者看得到。

### 决策 4：提醒的写法沿用 core 的字段

- **选择**：动作参数用 `remind_minutes`，与 `todo --stdin` 和 JSON 输出同名。特殊日用 `reminders`，同名同形。
- **理由**：外部 AI 读回什么就能写回什么。

### 决策 5：撤销记录只加可缺省字段

- **选择**：`UndoItem` 增加 `created_ids`（本次建的附件和子任务），缺省为空，为空时不写出。旧记录没有新字段的时钟，也就不会去还原这些字段。
- **后果**：旧撤销记录照常可用，不需要数据库迁移。**本包不加迁移**，V18 留给 022。

### 决策 6：新建特殊日的默认提醒在提议时填好

- **选择**：默认值在出卡片时写进参数，确认时按卡片写。
- **理由**：卡片显示什么就写什么。旧卡片参数里没有提醒，确认后也没有。

### 决策 7：门禁跟着 `check.sh rust` 跑

- **选择**：写成 `dashboard-cli` 的单元测试，`cargo test --workspace` 自然包含；`check.sh` 另有 `coverage` 范围，只跑这一项，供开发时快速看。
- **后果**：只改前端且没有新命令时不会触发，因为新命令必然要改 Rust。

## 应用内地址

| 地址 | 新增参数 |
|---|---|
| `aiolist://new/todo` | `remind`（分钟）、`location`、`notes`、`link`（可重复）、`child`（可重复） |
| `aiolist://new/special-day` | `remind`（`提前天数@HH:MM`，可重复；`none` 为不提醒）、`color`（`#RRGGBB`）、`notes` |

认不出的参数忽略，旧地址照常打开。

## 协议 15 → 16 迁移说明

**已有字段、命令名、参数、退出码都没有改。** 按 15 写的脚本不用动，除非写死了版本号。

| 位置 | 变化 |
|---|---|
| `meta.schema_version` | `"15"` → `"16"` |
| `action list` | 动作由 15 个增加到 26 个；`todo.create`、`todo.update`、`special_day.create`、`settings.update`、`open.new`、`todo.list`、`day.agenda`、`special_day.upcoming`、`stats.summary` 增加可选参数 |
| `action run special_day.create` | **没给 `reminders` 时带默认提醒**，以前没有。不要提醒就传 `"reminders":[]` |
| 提醒上限 | `remind_minutes` 由 0–10080 放宽到 0–527040，任意整数 |
| 新命令 | `settings get/set`、`assistant model`、`todo move-attachment`、`todo export-image` |
| 新参数 | `todo list --tag`、`todo add --child` |

- 旧撤销记录、旧卡片：照常确认和撤销。
- 旧客户端：同步的数据结构没有变化。提醒超过 10080 分钟（7 天）的值，旧客户端会跳过这一个字段，其余照常同步。

## 测试清单（先于实现写定）

| 编号 | 内容 | 位置 |
|---|---|---|
| T1 | 新建带提醒：卡片有「提醒」，确认后读回，撤销后待办消失 | core |
| T2 | 改提醒、清除提醒、0 分钟；撤销还原；中途改过不还原；提议后变化则拒绝 | core |
| T3 | 没有钟点时卡片注明；负数、超出上限、小数拒绝 | core |
| T4 | 备注、地点：同 T2 | core |
| T5 | 带链接、子任务新建；撤销一起撤；后来又加子任务则不撤 | core |
| T6 | `add_links` 撤销只移除本次加的；重复待办改提醒不影响已完成的 | core |
| T7 | `todo.reopen` 普通和重复；撤销恢复完成 | core |
| T8 | 特殊日默认提醒、不提醒、颜色名称、备注；`update` 每个字段与撤销；`home` 超过 5 个拒绝 | core |
| T9 | 标签新建、修改、重名、撤销；使用中的不删 | core |
| T10 | 查询：每个新参数一条成功、一条拒绝；关掉附带待办后没有内容 | core |
| T11 | 旧撤销记录、旧卡片 JSON 能读、能撤 | core |
| T12 | 每个写入动作的每个参数都出现在卡片上（自动枚举参数） | core |
| T13 | 假服务整轮：带提醒新建 → 确认 → 读回 → 撤销；提示词含提醒规则；当前模型写进提示且不含密钥 | assistant |
| T14 | `action run` 设、改、清除、读回提醒 | integration |
| T15 | `settings get/set`、`todo list --tag`、`--child`、附件排序、取图片、`assistant model` 不含密钥 | integration |
| T16 | 协议为 16，动作 26 个 | integration |
| T17 | 门禁通过；故意弄坏的五种情况都失败且报错含名称 | cli |
| T18 | 清单卡显示新字段；地址解析新参数；旧地址不变 | 前端 |

## 红线核对

| 红线 | 核对 |
|---|---|
| 1 SQL 只在 storage | 新查询复用已有 repository |
| 2 业务只在 core | 命令行和桌面端只做转换；例外清单在 core |
| 3 前端不碰数据库 | 只改卡片显示和地址解析 |
| 4 activity log 与快照 | 写入走已有 `local_change`、`write` |
| 5 domain 零依赖 | 只加一个字段 |
| 6 时间边界 | 沿用 `local_today`、`schedule` |
| 7 迁移只增不改 | 没有迁移 |
