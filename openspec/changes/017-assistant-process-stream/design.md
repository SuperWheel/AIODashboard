# Design 017: 助手过程的流式显示

## 数据怎么流

```text
DSH 流事件 → aio.mjs（只分类和转发）→ process.rs（交给 TurnHandler）
          → assistant.rs 的过程记录器（计时、合并、限长）→ 界面事件
                                                       └→ 随回复存库
```

### 决策 1：用「下一种内容开始」判断一段结束

- **选择**：插件遇到第一段思考、第一段文字、第一段工具参数时，各发一次种类切换。Rust 收到切换就结束上一段。流结束也算结束。
- **理由**：实测第三方适配器把所有 `block-end` 堆在最后，按它计时会把回答的时间算进思考。官方也用同一条规则，不分两套。

### 决策 2：引擎插件新增的事件

| 事件 | 内容 | 何时 |
|---|---|---|
| `aio/think` | `{session, turn, step, attempt, text}` | 每段思考 |
| `aio/phase` | `{…, kind: "text" \| "tool", name?}` | 种类切换。工具带 `query` 或 `propose` |
| `aio/progress` | `{…}` | 模型在写很长的参数时，每秒最多一次，不带内容 |

- `aio/start`、`aio/text`、`aio/tool`、`aio/error` 不变。
- 参数原文不转发。`aio/tool` 仍在参数完整后带整份参数。
- 插件不计时、不写中文、不存东西。

### 决策 3：Rust 侧的接口

- `TurnHandler` 增加 `thinking(text)`、`phase(kind)`、`progress()`，都有空的默认实现，现有测试不用改。`FakeEngine` 增加对应的假事件。
- 新文件 `crates/dashboard-assistant/src/process_log.rs`：一个不碰数据库和引擎的状态机，输入事件和时间点，输出步骤。时间由调用方传入，测试可以用假时钟。

### 决策 4：界面事件

```ts
type ProcessStep = {
  step_id: string;                       // 本轮内唯一，如 "s1"
  kind: "thinking" | "tools" | "answer";
  status: "running" | "done" | "failed" | "stopped";
  elapsed_ms: number;
  text?: string;                         // 只有 thinking，且服务返回了内容
  truncated?: boolean;
  calls?: { call_id: string; label: string; detail?: string; result?: string;
            status: "running" | "done" | "failed" }[];
};
type Process = { version: 1; status: "completed" | "stopped"; elapsed_ms: number; steps: ProcessStep[] };

| { type: "step"; step: ProcessStep }                       // 按 step_id 新增或整条替换
| { type: "thinking"; step_id: string; delta: string }      // 追加到那一步
| { type: "process"; steps: ProcessStep[]; process?: Process } // 整份替换
```

- `step` 不带已经发过的思考全文，界面保留自己拼好的。
- `process` 在两个时候发：重试后（换成剩下的步骤），以及 `done` 之前（带最终的 `process`，和存库的完全相同）。
- 原有的 `reset` 只管回答文字，含义不变。
- **后果**：`controller.ts` 现在把不认识的事件当成跳转处理，要先改成逐个判断、不认识的忽略。

### 决策 5：一次写齐，不边想边存

- **选择**：过程在内存里攒，和回复在同一个事务里写。
- **理由**：边想边存每秒会写库很多次。代价是应用中途被系统结束时，这一轮没有记录。现在的回复也是这样。

### 决策 6：存成一列 JSON，不建表

- **选择**：`assistant_messages` 加 `process TEXT`（可空）。
- **理由**：过程只跟着消息整份读写，不需要按步骤查询。和已有的 `results` 列做法一致。
- **后果**：以后改形状时靠 `version` 区分，旧的读不懂就当空。
- 给模型的历史走 `HistoryMessage`，它只有角色和文字，所以过程不会混进提示词。停止标记在 `recent_messages` 里补到文字末尾。

- 类型和限长规则放在 `dashboard-domain` 的 `assistant_process.rs`，记录器和存库入口共用一份。`Process::limited` 在存库前再检查一次，`Process::decode` 读不懂就返回空。

### 决策 7：进展信号

给「按无进展时间判断超时」用。下面每一个都算有进展：

`turn/start`、`aio/start`、`aio/think`、`aio/phase`、`aio/progress`、`aio/text`、`aio/tool`，以及 Rust 交回工具结果。

- 服务端只发保活注释、没有内容时，不会产生上面任何一个。算不算进展由超时那个会话决定。
- 第一片必须带上这些信号，并用测试证明：思考持续超过无进展时限，但每段间隔在时限内时，不会被判超时。
- `aio/progress` 专门解决一种误判：一张卡片有 30 条时，写参数可能要很久，中间没有别的事件。

### 决策 8：界面

- 新组件 `ProcessView.tsx`（界面）和 `process.ts`（状态、用时、按帧合并）放在 `apps/desktop/src/next/assistant/`，替换现在的三点动画。第一个步骤到来之前仍显示三点动画，因为引擎第一次启动时还没开始想。
- 尺寸照画板：圆点 24px，图标 13px，连线 1.5px，每行高 24px、字号 14px；思考文字 14/21px，颜色 `rgba(74,82,98,0.64)`。
- 展开收起的动效用统一的动效组件，不另写一套。
- 思考内容先放进缓冲，每帧取一次。
- 生成中，一步做完就收起；整轮结束后点开时，各步默认展开（画板 GlassStreamOpen）。两个阶段分别记用户点过什么。
- 停止时前端已断开，收不到最后一份 `process`，由 `settleProcess` 用本地时间收尾。

### 决策 9：停止

- **选择**：沿用现在的做法，结束引擎进程，下次发送时重新启动。
- **理由**：SDK 没有取消接口。
- 界面直接用 `controller.ts` 已有的 `stopReply`，过程标成「已停止」。存库规则在第二片改。
- 按钮是独立组件 `ComposerAction.tsx`，三种样子：

| | 加号 | 停止 | 发送 |
|---|---|---|---|
| 什么时候 | 空着，没在生成 | 空着，正在生成 | 有字 |
| 大小 | 40×40px 圆 | 同左 | 同左 |
| 底色 | 主题色 16% 混白（`.as-btn-add`） | 同加号 | 主题色 62% 混 `#4A5A66`（`.as-btn-solid`） |
| 图形 | 18px 加号，线宽 2.4 | 12×12px 实心方块，圆角 3px，深主题色 `--as-aci` | 18px 回车箭头，线宽 2.4，白色 |

- 切换：图形交叉淡入淡出并从 0.6 倍放大到 1 倍，底色一起变，都是 160ms，`cubic-bezier(0.2, 0.8, 0.2, 1)`。系统开了「减少动态效果」时直接切换。按下的反馈沿用统一的按钮按压。

- **后果**：停止后的下一句会慢一些，因为要重启引擎。总用时包含这段时间。

## 数据模型

`SCHEMA_V16`：`ALTER TABLE assistant_messages ADD COLUMN process TEXT`。V1–V15 不动，其中 V15 归 016。

## 协议版本与迁移说明

本包的协议变化并入 **14**，和 016 是同一次变更，不另升。下面的内容供开发日志和 `SCHEMA_VERSION` 的历史说明使用：

- `assistant show --json`：`messages[]` 的助手消息多一个可空的 `process`。没有过程的消息（用户消息、0.0.3.1 之前的回复）不输出这个字段。
  - `process = {version: 1, status: "completed" | "stopped", elapsed_ms, steps[]}`
  - `steps[] = {step_id, kind: "thinking" | "tools" | "answer", status: "done" | "failed" | "stopped", elapsed_ms, text?, truncated?, calls?, call_count?}`
  - `calls[] = {call_id, label, detail?, result?, status: "done" | "failed"}`
- `action list --json`：每个动作多一个 `label`，是给人看的中文短名，不能用来调用。
- 停下的回复现在会存成一条助手消息，`process.status` 是 `stopped`，`text` 可能只有半句，也可能为空（只出现过思考、工具或结果卡时）。以前这种情况没有助手消息。
- **怎么迁移**：都是新增，按字段名读取的调用方不用改。按「最后一条是用户消息」判断没有回复的，要改成看 `process.status`。
- **数据库**：V16 给 `assistant_messages` 加一个可空列 `process`，旧行为空，不补数据。
- 前提是 14 还没有随正式版发布；0.0.3.1 同时带上 016 和本包，满足这个前提。

第一片单独存在时不改 CLI 输出，`process` 只在界面事件里。

## 与其他会话的重叠

| 文件 | 谁也在改 | 处理 |
|---|---|---|
| `process.rs`、`aio.mjs` | 超时会话 | 等它合并后再动 |
| `Conversation.tsx`、`Composer.tsx`、`controller.ts`、`assistant.css` | 助手界面会话 | 等它合并后再动 |
| `SCHEMA_V*`、协议编号 | 016 | V15 归 016，本包用 V16；协议并入 14 |
| `actions/mod.rs` | 019 | 新增动作时一并填 `label`，由测试把关 |

## 红线核对

| 红线 | 核对 |
|---|---|
| 1 SQL 只在 storage | 是，只多一列 |
| 2 业务只在 core | 短名和结果摘要在 core；限长在 core 的保存入口再检查一次 |
| 3 前端不碰数据库 | 是 |
| 4 留痕并刷新快照 | 会话消息沿用 011 的规则，过程不写进活动日志 |
| 5 Domain 零依赖 | `Process` 是纯数据 |
| 6 时间边界 | 用时是单调时钟的差值，不涉及「今天」 |
| 7 迁移只增 | 新增一个版本 |
| 8 AI 协议 | 只增字段，并入 14，见「协议版本」 |
| 9 禁 unwrap | 是 |

## 没有验证的

- 没有连真实的模型服务。真实服务的思考有多长、多快，没有数据。
- 没有在安卓真机上看过逐字更新的流畅度。
