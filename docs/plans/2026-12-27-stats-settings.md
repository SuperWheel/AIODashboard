# Plan：统计页与设置页（手机端新界面）

> 级别：Plan（新增视图）
> 状态：**已完成（2026-12-27）**
> 提出日期：2026-12-27 · 完成日期：2026-12-27
> 关联：设计稿 `docs/design/0.0.4/mobile-glass/`（主检出目录，未提交）；分支 `claude/fe-stats-settings-74ed73`

## 需求

现状：新界面的「统计」「设置」两页是占位。预期：照 9 块画板（`GlassStats`、`GlassStatsMonth`、
`GlassStatsYear`、`GlassStatsLine`、`GlassStatsCell`、`GlassStatsMonthCell`、`GlassStatsPie`、
`GlassSettings`、`GlassSettingsSearch`）做出来并挂进 `NextApp.tsx`。

用户已在主会话说明直接开工、最后由主会话验收，所以这份计划不等确认。

范围：只写 `apps/desktop/src/next/stats/`、`apps/desktop/src/next/settings/`，外加 `NextApp.tsx` 的占位替换和本文档。

## 分步计划

- [x] 1. 统计：数据接口、示例数据、纯函数（时间段、坐标轴、平滑曲线、扇形、热力分档、词云）和测试
- [x] 2. 统计：三页卡片和小弹窗
- [x] 3. 设置：数据接口（同步走真实命令）、搜索匹配和测试
- [x] 4. 设置：五张卡片、搜索结果、二级选择
- [x] 5. 挂进 `NextApp.tsx`，在 390×844 下逐块对照渲染图
- [x] 6. 前端门禁

## 验证

- [x] 最小相关门禁通过（`frontend`）
- [x] 人工验证核心路径：周 / 月 / 年和时间段切换，四种小弹窗点开和关掉，搜索输入、高亮、跳转、退出，二级选择

## 组件和属性

```tsx
import { StatsPage, sampleStatsSource } from "./stats";
<StatsPage
  source={StatsSource}      // report(period)、dayItems(day)
  weekStart?={0 | 6}        // 0 周一（缺省），6 周日
  refreshKey?={number}      // 变了就重读
/>

import { SettingsPage, applyAccent, defaultSettingsSource, readPreferences } from "./settings";
<SettingsPage
  source={SettingsSource}
  onOpenClassic?={() => …}  // 不给就没有「回到经典界面」这一行，手机上不给
  onSynced?={() => …}       // 立即同步成功后调用
/>
```

类型都在各自的 `types.ts`，字段含义写在注释里。`applyAccent()` 在 `NextApp.tsx` 首次渲染前调用一次，把存下的主题色套上。

## 哪些是真的，哪些是示例

| 内容 | 现状 |
|---|---|
| 同步状态、立即同步、服务器地址、令牌 | 真实命令 `sync_status`、`sync_run`、`sync_config_get`、`sync_config_set` |
| 版本号 | 真实，读应用自己的版本（`tauri.conf.json` 现在是 0.0.3，画板写的是 0.0.4） |
| 主题色 | 存在本机并立即生效 |
| 每周第一天 | 存在本机，目前只有统计页读它 |
| 明暗、长按小球说话、助手在哪里运行、顺延提醒 | 只存在本机，还没有任何地方用到 |
| 导出我的数据 | 没有后端命令，点了提示「导出还没做好」 |
| 统计页全部内容 | 示例，固定在画板的 2026-12-26，页面顶部写着「示例数据」 |

浏览器里打开（不在 Tauri 里）时，同步和版本号也是示例。本机设置存在 localStorage 的 `aio-next-preferences`。

## 我自己定的

统计

1. 时段：早上到 9 点，上午 9–12 点，下午 12–18 点，18 点以后算晚上；示例里凌晨 0–5 点也算晚上。
2. 热力分档：周按这一周最多的一格相对分档；月和年固定为 1–2、3–4、5–6、7 件以上。
3. 「最近一年」是最近 12 个整月。过去某个月的「连续」是那个月里最长的一段。
4. 时间段的个数照画板：4 周、5 个月、4 年。其他时间段的标题跟着变，如「上月热力图」「去年都在忙什么」。
5. 标签、词云、待完成、纪录没有内容时整张卡片不显示；点到 0 件的日子，小弹窗写「0 件」。
6. 小弹窗最多列 3 件，标签占比列 2 件。折线松手后弹窗留着；再点同一处、点空白、按 Esc、改窗口大小都会关。
7. 年热力图的格子只有几个像素，点下去取离手指最近的那天。
8. 月折线的刻度离「今天」太近时让位给今天。
9. 词云的摆放是自己写的算法，同样的数据每次结果一样，位置和画板不同。

设置

1. 名称、分组名、取值都算匹配；排序是名称在前、分组其次、取值最后，只高亮最靠前的那一处。
2. 搜不到时写「没有「xx」」和「换个词试试」。
3. 点搜索结果会退出搜索，滚到那一行并亮 1.4 秒。
4. 后端要求地址和令牌一起存，所以两行点进来是同一个小窗，改地址也要重填令牌。
5. 选深色或跟随系统会记下来，并提示「深色还没做好，先记下你的选择」。
6. 「关于」多了一行「应用 AIOlist（艾欧清单）」，桌面上还有「回到经典界面」。

## 和渲染图仍有的差异

- 右下角没有助手小球：`shell/previewAssistant.tsx` 只在总览显示它，属于别人的目录。
- 统计页顶部多了一行「示例数据」，接上真实数据后自动消失。
- 搜「同步」得到 5 项，画板是 4 项：访问令牌属于「同步」组，按「分组名也算匹配」的规则应该出现。
- 月统计的周五平均是 3.3，画板是 3.2；3 月和 5 月按时率是 75%、72%，画板是 74%、73%。件数是整数，凑不出画板的数。
- 词云里词的位置不同。

## 交接给合并会话

- 统计要两个后端命令：按 `StatsPeriod` 返回 `StatsReport`，按日期返回 `DoneItem[]`。接上后把 `NextApp.tsx` 里的 `sampleStatsSource` 换掉，`stats/sample.ts` 就可以删（`stats.test.ts` 有一部分用它，要一起改）。**没换之前，正式构建里的统计也是示例数据。**
- 外壳的 `orb` 要在统计和设置两页也显示。
- 日历、总览如果要跟随「每周第一天」，读 `readPreferences().week_start`；助手的长按录音读 `readPreferences().hold_to_talk`。
- `docs/plans/README.md` 的索引和 `docs/dev-log.md` 没有改，合并时补。

## 结果记录

- 改动：`apps/desktop/src/next/stats/`、`apps/desktop/src/next/settings/`、`apps/desktop/src/next/NextApp.tsx`、本文档。
- 与计划的偏离：无。
- 验证：`check.sh frontend` 通过（25 个文件 287 条测试，构建通过）；在内置浏览器 390×844 下对照了 9 块画板，周 / 月 / 年和时间段、四种小弹窗、搜索、二级选择、主题色都点过。真实同步命令只接了线，没有在 Tauri 应用里实测。
- 开发日志：先写纯函数和测试，再写卡片。中途修了几处：macOS 文件名不分大小写，`popover.ts` 和 `Popover.tsx` 冲突，改名为 `placement.ts`、`cloud.ts`、`match.ts`；点图表时出现的焦点描边、搜索框和同步小窗输入框里的方形描边已去掉；改设置时从已存的值合并，避免连续改两项时丢掉前一项。
