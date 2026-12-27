# Plan：手机端「日历」页

> 级别：Plan（新增视图；后端由 012 变更包提供，本会话只做前端）
> 状态：**已完成（2026-12-27）**，等合并会话接真实数据
> 提出日期：2026-12-27 · 完成日期：2026-12-27
> 关联：设计稿 `docs/design/0.0.4/mobile-glass/`（画板 `GlassCalendar*` 七块）· [手机端新外壳](2026-12-26-mobile-home-shell.md)

## 需求

现状：底栏「日历」是占位页。
预期：`apps/desktop/src/next/calendar/` 里有完整的日历页：同一张白玻璃卡片在单周、整月、整月展开三个高度之间拖动吸附，左右滑换周或换月；当天清单、「接下来」、更多菜单、整月展开时的当天小卡片。数据走自己定义的 `CalendarSource`，先用示例数据。

## 分步计划

- [x] 1. 数据接口、示例数据；日期、吸附、版面计算写成纯函数并测试
- [x] 2. 月历卡片（三档高度、换月换周）
- [x] 3. 当天清单、「接下来」、左滑露出删除、当天小卡片、更多菜单
- [x] 4. 挂进 `NextApp.tsx`，在 390×844 下对照渲染图
- [x] 5. 前端门禁、交接说明

## 验证

- [x] `bash scripts/check.sh frontend` 通过
- [x] 浏览器里（鼠标拖动和模拟触摸）：三档拖动吸附、甩动、换月换周、选日期、勾选、小卡片滚动与长按、更多菜单开关；另看了 360×700 和六行的月份

没验证：真机触摸、真实 Tauri 窗口、动画流畅度（预览窗格在后台时会限帧，看不出来）。

## 组件与属性

```tsx
import { CalendarPage } from "./calendar";

<CalendarPage
  source={CalendarSource}
  today?="2026-12-26"          // 缺省用本机的今天
  refreshKey?={number}         // 变了就重读
  onNewEvent={(date) => …}     // 右上「+」、「添加到这一天」 → 会话③的新建面板
  onOpenDetail={(id) => …}     // 长按任务（清单、接下来、小卡片） → 会话②的详情弹窗
  onDeleteTodo={(id) => …}     // 左滑后点删除 → 会话②的确认窗
  onOpenSpecial?={(id) => …}   // 点特殊日那一行 → 会话⑤的贺卡；不给就不可点
  onMore?={{ search, jump, compute }}  // 不给就弹占位面板
/>
```

数据接口（`calendar/types.ts`）：

```ts
interface CalendarSource {
  days(from, to): Promise<CalendarDay[]>;      // 月汇总：total、open、entries、specials
  plan(day): Promise<DayPlan>;                 // 某天清单：specials、tasks（TaskItem）
  upcoming(from, to): Promise<UpcomingItem[]>; // 没做完的待办和特殊日
  setDone(id, done): Promise<void>;
}
```

- 起止时间拼成 `TaskItem.time` 的文字「15:00–16:00」；格子里的条目类型用 `kind: open | timed | late | done`。
- `days` 一次要三个月（前后各一个月，补齐整周）。格子底色由界面用 `workLevel(total)` 算，后端只给条数。

## 我自己定的

1. **换月后选中哪天**：回到本月选今天，其他月份选 1 号；单周换周时选同一个星期几。清单因此总和眼前的月份一致。
2. **点邻月的淡色日期**：整月视图跳到那个月；整月展开只弹小卡片，不翻页。
3. **点小横杠**也能换档（单周 → 整月 → 展开），键盘上下键同样可用。
4. **六行的月份**整月展开时行高不够：超过三条时写两条加「+N」。
5. **小卡片里的勾选框可以点**，特殊日排在最前面；空的一天写「这一天没有安排」。
6. **「接下来」**从选中那天的后一天起看 7 天，只列没做完的；同一天里特殊日排在待办前面（画板里妈妈生日夹在两条待办中间）。角标只数待办。
7. **今天同时被选中**：实底外面再加描边。一天有多个特殊日时最多画两个彩点。
8. **搜索日程、日期跳转、日期推算**各是一个只有标题的占位面板。
9. **当天没有待办**时标题旁不显示 0/0。
10. **特殊日不算进条数**，不影响格子底色。

格子底色按画板：1、2、3、4 条以上各一档，数的是当天有几条。主会话 2026-12-27 确认，任务说明里「和总览热力图同一套」是笔误。

## 与渲染图的差异

- **任务行**用的是现有 `TaskCard`，时间是文字，不是画板里带底色的胶囊；会话②改完 `TaskCard` 后会自动变。
- **助手小球**：画板的日历页右下角有小球，现在外壳只在总览显示（`shell/previewAssistant.tsx` 的 `orb`）。
- `GlassCalendarMore` 画板的图例写「日子」、清单是旧样式，按更新的规则写「特殊日」和新清单。
- `GlassCalendarFullDayDetail`、`GlassCalendarSwipe` 只接了入口和状态，见下。

## 交接给合并会话

- `NextApp.tsx` 里的 `calendarSource`（示例数据）、固定的 `DEMO_TODAY` 和 `calendarStub` 都要换掉。**没换之前，正式构建里的日历也是示例数据，勾选不会写入。**
- 需要会话②的：带时间胶囊的 `TaskCard`；左滑删除的行组件，替换 `calendar/SwipeRow.tsx`（现在卡片只是让出位置，没有文字渐隐和拉长成「松手删除」）；删除确认窗；任务详情弹窗，层级要高于小卡片（z-30）。
- 需要会话③的：新建面板接 `onNewEvent(date)`。写入后让 `refreshKey` 加一。
- 需要会话⑤的：特殊日图标可以替换 `calendar/icons.tsx` 里的 `SpecialIcon`；`CalendarSpecial` 由它的 `DayView` 换算（`on` → `day`）。
- 需要会话⑦的：`calendar/tween.ts` 是松手回弹的最简缓动，`calendar.css` 的 `cal-grow` 是小卡片和菜单的展开，都可以换成动效库。
