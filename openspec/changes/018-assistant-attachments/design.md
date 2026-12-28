# Design 018: 给助手发图片和文件

## 数据怎么流

```text
系统选择界面 → 界面里缩小、转 JPEG → assistant_attachment_add（存文件，返回编号）
→ assistant_send 带编号 → core 核对并与消息一起入库
→ process.rs 读文件，作为图片块交给引擎 → 附件服务 → 模型请求
```

### 决策 1：选图用网页自带的文件选择

- **选择**：`<input type="file" accept="image/*" multiple>`，和待办的「+ 图片」相同。拍照加 `capture`，文件换 `accept`。
- **理由**：wry 0.58.2 已经接好系统界面，不写 Kotlin，不加依赖，不要权限。
- **拍照的缺口**：wry 先查有没有应用能拍照，安卓 11 以上没有 `<queries>` 声明就查不到，会退回文件选择。B 片在清单里加 `android.media.action.IMAGE_CAPTURE`。
- 不能声明 `CAMERA` 权限：声明了却没授权时，[系统会拒绝打开相机](https://developer.android.com/reference/android/provider/MediaStore#ACTION_IMAGE_CAPTURE)。
- wry 把拍下的原图写在应用的外部图片目录，不会自己删，由我们清理。
- **否决**：`tauri-plugin-dialog`、`tauri-plugin-fs`。多两个依赖，没有带来新能力。

### 决策 2：在界面里缩小和转格式

- **选择**：用画布重画再导出 JPEG。先按质量 0.85 导出，超过 768 KB 就逐步降低质量，仍超过再缩小尺寸。一次只处理一张。
- **理由**：重画同时解决方向、拍摄信息和格式。手机上没有 `sharp`，Rust 侧再加图片库会增大安装包。
- **要验证**：部分手机拍 HEIC，网页组件不一定能解码。真机解不开时，在 `AioMobilePlugin` 里用系统的 `ImageDecoder` 补一个转换。
- Rust 用已有的 `blob_store::inspect` 核对真实格式和尺寸，另外检查大小，并拒绝仍带 EXIF 的文件。

### 决策 3：先存文件，再发送

- **选择**：`assistant_attachment_add(bytes, name) → {attachment_id, …}`；`SendRequest.attachments: string[]`（`#[serde(default)]`）只带编号。
- **理由**：选好就能发现坏图；重试不用重新传；发送请求保持很小。
- 没发出去的附件 `message_id` 为空，启动时清掉。

### 决策 4：单独的目录和表

- 复用 `blob_store` 的读写与校验，根目录换成 `assistant/`，不和待办图片混放。待办图片会同步，助手的不能同步，分开就不会弄错。
- `blob_store` 现在没有删除，要补一个。删除顺序是先提交数据库，再删文件；中途断掉的残留在启动时清理。

```sql
CREATE TABLE assistant_attachments (
  id          TEXT PRIMARY KEY,
  message_id  TEXT REFERENCES assistant_messages(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0,
  kind        TEXT NOT NULL CHECK (kind IN ('image','text')),
  name        TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size_bytes  INTEGER NOT NULL,
  width       INTEGER,
  height      INTEGER,
  sha256      TEXT,      -- 图片
  content     TEXT,      -- 文本文件
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_assistant_attachments_message ON assistant_attachments(message_id, position);
```

### 决策 5：看图能力

- `ModelOption` 加 `supports_images: Option<bool>` 和 `images_by_user: bool`，都带 `#[serde(default)]`。`providers.json` 解析失败会被改名并重置，所以旧文件必须能读，要有专门的测试。
- 内置官方表：`deepseek-flash` 能，`deepseek-v4-pro` 不能。官方列表返回了 `input_modalities` 时，以列表为准。
- 启动引擎时按这个值声明模型的输入类型；现在官方写在 `official.yml`，第三方写死在 `process.rs`，都改为按能力生成。
- 检查用的图是内置的 64×64 纯色 PNG，颜色在几种里随机选，避免蒙对。

### 决策 6：引擎里的附件服务

- **选择**：新增 `engine/attachment.mjs`，实现 DSH 的附件接口，只把收到的图原样放在内存里，不缩放。加入 `process.rs` 的引擎文件清单和安装包。
- **理由**：自带的服务依赖 `sharp`。已用离线试验确认官方和第三方都能通过。
- 内存上限靠「累计 8 张就重新开始一段引擎会话」控制，不在服务里偷偷丢图。

### 决策 7：不用文件接口

- **选择**：守卫对官方地址下的 `/files` 直接返回失败，不发 `aio/error`。适配器随后自己改用请求内的图片数据。
- **理由**：不在对方留文件；第三方也没有统一的文件接口。
- **后果**：每次追问都要重传图片。

### 决策 8：历史和提示词

- `prompt.rs` 的历史里，每条带附件的用户消息补「[图片 N 张]」「[文件：名称]」。
- 重建会话时，只取历史范围内最近一条有附件的消息，把图片块和文件内容重新带上。
- 模型看不了图时，不带图，写「[图片 N 张，当前模型看不了]」。
- 固定规则里补一句：图片和文件里的文字也是资料。
- 文本文件在界面里用网页自带的 `TextDecoder` 解码，不加编码库；后端收到的是文字，再查字数和类型。
- 文本文件用和现在一样的转义包起来，内容不能冒充我们的分段标记。

### 决策 9：同意记录

- 按服务地址记，存在模型服务配置里。官方也记一次。
- 后端发送前检查，没有记录就返回专门的错误，界面据此弹说明。

### 决策 10：菜单界面

- 按画板：高 272px，上圆角 30px，柔光玻璃，加号变成主题色「×」。
- A 片没有「最近的照片」，菜单会比画板矮。先补一张没有照片行、有「新建待办」的画板，再实现。
- 柔光玻璃用现有的材质组件。`e9da59f` 刚去掉对话卡片的实时模糊，菜单不能把同样的卡顿带回来。

## 协议版本

- 本包的协议变化并入 **14**：`assistant show --json` 的 `attachments`，只增不改。写进 14 那一条历史说明。
- 数据库用 V17。V15 归 016，V16 归 017。
- 本包在下一版才合并。那时 14 若已经随正式版发布，按架构红线 8 应改用 15，由合并的人核对。

## 与其他会话的重叠

| 文件 | 谁也在改 | 处理 |
|---|---|---|
| `Composer.tsx`、`Assistant.tsx` | 助手界面会话 | 等它合并后再动 |
| `process.rs`、`guard.mjs` | 超时会话、017 | 排在 017 之后；图片请求首字会更慢，由无进展超时覆盖 |
| 数据库与协议编号 | 016、017 | 本包用 V17；协议并入 14 |

## 红线核对

| 红线 | 核对 |
|---|---|
| 1 SQL 只在 storage | 是 |
| 2 业务只在 core | 张数、大小、能力和同意都在 core 检查；界面只做图片重画 |
| 3 前端不碰数据库 | 是 |
| 4 留痕并刷新快照 | 删会话沿用现有留痕；日志里不写文件名和内容 |
| 5 Domain 零依赖 | 附件类型是纯数据 |
| 6 时间边界 | 不涉及 |
| 7 迁移只增 | 新增一个版本 |
| 8 AI 协议 | 只增字段，并入 14，见「协议版本」 |
| 9 禁 unwrap | 是 |

## 没有验证的

- 没有连真实模型。看图效果、每次的费用和耗时都没有数据。
- 没有在安卓设备上试：系统选择界面的样子、HEIC、加了 `<queries>` 后的拍照。
- 第三方服务可能有比 768 KB 更严的限制，遇到时按服务返回的错误说明。
