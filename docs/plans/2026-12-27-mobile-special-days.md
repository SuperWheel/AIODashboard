# Plan：手机端「特殊日」界面

> 级别：Plan（新增视图；只在 `apps/desktop/src/next/days/` 里）
> 状态：**已完成（2026-12-27）**
> 提出日期：2026-12-27 · 完成日期：2026-12-27
> 关联：设计稿 `docs/design/0.0.4/mobile-glass/`（主仓库）· 画板 GlassDays*、GlassDayCard*、GlassHomeDaysEnd

## 需求

现状：手机端新界面没有特殊日（生日、纪念日、倒数日）。预期：按定稿画板做出总览里的一排小卡片、全部特殊日页（新建菜单、排序、选首页卡片、批量删除）、贺卡式详情、日历里的一行，全部做成组件交给合并会话接入；后端没有这个实体，先用自己定义的数据接口加示例数据。

## 分步计划

- [x] 1. 类型、日期推算、文案、排序与首页选择、手势判定（纯函数 + vitest）
- [x] 2. 图标、小卡片、总览横排、日历行
- [x] 3. 全部特殊日页：列表、排序拖动、选首页卡片、批量删除、新建菜单
- [x] 4. 贺卡式详情
- [x] 5. 演示入口，390×844 下逐块对照渲染图

## 验证

- [x] `bash scripts/check.sh frontend` 通过
- [x] 11 块画板逐块和渲染图做像素对比
- [x] 用真实触摸事件（Chrome 调试协议）走通：横滑、拉到头、继续拉、往回拉反悔、长按拖动、点选首页卡片、第 6 张提示、删除的取消与确认、打开和关闭详情、保存失败后恢复
- [ ] 真机 / iOS 模拟器：没有做

## 怎么接进来

演示页：`npm run dev` 后打开 `/src/next/days/demo.html`（`?board=GlassDaysPick` 停在某块画板，`?bare&today=2027-03-18` 只留手机画面并指定「今天」）。

```tsx
const days = useDays(source, today, refreshKey); // 只调用一次，总览和全部页共用

// 总览：放在热力图和「今天」之间，上下左右的外扩边距组件自己带了
{days.status === "ready" && (
  <DaysStrip days={days.home} onOpenDay={setOpenDayId} onOpenAll={() => setShowDays(true)} />
)}

// 和底部导航同级、整屏容器里。自带背景，z-30，盖住底部导航；助手小球要由外壳在这一页收起来
{showDays && <DaysPage model={days} onBack={…} onNewDay={(kind) => …} onEditDay={(id) => …} onConfirmDelete={async (ids) => true} />}

// 总览、日历里点开的详情，也放在整屏容器里（DaysPage 自己的详情已经内置）
{view && <DayCardDialog view={view} onClose={…} onEdit={…} />}

// 日历某一天的清单（放在同一张白玻璃大卡片里）
daysOn(allDays, date, today).map((v) => <DayRow key={v.day.id} view={v} onOpen={…} />)
```

- 数据接口 `DaysSource`（`types.ts`）：`list()` 返回 `{ days, order, home_picks }`，另有 `setOrder(ids)`、`setHomePicks(ids | null)`、`remove(ids)`。字段用 snake_case。`order: []` 表示没排过，`home_picks: null` 表示没手动选过。
- `SpecialDay`：`id / kind(birthday|anniversary|countdown) / name / date / repeat(yearly|none) / color(#RRGGBB) / note / reminders[{days_before, time}]`。新建和修改由面板会话定，这里没有写。
- `onConfirmDelete(ids)` 返回 `Promise<boolean>`：外面只负责弹确认窗，`true` 之后由页面调用 `remove`。
- 动效挂点：横排的位移是 `DaysStrip` 里的 `pullOffset(pull)`；拖动的位置和目标格是 `useTileDrag` 返回的 `{ id, target, x, y, width }`；其余卡片用 CSS `order` 换位，拖动期间不能改 DOM 顺序（触屏手势绑在按下的元素上）；菜单、详情、各选择模式都是条件渲染，没有过渡。

## 我自己定的（设计稿没写清）

1. **过了的倒数日**：写「3 天前」，图标和颜色褪成偏灰的本色，字变淡；贺卡封面同样褪色，三格是「目标日 / 已过 / 提醒 已结束」。没手动排过时排在最后；仍留在列表里，不自动删除。手动排过之后按「前 3 张」的字面意思，过了的也可能留在首页。
2. **选满 5 张再点第 6 张**：底部提示「首页最多放 5 张，先取消一张再选」，用外壳现成的 `showNotice`。
3. **进入「首页显示」时**先勾好现在首页的那几张。没改动就点完成不算手动选过；一张都不选点完成，回到「前 3 张」。左上返回 = 放弃这次选择。
4. **选过之后**，全部页的说明改成「选中的 N 张显示在首页」，拖动排序不再影响首页。
5. **继续拉**：滚到头之后再拉 64px，圆钮变成主按钮色、文字变「松手 查看全部」，松手才进入，往回拉可以反悔。末尾的圆钮也能直接点。
6. **一个特殊日都没有时**总览放一条「记一个生日、纪念日或倒数日」，否则没有别的入口能进全部页。
7. **当天的贺卡**：生日大字写「52 岁」，纪念日「3 周年」，倒数日「今天 到了」。下一次在明年时日期带年份，生日第二格写「明年 55 岁」。
8. **2 月 29 日**在平年按 2 月 28 日算。只支持公历，农历生日没有做。
9. **提醒**有多条时贺卡只写最早的一条（画板也只写一条）。
10. **自选颜色太浅时**贺卡封面自动压深到白字看得清，六个预设不受影响。
11. **删除模式里一个都没选时**不显示底部的删除钮。

## 和渲染图仍有的差异

- 全部特殊日页整体比渲染图高 2px：画板写的圆钮是 46px，但其中三个是链接、边框算在外面，渲染成了 48px，而「+」是 46px。这里统一按写明的 46px。
- 渲染图里贺卡背后是旧版总览（时间在右边），这里是演示页的占位背景；贺卡本身重合。
- 贺卡的宋体是系统字体「Songti SC」，Mac 上有；iOS、安卓上是否有要在真机看，没有时会退到系统衬线或黑体。
