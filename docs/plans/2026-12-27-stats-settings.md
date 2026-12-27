# Plan：统计页与设置页（手机端新界面）

> 级别：Plan（新增视图）
> 状态：进行中
> 提出日期：2026-12-27 · 完成日期：
> 关联：设计稿 `docs/design/0.0.4/mobile-glass/`（主检出目录，未提交）；分支 `claude/fe-stats-settings-74ed73`

## 需求

现状：新界面的「统计」「设置」两页是占位。预期：照 9 块画板（`GlassStats`、`GlassStatsMonth`、
`GlassStatsYear`、`GlassStatsLine`、`GlassStatsCell`、`GlassStatsMonthCell`、`GlassStatsPie`、
`GlassSettings`、`GlassSettingsSearch`）做出来并挂进 `NextApp.tsx`。

用户已在主会话说明直接开工、最后由主会话验收，所以这份计划不等确认。

范围：只写 `apps/desktop/src/next/stats/`、`apps/desktop/src/next/settings/`，外加 `NextApp.tsx` 的占位替换和本文档。

## 分步计划

- [ ] 1. 统计：数据接口、示例数据、纯函数（时间段、坐标轴、平滑曲线、扇形、热力分档、词云）和测试
- [ ] 2. 统计：三页卡片和小弹窗
- [ ] 3. 设置：数据接口（同步走真实命令）、搜索匹配和测试
- [ ] 4. 设置：五张卡片、搜索结果、二级选择
- [ ] 5. 挂进 `NextApp.tsx`，在 390×844 下逐块对照渲染图
- [ ] 6. 前端门禁

## 验证

- [ ] 最小相关门禁通过（`frontend`）
- [ ] 人工验证核心路径：周 / 月 / 年和时间段切换，四种小弹窗点开和关掉，搜索输入、高亮、跳转、退出，二级选择
