# next/motion：手机端动效

一套受控的动效组件。页面负责数据和状态，这里只负责「从一个状态变到另一个状态时怎么动」。没有新增依赖。

统一从 `next/motion` 引入：`import { PageSwitch, Popup, FlipList } from "../motion";`（样式随组件自动带上）。

## 先看效果

```bash
cd apps/desktop && npx vite --port 1438
```

打开 `http://localhost:1438/src/next/motion/demo.html?s=pages`，顶部可以切换十组示例，右上角开关是「减少动态效果」。
`s` 可选：`pages` `press` `sheet` `popups` `list` `swipe` `calendar` `special-days` `stats` `enter`；加 `&reduced=1` 直接进入减少动态效果。

每组示例的源码在 `demo/`，拿不准怎么接时直接照抄对应文件。

## 第一步：换掉最外层

`NextApp.tsx` 最外层的 `<div className="nx …">` 换成 `MotionRoot`，类名不变。做完这一步，全应用的按钮就都有按下反馈了，弹层也有了挂载的地方。

```tsx
<MotionRoot className="nx relative mx-auto h-dvh w-full max-w-[480px] overflow-hidden">
  <GlassScene themed background={<>
    <PageSwitch page={page} order={PAGES.map(p => p.key)} keepAlive={["home"]}
      render={key => key === "home"
        ? <HomePage source={source} active={page === "home"} refreshKey={refreshKey} onOpenTodo={onOpenTodo} />
        : renderPage(key)} />
    <BottomNav page={page} onNavigate={setPage} />
  </>}>
    {assistantLayer}
    <Notice />
  </GlassScene>
</MotionRoot>
```

- `PageSwitch` 会把 `keepAlive` 里的页面一直挂着，原来的 `<div hidden={page !== "home"}>` 要删掉。总览的 `active` 照旧传，停轮询靠它。
- `BottomNav` 里每个图标外面套 `<NavIconMotion active={current}>`，颜色仍由按钮决定。
- 整页左右拖动时，浏览器会把整个页面拉歪一点。应用的 `html` 上加 `overscroll-behavior: none`。

### 助手整屏毛玻璃

- `GlassScene` 从 `../assistant/GlassVeil` 引入。把主题渐变、页面、底栏和常驻的三层玻璃放在同一个取样范围内。对话、输入框和弹窗留在外面。不要按会话换玻璃的 `key`。
- 安卓 WebView 上逐帧改渐变色标会反复重画整屏蒙版。换画面只更新一次色标，过渡只动各层自己的位移和透明度。不要给玻璃的共同父层做淡入淡出。
- 安卓 WebView 给图层的内存有硬上限，超了就缺一块画面，看起来就是闪。上限跟着视口面积变：1080×2400 全屏约 210 MB，键盘弹出后约 131 MB。一张整屏图层或整屏蒙版约 10.6 MB，换内容、换尺寸时新旧两份会同时占着。加整屏的 `mask-image`、`backdrop-filter`、`will-change` 之前先算这笔账。
- 键盘弹出时不要改 WebView 的高度。瓦片大小按视口高度算，视口一变，尺寸没变的图层也要整层重画，预算还同时缩小。安卓外壳只报键盘多高（`--aio-ime`、`aioime` 事件），`shell/keyboard.ts` 定出要让多少（`--aio-keyboard`、`aiokeyboard` 事件）。
- 外壳、页面和玻璃也不随键盘变矮。改高度要整屏重画，键盘滑走的速度比重画快，下面会露出一块空白。键盘后面要一直是画好的画面，只有前景让开，规则在 `tokens.css`：
  - 弹层会自动让到键盘上方。固定在屏幕底部的浮层加 `data-keyboard-lift`。
  - 铺满屏幕、里面有输入框的滚动区加 `data-keyboard-scroll`：不改高度，只在末尾垫一段。加了它的弹层整个不动。滚动区要是纵向 flex。
  - 要用「键盘上方的可见高度」时，用外壳底边减去 `--aio-keyboard`，不要用 `window.innerHeight` 或 `dvh`。
- 做入场动画的元素各占一层，动画一停就撤掉、内容要重画进下面的大图层。别的元素还在动时撤，重画赶不上，整张卡片会消失一两帧。一次出现好几条时，用 `will-change` 先留着各自的层，等全部停下再一起撤；里面的卡片跟着整条出现，不再单独套一层动画。
- 改动玻璃、蒙版或整屏图层后，在模拟器上用 Chrome DevTools 协议的 `Tracing` 录一段（类别带 `cc` 和 `disabled-by-default-cc.debug`），看 `TileManager::AssignGpuMemoryToTiles` 里眼前需要的瓦片有没有放不下，以及有没有缺瓦片的帧。历史往返三次、键盘弹出后输入框变高，这两段都要看。
- 回归时反复切历史、长按、开关加号。逐帧同时看时钟、两侧空白和正文，排除文字移入探针区的帧。

## 每种交互用哪个

| 交互 | 组件 | 示例 |
|---|---|---|
| 点底栏切页面 | `PageSwitch`、`NavIconMotion` | `demo/Pages.tsx` |
| 进入 / 返回子页面（全部特殊日） | `PageStack` | `demo/SpecialDays.tsx` |
| 任何按钮、卡片按下 | `MotionRoot` 自动处理，`data-press` 调力度 | `demo/Press.tsx` |
| 新建 / 编辑待办、日程面板 | `BottomSheet` | `demo/Sheet.tsx` |
| 面板里某一行再弹一层小抽屉（重复） | `BottomSheet mist`，成品是 `sheet/Drawer.tsx` | `sheet/demo.html?board=GlassRepeat` |
| 点日期、时间、颜色，行下面展开选择器 | `Collapse` | `demo/Sheet.tsx` |
| 任务详情、删除确认、批量删除确认 | `Popup variant="dialog"` | `demo/Swipe.tsx`、`demo/Popups.tsx` |
| 更多菜单、特殊日「+」菜单 | `Popup variant="menu"` | `demo/Popups.tsx` |
| 统计点格子、点扇形的小窗 | `Popup variant="tip"` | `demo/Popups.tsx` |
| 特殊日贺卡 | `Popup variant="dialog" liner={…}` | `demo/Popups.tsx` |
| 整月视图点某天长出的小卡片 | `Popup variant="dialog" anchor={格子} halo={…}` | `demo/Popups.tsx` |
| 父任务展开子任务 | `Collapse`、`ChevronTurn` | `demo/List.tsx` |
| 「点击展示更多 / 收起」 | `FoldMore` | `demo/List.tsx` |
| 内容超过半屏才折叠（助手卡片） | `FoldTall` | `../assistant/Cards.tsx` |
| 勾选、完成后变淡 | `CheckDraw`、`DoneFade` | `demo/List.tsx` |
| 完成后挪到下面、删除后补位、筛选后重排 | `FlipList` | `demo/List.tsx` |
| 上滑后页头收成贴顶的玻璃条 | `PinHeader`、`PinPart` | `home/Hero.tsx`、`todo/TodoPage.tsx` |
| 左滑编辑、删除 | `SwipeRow`（或 `useSwipeDelete`） | `demo/Swipe.tsx` |
| 日历单周 / 月历 / 整月上下拖 | `SnapCalendar` | `demo/Calendar.tsx` |
| 换月、换周 | `SwipePager` | `demo/Calendar.tsx` |
| 选中另一天，下面清单切换 | `SwapView axis="x"` | `demo/Calendar.tsx` |
| 总览特殊日横滑到头继续拉 | `PullRow` | `demo/SpecialDays.tsx` |
| 特殊日长按排序 | `SortableGrid` | `demo/SpecialDays.tsx` |
| 统计数字滚动 | `CountUp` | `demo/Stats.tsx` |
| 折线画出来、按住看某一点 | `ChartReveal`、`ChartCursor`、`useChartScrub` | `demo/Stats.tsx` |
| 热力图格子依次出现 | `StaggerCells` | `demo/Stats.tsx` |
| 扇形展开、点中外移 | `PieReveal`、`PieSlice` | `demo/Stats.tsx` |
| 周 / 月 / 年、标签筛选的滑块 | `GlideThumb` | `demo/Stats.tsx` |
| 周 / 月 / 年内容切换 | 图表传新的 `playKey` 重画；版面整块换掉的部分用 `SwapView` | `demo/Stats.tsx`、`demo/Enter.tsx` |
| 设置里的开关 | `SwitchKnob` | `demo/Stats.tsx` |
| 页面第一次进来，卡片依次进场 | `EnterStagger` | `demo/Enter.tsx` |
| 「删除 N 项」这类从下方浮上来的操作条 | `FloatBar`、`FloatCount` | 见下文 |
| 勾选圈、搜索结果的出现和消失 | `Presence` | 见下文 |

助手小球（`next/assistant`）有自己的动效，这里不处理。它的根节点 `.as-root` 已经排除在全局按下反馈之外。

## 所有组件都遵守的规则

1. **状态都在外面。** `open`、`checked`、`view` 等由页面传入。关闭动画期间组件自己留住最后一份内容，所以关闭时可以立刻清空数据。
2. **不要自己写 `{open && <Popup open …/>}`。** 这样关闭时组件直接被卸载，没有退场动画。组件一直渲染，只改 `open`。
3. **玻璃类名写在组件自己身上**：`<BottomSheet className="nx-soft-glass">`，不要在外面或里面多包一层再加。祖先元素带 `opacity`、`filter`、`mask`、`clip-path` 时，里面的毛玻璃会失效。
4. **动画结束后不留样式。** 静止时没有多余的 `transform`、`opacity`、`will-change`、`z-index`。页面里原有的 `z-40` 弹窗、底栏层级不受影响。
5. **页面不用管减少动态效果。** 组件自己读系统设置：位移和缩放改为瞬间到位或 120ms 淡入淡出，手势照常可用。自己写的动画用 `useReducedMotion()` 判断。
6. **列表项的 `key` 用数据的 id，不要用下标。** `FlipList`、`SortableGrid` 靠它认出是同一项。
7. 时长、曲线、弹簧都在 `tokens.ts`，页面里不要另写数字。

## 逐个说明

除特别说明外，都可以再传普通的 `className`、`style`、`aria-*` 等属性。

### 页面

**`PageSwitch`** `page` `order` `render(key)` `keepAlive?`
新旧两页并排整屏平移 400ms：目标页在 `order` 里靠右就从右边进、旧页从左边出，靠左则反过来，跨几页也一样。滑到一半又点别的页，从当前位置接着走。每一层铺满父容器，滚动写在页面自己里面。不在 `keepAlive` 的页面切走即卸载。
滑动期间两页都点不了，页内的毛玻璃暂时关掉（每一帧重算模糊太贵），停下后恢复。

**`PageStack`** `open` `base`（下面那一层，连同底栏）`children`（子页）`onBack?`
从左边缘 24px 内右滑可以返回；不传 `onBack` 就没有这个手势。子页要自己带背景，否则会透出下层：全局背景写在 `.nx` 上，所以传 `className="nx"`。

```tsx
<PageStack className="nx" open={showAll} onBack={() => setShowAll(false)}
  base={<><PageSwitch … /><BottomNav … /></>}>
  <AllDaysPage />
</PageStack>
```

**`SwapView`** `swapKey` `direction`（-1 | 0 | 1）`axis?`（`"x"` | `"y"`）`distance?`
`swapKey` 变了就把旧内容移出、新内容移入，容器高度一起过渡。白玻璃卡片的类名直接写在它身上，不要在外面再包一层卡片。`0` 是只淡入淡出。往后一天传 `1`，往前传 `-1`。

**`EnterStagger`** `id` `ready?` `selector?`
子元素依次进场：应用启动的第一页从下方上浮 14px；换页带进来的页面跟着换页方向横移 28px，不淡入。同一个 `id` 在一次运行里只播一次，所以 **`id` 要全应用唯一**（用页面名即可）。数据还没到时传 `ready={false}`，到了再播。`resetEnter(id?)` 用来重播，只给演示用。

### 按下反馈

`button`、`a[href]`、`summary` 和 `role` 为 `button / checkbox / switch / tab / menuitem / option` 的元素自动有反馈。

- 力度：`data-press="card"`（0.98）、`"row"`（0.99 加变暗）、`"button"`（0.95，默认）、`"icon"`（0.88）、`"none"`（不要）。
- **整张卡片可点或可长按时写 `data-press="card"`**，不写会按普通按钮缩 0.95，大面积看起来太重。
- 一整块区域都不要：外层写 `data-press-scope="off"`。
- 用的是独立的 `scale` 属性，不影响元素自己的 `translate`、`rotate`。元素上已有 `active:scale-…` 之类的类要删掉，不然会叠加两次。
- `Pressable` 是带类型的写法：`<Pressable as="div" press="card">`。

### 弹层

**`BottomSheet`** `open` `onClose` `label` `dismissible?` `scrimClassName?` `mist?` `initialFocusRef?` `zIndex?`
高度跟内容走，往下拖或点遮罩关闭；里面有滚动区时，滚到顶再往下拉才会拖动面板。有没保存的内容时传 `dismissible={false}`，自己决定何时关。
开合交给浏览器合成线程播放，开始动以后主线程再忙也不影响。背景模糊只画面板上方露出来的那一段，并且等面板快到位才出现；所以面板底色要接近不透明，不要给它加 `backdrop-filter`。
`mist` 用于叠在另一个面板上的小抽屉：背后不压暗，换成三层越靠近抽屉越糊的磨砂。三层从挂载到卸下模糊值都不变，只改各自的透明度；抽屉变高时外层跟着平移。

**`Popup`** `open` `onClose` `label` `variant` `anchor?` `placement?` `scrim?` `halo?` `liner?` `zIndex?`

- `anchor` 可以是元素、`ref` 或矩形，弹窗从它那里长出来；不传就在正中。`placement` 如 `"bottom-end"`；空间不够会自动翻到另一边。
- `variant="dialog"` 会锁住焦点、有遮罩；`"menu"` 点外面关闭；`"tip"` 不抢焦点。
- `scrim`：`true` 是 `nx-scrim`（浅色磨砂），`"mo-sheet-scrim"` 是压暗的那种，删除确认用后者。
- `liner` 是贺卡后面斜着的那张衬纸；`halo` 是整月小卡片外圈渐隐的模糊宽度（像素）。
- 弹层挂在 `MotionRoot` 里，默认层级 40。现有 `TaskDetailDialog` 换成 `Popup` 时，把它自己的遮罩和 `z-40` 外壳去掉，只留卡片里的内容。

### 展开收起与清单

**`Collapse`** `open` `keepMounted?` `innerClassName?`；**`ChevronTurn`** `open`
里面第一项如果有上间距，写在 `innerClassName` 的 `padding` 上，不要写在外面，否则收起后会留一条缝。
它动的是高度，每一帧会重新排版。这是有意的：只有这样外层白玻璃卡片才跟着长高。长列表（几十行以上）不要放进去。

**`FoldMore`** `expanded` `onToggle` `hiddenCount` `peek?` `renderPill?`
只包第 6 项起的那几行；前 5 行照常放在外面。`peek` 是收起时露出来的高度，默认 58。

**`FoldTall`** `expanded` `onToggle` `share?`
按高度折叠，包住全部内容：超过所在滚动区域的一半（`share` 默认 0.5）才收起，胶囊、渐隐和时长与 `FoldMore` 相同。胶囊上的数字是没露全的 `data-fold-item` 个数，没有标记就不写。没收起的部分照常能点。

**`CheckDraw`** `checked` `size?` `round?` `tone?`；**`DoneFade`** `done`
`CheckDraw` 只画框和勾，外面仍要有真正的 `<button role="checkbox" aria-checked>`。`tone="late"` 是延期的红框，`"danger"` 是批量删除的红勾，`round` 是圆形。

**`FlipList`** `gap?` `moveDelay?`
直接子元素换位、增加、减少时自动过渡；勾选后默认等 180ms 再挪，让人先看到勾画完。间距用 `gap` 传，不要在每一行上写外边距。

```tsx
<FlipList gap={8}>
  {tasks.map(t => <SwipeRow key={t.id} …><TaskCard task={t} /></SwipeRow>)}
</FlipList>
```

**`PinHeader`** `rows?`；**`PinPart`** `from?` `to?` `range?` `origin?` `swap?` `as?`
`PinHeader` 放在 `.nx-scroll` 滚动容器里当第一块内容，粘在顶上，自带三层柔光玻璃底；`rows` 是置顶后有几行。里面要变形的每一块套一个 `PinPart`，写清楚上滑 0px 和 64px 时的位移、缩放和透明度，中间跟着手指线性走，不吸附。支持 `ScrollTimeline` 的浏览器由合成线程驱动，不支持的才监听滚动。`swap="out"` / `"in"` 是到一半时互相接替的两份，看不见的那份点不到、也聚焦不到。

`SnapCalendar` 的清单用同一条时间线（`bindEdgeFade`）：上滑前 24px 里，靠近卡片下沿 40px 的内容逐渐淡出，回到顶部就完全清楚。

**`SwipeRow`** `open` `onOpenChange` `onEdit?()` `onDelete(via)` `disabled?` `radius?` `plateClassName?` `plateStyle?` `editLabel?` `label?` `fullLabel?` `behind?`
白色卡面由它来画（`plateClassName`），`children` 只放文字和勾选框，这样滑动时卡片外形不动、只有文字滑走。`behind` 放父任务下面斜着的两张底卡。同一时间只开一行：页面存一个 `openedId`。子任务和特殊日传 `disabled`。

传 `onEdit` 时，左滑停在 120px，依次露出编辑和删除，滑到 190px 提示「松手删除」。点编辑只调用 `onEdit`，由页面把 `open` 置为 `false`。不传时只有删除钮，停在 64px，删除阈值为 170px。自定义卡面可用 `useSwipeDelete` 返回的 `editProps` 和 `deleteProps`。

> **删除一律弹确认窗。** 点垃圾桶和「松手删除」都只触发 `onDelete`，它不会真删。页面在 `onDelete` 里打开居中的 `Popup`，不要在这一行下面展开确认区（用户明确要求）。

```tsx
<SwipeRow open={openedId === t.id} onOpenChange={v => setOpenedId(v ? t.id : undefined)}
  onEdit={() => { setOpenedId(undefined); editTask(t); }}
  onDelete={() => { setOpenedId(t.id); setConfirmId(t.id); }}>…</SwipeRow>

<Popup open={confirmId != null} onClose={cancel} variant="dialog" role="alertdialog"
  label="删除这条待办" scrim="mo-sheet-scrim" className="nx-soft-glass rounded-[28px] …">…</Popup>
```

取消：清掉 `confirmId` 和 `openedId`，这一行弹回去。删除：再把这条从数据里去掉，`FlipList` 会收起空位。

### 日历与特殊日

**`SnapCalendar`** `view`（`"week"` | `"month"` | `"full"`）`onViewChange` `weekIndex` `header` `month` `full` 或 `morph` `rowHeight?` `fullHeight?` `footer?` `bodyClassName?` `children`（当天清单）

- **外层必须有确定的高度**（例如页面是 `flex h-full flex-col`，它占剩下的）。整月的高度默认就是这块的高度。
- `month` 每行的高度必须等于 `rowHeight`（默认 48），`weekIndex` 是选中那天在第几行，从 0 数。收成单周时靠这两个数定位。
- 清单在它里面滚动，`children` 不要再自己套滚动容器。清单滚到顶后继续下拉才会展开日历。
- 卡片高度跟手变化，也会重新排版；格子本身不变，已实测流畅。
- 月历到整月有两种做法，二选一。传 `full`：另画一份整月，两份之间淡入淡出。传 `morph`：只用 `month` 这一份节点，拖动时把进度 `p`（0 是月历，1 是整月）交给 `morph.style(p)`，它返回一组 CSS 变量，格子靠这些变量把行距拉开、把色块长出来；`morph.isSettled(p)` 说明这个进度下是不是已经停在某一头。手机端日历用的是 `morph`（见 `calendar/`），行是位移过去的，不是淡入的。

**`SwipePager`** `pageKey` `prev` `current` `next` `onPrev` `onNext` `canPrev?` `canNext?` `gap?` `direction?` `canStart?` `shouldClaim?` `onSwipeStart?`
或 `pageKey` `pages` `onPrev` `onNext` `indicator?` `scrollRef?` `onMotionStart?` `onSettled?` `canStart?` `shouldClaim?` `onSwipeStart?`
松手的那一刻就调用 `onPrev` / `onNext`，页面要**同步**换掉 `pageKey` 和三份内容；新月份的数据可以晚到，格子先画出来。点箭头换月时传 `direction`，否则不知道往哪边滑。放在 `SnapCalendar` 的 `month` 和 `full` 里，横竖方向会自己区分。

- `canStart(event)`：按下时问一次，返回 `false` 这次手势就不归翻页。统计页用它让开屏幕左右各 24px（留给系统的返回手势）。
- `shouldClaim(start, move)`：判定成横滑、准备接管时再问一次，返回 `false` 就放手。统计页用它实现「在图表上按住 160ms 以上归图表看点，不翻页」。
- `onSwipeStart()`：翻页真正接管的那一刻调用一次，用来收起悬浮提示这类东西。
- 时间段数量有限、单页又很重时（统计页），传 `pages={[{ key, node }, …]}` 代替 `prev/current/next`。按数组顺序定相邻页和边界，页面按 `key` 一直挂着，非当前页保持 `inert`。拖动时只改 `transform`，不触发 React 更新，也不量尺寸；松手的弹簧交给合成器。容器高度到停稳后才换成新页的。
  - `indicator`：跟着一起动的东西（统计页的时间段下划线）。`move(fraction)` 跟手时每帧调用，往后翻为负；`track()` 给出松手后同一段弹簧里的关键帧。只能改 `transform`。
  - `scrollRef`：外面的纵向滚动容器。翻到更矮的一页、当前滚动位置放不下时，会跟着横滑平滑收回，再收高度；不传就会在停稳时跳一下。
  - `onMotionStart()` / `onSettled()`：开始动和停稳各调用一次。这期间不要往页面里挂新内容，统计页用它暂停邻页的预读发布。
- 松手翻不翻页：位置加上「速度 × 180ms」后离哪一页近就去哪一页。松手前停住超过 80ms，速度按 0 算。

**`PullRow`** `onPullEnd` `threshold?` `renderHint?`
正常拉、松手，最后一张都会弹回右端，右边留 33px（和「今天」卡片里的任务卡对齐，改 `pull.css` 的 `--pull-right`）。
手指越过末尾 140px（带阻尼，画面上约 80px）才出现「继续拉 查看全部」，这时松手触发 `onPullEnd`；拉回去 12px 以上又收起来。靠惯性冲到头不会触发。「全部 >」按钮仍要保留。

**`SortableGrid`** `ids` `onReorder(ids)` `renderItem(id, { lifted, index })` `columns?` `gap?` `disabled?` `onLift?` `onHover?`
按住 350ms 拎起。卡片要等宽等高。放下时只调用一次 `onReorder`，页面要立即更新 `ids`，保存到后端可以放后面。键盘是 Alt 加方向键。选择模式下传 `disabled`。

### 统计

`playKey` 变了就重播，一般传「周 / 月 / 年」；`inView` 表示滚动到看得见时才播。

- **`CountUp`** `value` `format?`：从上次的数字滚到新数字。用等宽数字（`nx-num`），宽度才不会抖。
- **`ChartReveal`** `width` `height`：包住曲线和面积，坐标轴放外面。只要描边用 `DrawPath`，只要面积淡入用 `AreaFade`。平滑曲线用 `smoothLine(points)` 生成。
- **`useChartScrub`** `({ points, onIndex, keepOnRelease? })`：返回的属性放在图表外层 `div` 上；配 `ChartCursor` 显示竖线和圆点，小窗用 `Popup variant="tip"` 或自己画。
- **`StaggerCells`** `order` `columns?`：`"diagonal"` 从左上往右下，要给 `columns`。总时长固定，格子再多也不会变慢。
- **`PieReveal`** `size`，里面放 **`PieSlice`** `startAngle` `endAngle` `radius` `cx` `cy` `fill` `active` `onSelect` `label` `gap?`：角度从 12 点起顺时针，单位是度。
- **`GlideThumb`** `activeKey` `thumbClassName?` `variant?`：里面的按钮写 `data-thumb-key`，选中底色从按钮上去掉，改写在 `thumbClassName`。`variant="underline"` 是下划线。
- **`SwitchKnob`** `on`：只是外观，外面仍是 `<button role="switch" aria-checked>`。

### 其他

**`Presence`** `open` `preset?`（`"fade" | "rise" | "scale" | "slide-left" | "slide-right"`）`appear?` `as?`
给零散的出现和消失用，例如勾选圈、搜索结果。

**`FloatBar`** `open`；**`FloatCount`** `value`
批量操作条：从屏幕下沿外用弹簧浮上来（500ms，略微冲过头再落稳），退出时下沉淡出（180ms）。数字变化时滚动 220ms，整枚轻弹一下。
待办页和全部特殊日共用的成品是 `shell/DeleteBar.tsx`，删除类直接用它。

要写新动画时：`animateTo`（带打断的 WAAPI）、`useSpringValue`（跟手后松开的弹簧，从第一帧开始计时，主线程卡住时不会跳过去）、`useDrag`（判定方向再接管的拖动）、`usePresence`（退场期间留住内容）。

性能注意：能用 `transform`、`opacity` 就走 `animateTo` 或 `createSpringAnimation`，不要每帧 `setState`；动画过程中不要让大面积的 `backdrop-filter` 跟着重算。

## 手势放在一起时

- 横滑的 `SwipeRow`、`SwipePager`、`PullRow` 都是先判定方向，竖着滑一律让给页面滚动。
- 首页的 `useLongPress` 可以和 `SwipeRow` 一起用：移动超过 8px 就取消长按。`SwipeRow` 在外，长按写在里面。
- 拖动结束后浏览器补发的那次点击会被吞掉，不用自己防。
- `SwipeRow` 不要放进 `SwipePager` 或 `PullRow`，两个都是横向，会抢。日历当天清单在 `SnapCalendar` 的 `children` 里，不受影响。

## 还没验证的

只在桌面 Chromium 里用模拟触摸验证过（390×844）。真机、Safari / WKWebView、Tauri 窗口、震动反馈都还没试。
