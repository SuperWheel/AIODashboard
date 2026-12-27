# Plan：手机端动效库（next/motion）

> 级别：Plan（新增前端模块，不涉及协议、数据库和 Rust）
> 状态：已完成（用户在主会话里确认直接开工，待主会话合并后验收）
> 提出日期：2026-12-27 · 完成日期：2026-12-27
> 关联：`docs/design/0.0.4/mobile-glass/README.md`（主检出目录，只读）

## 需求

现状：设计稿全是静态画板，前端各页只做「状态驱动」的静态界面，切换没有过渡。
预期：`apps/desktop/src/next/motion/` 提供一套受控的动效组件，合并会话直接套到各页，做到每个页面切换和模块点击都有对应的动效。

用户原话：「动效和后端让6.3astra high做，每个页面切换和模块点击我都希望有对应的动效」。实现交给 Codex gpt-6.3-astra high，本会话定接口、审代码、在浏览器里试。

## 交互清单

| # | 交互 | 组件 | 文件 |
|---|---|---|---|
| 1 | 底栏切五个页面 | `PageSwitch` | `PageSwitch.tsx` |
| 1 | 进入 / 返回子页面（全部特殊日） | `PageStack` | `PageStack.tsx` |
| 2 | 所有可点元素的按下反馈 | `MotionRoot`（全局委托）、`Pressable` | `press.ts`、`MotionRoot.tsx` |
| 2 | 导航图标选中 | `NavIconMotion` | `NavIconMotion.tsx` |
| 3 | 新建 / 编辑面板 | `BottomSheet` | `BottomSheet.tsx` |
| 3 | 行下面展开月历、滚轮、色盘 | `Collapse` | `Collapse.tsx` |
| 4 | 删除确认窗、任务详情 | `Popup`（`variant="dialog"`） | `Popup.tsx` |
| 4 | 更多菜单、「+」菜单、统计小弹窗 | `Popup`（`variant="menu"` / `"tip"`） | `Popup.tsx` |
| 4 | 贺卡式详情（带斜着的衬纸） | `Popup`（`liner`） | `Popup.tsx` |
| 5 | 子任务展开 | `Collapse` | `Collapse.tsx` |
| 5 | 「展示更多 / 收起」 | `FoldMore` | `FoldMore.tsx` |
| 6 | 勾选对勾、卡片变淡 | `CheckDraw`、`DoneFade` | `CheckDraw.tsx` |
| 6 | 完成后挪位置；删除后补位 | `FlipList` | `FlipList.tsx` |
| 7 | 左滑删除 | `SwipeRow`、`useSwipeDelete` | `SwipeRow.tsx` |
| 8 | 日历三档吸附 | `SnapCalendar` | `SnapCalendar.tsx` |
| 8 | 换月、换周 | `SwipePager` | `SwipePager.tsx` |
| 8 | 选中某天，清单切换 | `SwapView` | `SwapView.tsx` |
| 8 | 整月视图点某天长出小卡片 | `Popup`（`halo`） | `Popup.tsx` |
| 9 | 特殊日横滑到头继续拉 | `PullRow` | `PullRow.tsx` |
| 9 | 长按拎起排序 | `SortableGrid` | `SortableGrid.tsx` |
| 10 | 数字滚动 | `CountUp` | `CountUp.tsx` |
| 10 | 折线画出来 | `ChartReveal` | `ChartReveal.tsx` |
| 10 | 热力图错开淡入 | `StaggerCells` | `Stagger.tsx` |
| 10 | 扇形展开、点中外移 | `PieReveal`、`PieSlice` | `PieMotion.tsx` |
| 10 | 周 / 月 / 年内容切换 | `SwapView` | `SwapView.tsx` |
| 10 | 分段、胶囊选中的滑块 | `GlideThumb` | `GlideThumb.tsx` |
| 11 | 首次进场错开上浮 | `EnterStagger` | `Stagger.tsx` |
| 补 | 批量删除的浮动按钮、圆形勾选、搜索结果等出现消失 | `Presence` | `Presence.tsx` |

12（助手小球）不改；`next/assistant/` 里的元素不参与全局按下反馈。

## 公共约定（所有组件）

1. **受控**：`open` / `expanded` / `checked` / `page` / `view` 由外面传，组件不持有业务状态；关闭动画期间组件自己留住最后一份内容，父组件可以立刻把数据清空。
2. **静止时不留痕迹**：动画结束后元素上不能残留 `transform`、`opacity`、`filter`、`will-change`、`z-index`。
   原因：残留会产生新的层叠上下文，页面里 `z-40` 的弹窗会被困在底栏下面，`backdrop-filter` 也会失效。用 WAAPI 时结束后 `cancel()`，不要长期 `fill: forwards`。
3. **玻璃材质**：`opacity`、`filter`、`mask`、`clip-path` 加在玻璃元素的**祖先**上会让它的背景模糊失效。所以这些组件都收 `className` / `style`，把玻璃类名直接写在做动画的那个元素上。
4. 按下反馈用独立的 `scale` 属性，不碰 `transform`（很多画板元素自己带 `translate`、`rotate`）。
5. **减少动态效果**：`MotionRoot` 读系统设置，也可用 `reduced` 属性强制。开启时位移、缩放、弹簧全部变成瞬间到位或不超过 120ms 的纯淡入淡出；手势仍可用，跟手位移保留，松手后直接到位。
6. **可打断**：动画进行中状态反转，从当前画面位置接着走，不跳回起点。
7. 手势用 Pointer 事件；监听放在捕获阶段，因为现有的 `useLongPress` 会在冒泡阶段 `stopPropagation`。判定方向后才接管；接管后用非被动的 `touchmove` 阻止原生滚动，并吞掉松手后补发的那一次 `click`。
8. `inert` 在 React 18 里要写成 `{...(x ? { inert: "" } : {})}`（仓库里已有这种写法）。

## 自己定的取舍

- **不加动效依赖**。需要的只有一维弹簧、FLIP 和手势，WAAPI 加自写弹簧就够；`motion` 完整组件约 30 KB（gzip），而且它的手势和现有 `useLongPress` 的事件处理会互相干扰。
- **高度过渡**：`Collapse` 用 `grid-template-rows: 0fr ↔ 1fr`。它每一帧会重排，但只有这样外层白玻璃卡片才会跟着长高、下面的行才会跟着让位，而且内容自己变高时不用重新测量。用 transform 做会把圆角拉变形。时长压在 260ms 内。旧系统不支持时退化成直接切换。
- **日历三档**：卡片的可见高度会跟手变，用裁切加下方清单位移，不改格子本身的布局。
- **按下反馈用全局委托**而不是逐个包裹：`button`、`a`、`[role=button]` 等自动获得反馈，合并时漏不掉；不想要的写 `data-press="none"`。

## 分步计划

- [x] 1. 底座：`tokens.ts`、弹簧 / 吸附 / 阻尼 / 错开的纯函数与测试、`MotionRoot`、`useDrag`、`Presence`、演示外壳
- [x] 2. 页面与按下反馈、进场、内容切换
- [x] 3. 弹层：面板、弹窗、菜单、贺卡、日历小卡片
- [x] 4. 清单：折叠、勾选、挪位、左滑删除
- [x] 5. 日历三档、换月、特殊日横拉与排序
- [x] 6. 统计：数字、折线、热力图、扇形、滑块
- [x] 7. 浏览器 390×844 逐项试，返工
- [x] 8. `next/motion/README.md`

## 验证

- [x] `lockf -k /tmp/aiolist-frontend-gate.lock bash scripts/check.sh frontend` 通过
- [x] 演示入口里逐项操作，普通模式与减少动态效果各一遍

## 结果记录

- 11 类交互都有组件，演示入口 `apps/desktop/src/next/motion/demo.html` 可逐项操作，接法见 `apps/desktop/src/next/motion/README.md`。
- 实现由 Codex gpt-6.3-astra high 分组完成（底座、页面、弹层、清单、日历、统计）；本会话写说明、审代码、录帧看效果，并直接改了下面这些小处。
- 依赖没有变化，`package.json` 未改。

### 中途调整

- **删除一律弹居中确认窗**。用户中途指出「删除是弹窗，不是从下面长出一个确认」，左滑演示原先在行下展开确认区，已改成 `Popup`。
- 切页时新旧两页重影：改为旧页先退 90ms、新页晚 50ms 进。推入子页时长 400ms，曲线换成 iOS 式缓出。
- `useDrag` 原先会因为别的元素失焦而取消拖动，已修。
- 弹窗打开时外圈出现绿色焦点框，扇形点中出现蓝色焦点框，已去掉；控件自己的键盘焦点框保留。
- `snapCalendar.ts` 和 `SnapCalendar.tsx` 只差大小写，macOS 上会认错文件，纯函数改名 `calendarStage.ts`。
- 日历演示的当天清单补上 `SwapView`。

### 验证记录

- `scripts/check.sh frontend` 通过，34 个测试文件、306 项。
- 本机无头 Chromium，390×844，用真实触摸事件逐帧录制：切页、推入和左缘返回、按压、面板、菜单、小卡片、贺卡、删除确认、展开收起、勾选挪位、左滑、日历三档、换月、横拉、长按排序、统计切换。
- 普通模式和减少动态效果各把十组示例扫一遍（每组最多点 22 个控件；弹窗和日历控件更多，没有全点），控制台没有报错，结束后没有残留的动画样式。

### 没有验证的

- 真机、Safari / WKWebView、Tauri 窗口、震动反馈。
- 接进真实页面后的效果：本分支没有改任何页面，要等合并时套用。
