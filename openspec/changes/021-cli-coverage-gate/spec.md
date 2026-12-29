# Spec 021: 命令行与助手的功能补齐，加自检门禁

### ADDED-1：待办的提醒端到端

- **要求**：`todo.create`、`todo.update` 收 `remind_minutes`：任意整数分钟，0 是到点，最多 366 天，不限预设档位；`null` 是不提醒。卡片显示「提醒」一行，没有具体钟点时注明「填了具体时间才会提醒」。修改时显示改前和改后。确认前这条的提醒已被别处改过，就拒绝并请助手重新提议。
- **验收**：新建带提醒、改提醒、清除提醒，经助手确认和 `action run` 写入相同；`todo show --json` 读回 `remind_minutes` 和 `remind_at`；撤销后回到原值；确认后又改过的不还原并说明原因。

### ADDED-2：待办的其余明细

- **要求**：
  - `todo.create` 收 `notes`、`location`、`links`、`children`（子任务标题）、`parent`（父任务代号）。`parent` 和 `children` 不能同时给。
  - `todo.update` 收 `notes`、`location`（`null` 清除）和 `add_links`（只加不删）。
  - `todo.reopen {target}`：取消完成。重复待办用 `day` 指明哪一次。
- **验收**：每个参数都出现在卡片上并能读回；撤销新建时，连同本次带上的链接、子任务一起撤销，之后又加过东西的不撤销；撤销加链接只移除本次加的。

### ADDED-3：特殊日的明细与修改

- **要求**：`special_day.create` 增加 `reminders`、`color`、`notes`；新增 `special_day.update {target, name?, day?, repeat?, reminders?, color?, notes?, home?}`。`reminders` 是 `[{days_before, time}]`，空数组或 `null` 是不提醒。颜色收六个中文名或 `#RRGGBB`。没给提醒时用界面的默认提醒。
- **验收**：卡片写明提醒；改动能撤销；旧卡片（没有提醒字段）确认后仍不带提醒。

### ADDED-4：标签与设置

- **要求**：`tag.create {name, color?}`、`tag.update {tag, name?, color?}`；`settings.update` 增加 `hold_to_talk`。
- **验收**：重名拒绝；撤销新建标签时，已有待办在用的不删并说明原因。

### ADDED-5：查询

- **要求**：
  - `todo.show {target}`：时间、提醒、重复、地点、备注、标签、子任务、链接。
  - `todo.list` 增加 `scope: overdue | undated` 和 `tag`。
  - `day.agenda` 增加 `to`，最多 31 天。
  - `special_day.show {target}`；`special_day.upcoming` 增加 `past`，列出已过去的。
  - `stats.summary` 增加 `anchor`、`rolling`；`stats.completed {day, to?, tag?}` 列出完成了哪几件。
  - `tag.list`、`settings.get`、`sync.status`、`capabilities.list`。
- **验收**：关掉「附带近期待办」后，待办、特殊日、标签的内容不给模型；设置、同步状态、能力清单照给。`sync.status` 不含地址和令牌。

### ADDED-6：我现在能做什么

- **要求**：`capabilities.list` 由动作清单和例外清单生成，分「能做」和「做不了，原因」。`dashboard action run capabilities.list --json` 可用。
- **验收**：新增一个动作或例外，不改别处就出现在结果里。

### ADDED-7：命令行

- **要求**：
  - `settings get`、`settings set --theme --accent --week-start --late-reminder --hold-to-talk --assistant-host`。
  - `todo list --tag <名称或编号>`、`todo add --child <标题>`（可重复）、`todo move-attachment <编号> --sort-order <数>`、`todo export-image <附件编号> --out <路径>`。
  - `assistant model`：当前服务、模型、思考强度。**不返回密钥，也不返回后四位和是否已保存以外的任何密钥信息。**
- **验收**：全部支持 `--json`，错误走已有退出码；`export-image` 不覆盖已有文件。

### ADDED-8：自检门禁

- **要求**：
  - 自动取出：`next/` 里调用的命令、桌面端登记的命令、新建和编辑表单的字段、core 输入结构的字段、命令行的子命令和参数、动作清单的参数。
  - 输入结构、动作参数展开到最里层：时间安排的子字段、重复方式等枚举的每一个可选值都要对上。命令行的可选值用真实命令树试解析。
  - 待办、特殊日、标签、时间安排的每个领域字段，要么有输入入口，要么在只读名单里写明理由。
  - 每条命令、每个字段都要在命令行和助手里有对应，或在例外清单里有理由，否则失败。
  - 报错写明：哪个功能、缺哪一层、改哪个文件、怎么登记例外。
  - 对应关系或例外已经失效时也失败。
  - 每个写入动作的每个参数都必须出现在确认卡片上。
- **验收**：有一组「故意弄坏」的自测：删掉一个动作参数、多一个输入字段、时间安排多一个子字段、重复方式多一档、待办多一个领域字段、多一条命令、例外没有理由、例外过期等 28 种，都会失败且报错含对应的名称。

### ADDED-9：界面

- **要求**：清单卡显示提醒、备注、地点、链接、子任务等字段；改动写「改前 → 改后」。「打开面板」带上提醒、地点、备注、链接、子任务、颜色。
- **验收**：有组件测试；旧地址照常打开。

## MODIFIED

- `meta.schema_version`：15 → 16。迁移说明见 design。
- 015 ADDED-2 的动作由 15 个增加到 26 个。
- 012 ADDED-5：提醒最多提前 10080 分钟（7 天）→ 527040 分钟（366 天），为界面的「自定义提醒」留出余地。旧版客户端同步到超过 7 天的值会跳过这个字段，不影响其他内容。
- 015「非本变更范围」中的「修改特殊日、标签与地点」已纳入。

## 非本变更范围

到点弹出通知（011 切片 7）；助手删除待办、特殊日、标签、附件；助手收图片存进待办；换模型、换服务、填密钥；导出数据；经典界面的功能。
