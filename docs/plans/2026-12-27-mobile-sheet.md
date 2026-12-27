# Plan：手机端新建 / 编辑面板

> 级别：Plan
> 状态：**进行中**
> 提出日期：2026-12-27 · 完成日期：
> 关联：设计稿 `docs/design/0.0.4/mobile-glass/`（README「待办和日程共用的新建 / 编辑面板」「日子」「删除待办」三节）· 变更包 012 `todo-schedule-unified`

## 需求

现状：新外壳里没有任何新建、编辑界面。
预期：待办、日程共用一张表单，特殊日一张表单，两张用同一套面板骨架；以受控组件的形式导出，由合并会话接到各页的入口和真实后端。用户已在主会话说明直接开工、最后统一验收，所以不等计划确认。

## 分步计划

- [ ] 1. 取值换算纯函数与测试：`dates.ts`、`schedule.ts`、`days.ts`、`color.ts`
- [ ] 2. 面板骨架与通用控件：`Sheet`、`Card`、`Row`、`Pill`、`Switch`、`Reveal`、`MiniCalendar`、`Wheel` 系列、`TypeTabs`
- [ ] 3. `TodoSheet`：新建待办、编辑待办、新建日程
- [ ] 4. `DaySheet`：生日、纪念日、倒数日，含色盘
- [ ] 5. 演示入口 `/src/next/sheet/demo.html`，10 块画板逐个对照
- [ ] 6. 前端门禁、提交、交接说明

## 验证

- [ ] `lockf -k /tmp/aiolist-frontend-gate.lock bash scripts/check.sh frontend` 通过
- [ ] 390×844 下 10 块画板逐个对照渲染图
- [ ] 填写、清空、展开收起、切换类型、调颜色、保存可用状态都实际操作过
