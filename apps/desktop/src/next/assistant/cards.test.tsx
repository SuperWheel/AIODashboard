import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BlockedCard, ItemsCard, JumpCard, ResultView } from "./Cards";
import type { CardField, CardItem, ItemsDraft, ResultCard, SessionSummary } from "./client";
import { History } from "./History";
import type { DraftState } from "./state";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const now = new Date(2026, 11, 29, 21);
const field = (over: Partial<CardField>): CardField =>
  ({ key: "k", label: "标题", type: "text", value: null, text: "", before: null, before_text: null, ...over });
const item = (over: Partial<CardItem>): CardItem =>
  ({ item_id: "a", action: "todo.create", object: "待办", verb: "新建", title: "", target_id: null, fields: [], ...over });
const report = item({
  item_id: "a", title: "改完开题报告",
  fields: [field({ type: "schedule", value: { start: null, end: { day: "2026-12-30", time: "15:00" }, all_day: false }, text: "明天 15:00 到期" })],
});
const exam = item({
  item_id: "b", title: "去体检", verb: "修改", target_id: "t1",
  fields: [field({ key: "schedule", label: "时间", type: "schedule", text: "周六上午", before_text: "周五上午" })],
});
const meeting = item({
  item_id: "c", object: "日程", title: "和导师开会",
  fields: [field({
    type: "schedule", text: "明天 15:00–16:00",
    value: { start: { day: "2026-12-30", time: "15:00", period: null }, end: { day: "2026-12-30", time: "16:00" }, all_day: false },
  })],
});
const birthday = item({
  item_id: "d", object: "特殊日", title: "妈妈生日", tag: "生日", url: "aiolist://new/special-day?kind=birthday",
  fields: [
    field({ label: "名称", text: "妈妈生日" }),
    field({ key: "date", label: "日期", type: "day", text: "12月31日" }),
    field({ key: "color", label: "主题色", type: "choice", value: "#C08424", text: "暖金" }),
  ],
});
const draft: ItemsDraft = { kind: "items", template: "list", draft_id: "d", items: [report, exam, meeting, birthday], settled_item_ids: [] };
const noop = () => {};

function card(overrides: Partial<DraftState> = {}, undoable = true) {
  return renderToStaticMarkup(
    <ItemsCard
      state={{ draft, phase: "pending", excluded: [], ...overrides }}
      now={now}
      undoable={undoable}
      onToggle={noop} onRevise={noop} onConfirm={noop} onUndo={noop} onFollow={noop}
    />
  );
}

function button(html: string, name: string) {
  const buttons = html.match(/<button\b[^>]*>.*?<\/button>/g) ?? [];
  const match = buttons.find((tag) => tag.includes(`>${name}<`));
  expect(match, name).toBeDefined();
  return match!;
}

describe("清单卡", () => {
  it("按对象分面板，日程和待办分开，修改写着原来的时间", () => {
    const html = card();
    expect(html).toContain('aria-label="等你确认的内容"');
    expect(html.match(/aria-checked="true"/g)).toHaveLength(4);
    expect(html).toMatch(/>待办<.*改完开题报告.*明天 15:00 到期.*去体检.*>修改<.*周六上午.*原来.*周五上午.*>日程<.*和导师开会.*1 小时.*开始.*明天 15:00.*结束.*明天 16:00.*>特殊日<.*妈妈生日.*>生日<.*12月31日/);
    expect(html).toMatch(/共 <span[^>]*>4<\/span> 项.*新建 3 · 修改 1/);
    expect(button(html, "确认加入")).not.toContain("disabled");
  });

  it("新建带上的提醒、地点、备注写在标题下面，改动写改前和改后", () => {
    const list = (...items: CardItem[]) => card({ draft: { ...draft, items } });
    const created = list(item({
      title: "去西站", fields: [
        field({ key: "title", text: "去西站" }),
        field({ key: "remind_minutes", label: "提醒", type: "choice", value: 15, text: "提前 15 分钟" }),
        field({ key: "location", label: "地点", text: "西站" }),
        field({ key: "notes", label: "备注", text: "带身份证" }),
      ],
    }), report);
    expect(created).toMatch(/去西站.*提醒.*提前 15 分钟.*地点.*西站.*备注.*带身份证/);
    expect(created).not.toContain("原来");
    const edited = list(item({
      title: "去西站", verb: "修改", target_id: "t", fields: [
        field({ key: "remind_minutes", label: "提醒", type: "choice", value: null, text: "不提醒", before: 15, before_text: "提前 15 分钟" }),
        field({ key: "notes", label: "备注", text: "带伞", before: "", before_text: "没有备注" }),
      ],
    }), report);
    expect(edited).toMatch(/提醒.*提前 15 分钟.*改成.*不提醒.*备注.*没有备注.*改成.*带伞/);
    expect(edited).not.toContain("原来");
  });

  it("去掉的条目变淡并从合计里减掉，只剩修改时按钮跟着变", () => {
    const html = card({ excluded: ["a", "c", "d"] });
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(html).toMatch(/opacity-45.*和导师开会/);
    expect(html).toMatch(/共 <span[^>]*>1<\/span> 项.*>修改 1</);
    expect(button(html, "确认修改")).not.toContain("disabled");
  });

  it("全部去掉时只禁用确认；提交时都不能点；失败时写出原因", () => {
    const none = card({ excluded: ["a", "b", "c", "d"] });
    expect(button(none, "确认加入")).toContain('disabled=""');
    expect(button(none, "再改改")).not.toContain("disabled");
    const saving = card({ phase: "committing" });
    expect(button(saving, "正在保存…")).toContain('disabled=""');
    expect(button(saving, "再改改")).toContain('disabled=""');
    const failed = card({ failed: "这条待办已经被改过了" });
    expect(failed).toMatch(/role="alert"[^>]*>这条待办已经被改过了</);
    expect(button(failed, "确认加入")).not.toContain("disabled");
  });

  it("没能还原的条目不能再勾选，下面写着原因", () => {
    const html = card({
      draft: { ...draft, settled_item_ids: ["a"] },
      kept: [{ item_id: "a", title: "改完开题报告", reason: "之后又改过了" }],
    });
    expect(html).toMatch(/aria-label="新建：改完开题报告" aria-checked="false" disabled=""/);
    expect(html).toContain("没有撤销：之后又改过了");
  });
});

it("清单里只有条目跟着折叠，合计和按钮在折叠外面", () => {
  const html = card();
  const inside = html.slice(html.indexOf("mo-fold-rows"), html.indexOf("共 <span"));
  expect(inside.match(/data-fold-item/g)).toHaveLength(4);
  // 折叠的两层容器在合计之前已经关上
  expect(html).toMatch(/<\/div><\/div><\/div><\/div><div class="mt-\[2px\][^>]*><span[^>]*>共 /);
  expect(html.indexOf("再改改")).toBeGreaterThan(html.indexOf("共 <span"));
});

describe("单项卡", () => {
  const single = (items: CardItem[]): ItemsDraft => ({ ...draft, template: "single", items });

  it("新建时一行一个字段，颜色带色块，可以打开面板", () => {
    const html = card({ draft: single([birthday]) });
    expect(html).toMatch(/新建生日<.*打开面板.*名称.*妈妈生日.*日期.*12月31日.*主题色.*background:#C08424.*暖金/);
    expect(html).not.toContain('role="checkbox"');
    button(html, "确认新建");
  });

  it("几项设置合在一张卡里，写着改前改后", () => {
    const setting = (item_id: string, label: string, before_text: string, text: string) =>
      item({ item_id, object: "设置", verb: "修改", title: label, url: "aiolist://settings", fields: [field({ key: item_id, label, before_text, text })] });
    const html = card({ draft: { ...draft, items: [setting("w", "每周开始", "周一", "周日"), setting("a", "主题色", "翠绿", "湖蓝")] } });
    expect(html).toMatch(/修改设置<.*打开设置.*每周开始.*周一.*aria-label="改成".*周日.*主题色.*翠绿.*湖蓝.*确认后马上生效，可以撤销/);
    button(html, "确认修改");
  });
});

describe("K3.4 待办和日程的卡片", () => {
  const one = (over: Partial<CardItem>) => card({ draft: { ...draft, template: "single", items: [item(over)] } });
  const due = (day: string, time: string | null) => ({ start: null, end: { day, time }, all_day: false });
  const span = { start: { day: "2026-12-30", time: "15:00" }, end: { day: "2026-12-30", time: "16:00" }, all_day: false };
  const text = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

  it("新建日程：开始、结束和时长、颜色、提醒；类型已经在标题里", () => {
    const html = one({
      object: "日程", title: "评审会", url: "aiolist://new/event?title=x",
      fields: [
        field({ key: "title", text: "评审会", value: "评审会" }),
        field({ key: "kind", label: "类型", type: "choice", value: "event", text: "日程" }),
        field({ key: "schedule", label: "时间", type: "schedule", value: span, text: "2026-12-30 15:00 至 2026-12-30 16:00" }),
        field({ key: "color", label: "颜色", type: "color", value: "#4C97D8", text: "湖蓝" }),
        field({ key: "reminders", label: "提醒", type: "choice", value: [0], text: "准时" }),
      ],
    });
    expect(text(html)).toMatch(/新建日程.*打开面板.*标题\|评审会\|时间\|1 小时\|开始\|明天 15:00\|结束\|明天 16:00\|颜色\|湖蓝\|提醒\|准时\|/);
    expect(html).toContain("background:#4C97D8");
    expect(text(html)).not.toContain("类型");
    button(html, "确认新建");
  });

  it("待办的时间一行叫「到期」，不写「前」「截止」", () => {
    const html = one({ title: "交报告", fields: [
      field({ key: "title", text: "交报告" }),
      field({ key: "schedule", label: "时间", type: "schedule", value: due("2026-12-30", "15:00"), text: "2026-12-30 15:00 到期" }),
      field({ key: "reminders", label: "提醒", type: "choice", value: [0, 15, 1440], text: "准时、提前 15 分钟、提前 1 天" }),
    ] });
    expect(text(html)).toMatch(/\|到期\|明天 15:00\|提醒\|准时、提前 15 分钟、提前 1 天\|/);
    expect(text(html)).not.toMatch(/时间|截止| 前/);
  });

  it("换类型：写明「待办 → 日程」，时间写改前和改后", () => {
    const fields = [
      field({ key: "kind", label: "类型", type: "choice", value: "event", text: "日程", before: "todo", before_text: "待办" }),
      field({ key: "schedule", label: "时间", type: "schedule", value: span, text: "x", before: due("2026-12-30", "15:00"), before_text: "y" }),
    ];
    const change: Partial<CardItem> = { action: "todo.update", object: "待办", verb: "修改", title: "交报告", target_id: "t", fields };
    const single = one(change);
    expect(single).toMatch(/类型.*待办.*aria-label="改成".*日程.*时间.*明天 15:00 到期.*aria-label="改成".*明天 15:00–16:00/);
    const list = card({ draft: { ...draft, items: [item(change), birthday] } });
    expect(list).toMatch(/交报告.*1 小时.*开始.*明天 15:00.*结束.*明天 16:00.*原来.*明天 15:00 到期.*类型.*待办.*aria-label="改成".*日程/);
  });

  it("改提醒：逐个写出改前和改后", () => {
    const html = one({ action: "todo.update", verb: "修改", title: "交报告", target_id: "t", fields: [
      field({ key: "reminders", label: "提醒", type: "choice", value: [15, 1440], text: "提前 15 分钟、提前 1 天", before: [0], before_text: "准时" }),
    ] });
    expect(text(html)).toMatch(/修改待办\|.*待办\|交报告\|提醒\|准时\|提前 15 分钟、提前 1 天\|/);
  });

  it("旧卡片：单个提醒和时段照样显示", () => {
    const html = one({ title: "散步", fields: [
      field({ key: "title", text: "散步" }),
      field({ key: "schedule", label: "时间", type: "schedule", value: { start: { day: "2026-12-30", time: null, period: "evening" }, end: null, all_day: false }, text: "2026-12-30 晚上" }),
      field({ key: "remind_minutes", label: "提醒", type: "choice", value: 15, text: "提前 15 分钟" }),
    ] });
    expect(text(html)).toMatch(/时间\|明天晚上\|提醒\|提前 15 分钟/);
  });
});

describe("标签", () => {
  const study = { id: "tag_1", name: "学习", color: "#4C97D8", is_new: false };
  const life = { id: null, name: "生活", color: "#C7772B", is_new: true };
  const tag = (value: unknown, before: unknown = null, text = "", before_text: string | null = null) =>
    field({ key: "tag", label: "标签", type: "tag", value, text, before, before_text });
  const moved = (item_id: string, title: string, f: CardField) => item({ item_id, title, verb: "修改", target_id: item_id, fields: [f] });

  it("批量归类逐条写待办和标签，新标签写明，换标签写改前改后", () => {
    const html = card({ draft: { ...draft, items: [
      moved("a", "复习审计", tag(study, null, "学习", "没有标签")),
      moved("b", "买洗衣液", tag(life, null, "生活（新标签）", "没有标签")),
      moved("c", "交房租", tag(life, study, "生活（新标签）", "学习")),
      moved("d", "看展", tag(null, study, "没有标签", "学习")),
    ] } });
    expect(html).toMatch(/复习审计.*#4C97D8.*>学习<.*买洗衣液.*#C7772B.*>生活<.*>新标签<.*交房租.*>学习<.*aria-label="改成".*>生活<.*>新标签<.*看展.*>学习<.*aria-label="改成".*>没有标签</);
    expect(html.match(/>新标签</g)).toHaveLength(2);
    expect(html.match(/aria-label="改成"/g)).toHaveLength(2);
    expect(html).not.toContain("原来");
    expect(html).toMatch(/共 <span[^>]*>4<\/span> 项/);
    button(html, "确认修改");
  });

  it("时间和标签一起改时，「原来」只写时间", () => {
    const both = item({ item_id: "a", title: "去体检", verb: "修改", target_id: "t", fields: [
      field({ key: "schedule", label: "时间", type: "schedule", text: "周六", before_text: "周五" }),
      tag(study, life, "学习", "生活"),
    ] });
    expect(card({ draft: { ...draft, items: [both, meeting] } })).toMatch(/原来<\/span><span[^>]*>周五</);
  });

  it("单项卡多一行标签；写法不对的只看文字", () => {
    const single = (f: CardField) => card({ draft: { ...draft, template: "single", items: [
      item({ title: "复习审计", fields: [field({ text: "复习审计" }), f] }),
    ] } });
    expect(single(tag(life, null, "生活（新标签）"))).toMatch(/新建待办.*标题.*复习审计.*标签.*background:#C7772B.*生活（新标签）/);
    expect(single(tag({ name: "学习", color: "red" }, null, "学习"))).not.toContain("background:red");
  });
});

describe("写入之后", () => {
  const commit = { commit_id: "c", item_ids: ["b", "c", "d"], message: "加好了。" };
  it("收成一行摘要，只列写入的；撤销失败时写出原因", () => {
    const html = card({ phase: "committed", excluded: ["a"], commit });
    expect(html).toContain("已加入 1 条日程、1 个特殊日，已修改 1 条待办");
    expect(html).toContain("去体检 · 和导师开会 · 妈妈生日");
    expect(html).not.toContain("改完开题报告");
    expect(button(html, "撤销")).not.toContain("disabled");
    expect(button(card({ phase: "undoing", commit }), "撤销")).toContain('disabled=""');
    expect(card({ phase: "committed", commit, failed: "没撤销成功，再试一次" })).toContain("没撤销成功，再试一次");
    expect(card({ phase: "committed", commit }, false)).not.toContain(">撤销<");
  });

  it("一条都没能还原时说明原因，不再给撤销", () => {
    const html = card({
      phase: "committed",
      draft: { ...draft, items: [report], settled_item_ids: ["a"] },
      kept: [{ item_id: "a", title: "改完开题报告", reason: "之后又改过了" }],
    });
    expect(html).toContain("已加入 1 条待办");
    expect(html).toContain("「改完开题报告」没有撤销：之后又改过了");
    expect(html).not.toContain(">撤销<");
  });
});

describe("真实后端的写法", () => {
  const schedule = (start: string | null, time: string | null) =>
    ({ start: start && { day: start, time, period: null }, end: null, all_day: false });
  const appearance = item({
    item_id: "s", object: "设置", verb: "修改", title: "外观与习惯", url: "aiolist://settings/appearance",
    fields: [
      field({ key: "accent", label: "主题色", type: "color", value: "#2F7FD8", text: "湖蓝", before: "#059669", before_text: "翠绿" }),
      field({ key: "week_start", label: "每周第一天", type: "choice", value: 6, text: "周日", before: 0, before_text: "周一" }),
    ],
  });

  it("时间按今天重写，不出现年月日的原始写法", () => {
    const moved = item({
      item_id: "m", title: "去体检", verb: "修改", target_id: "t",
      fields: [field({
        key: "schedule", label: "时间", type: "schedule", value: schedule("2026-12-30", "09:00"), text: "2026-12-30 09:00",
        before: schedule("2026-12-31", null), before_text: "2026-12-31",
      })],
    });
    const plain = item({ item_id: "p", title: "买牛奶", fields: [field({ key: "schedule", type: "schedule", value: schedule(null, null), text: "没有日期" })] });
    const born = item({ item_id: "h", object: "特殊日", title: "妈妈", fields: [field({ key: "day", label: "日期", type: "day", value: "1970-12-31", text: "1970-12-31" })] });
    const html = card({ draft: { ...draft, items: [moved, plain, born] } });
    expect(html).toMatch(/去体检.*明天 09:00.*原来.*后天.*买牛奶.*1970年12月31日/);
    expect(html).not.toMatch(/2026-12|没有日期/);
  });

  it("只改一条时写明是哪一条，不存在的日期原样显示", () => {
    const moved = item({ title: "去体检", verb: "修改", target_id: "t", fields: [field({ label: "时间", type: "text", text: "周六", before_text: "周五" })] });
    expect(card({ draft: { ...draft, template: "single", items: [moved] } })).toMatch(/修改待办.*待办.*去体检.*周五.*周六/);
    const wrong = item({ object: "特殊日", title: "甲", fields: [field({ type: "day", value: "2026-02-30", text: "2026-02-30" })] });
    expect(card({ draft: { ...draft, items: [wrong] } })).toContain("2026-02-30");
  });

  it("一条里改了几项设置：清单里逐项写改前改后，写入后写改了哪几项", () => {
    const html = card({ draft: { ...draft, items: [report, appearance] } });
    expect(html).toMatch(/外观与习惯.*主题色.*翠绿.*湖蓝.*每周第一天.*周一.*周日/);
    expect(html).not.toContain("原来");
    const done = card({ phase: "committed", draft: { ...draft, template: "single", items: [appearance] } });
    expect(done).toMatch(/已修改 2 项设置.*主题色 · 每周第一天/);
  });

  it("完成一条不用再写状态从未完成到已完成", () => {
    const finish = item({ item_id: "f", title: "交房租", verb: "完成", fields: [field({ key: "status", label: "状态", type: "choice", text: "已完成", before_text: "未完成" })] });
    expect(card({ draft: { ...draft, items: [report, finish] } })).not.toContain("未完成");
  });
});

it("换成深色时提示还没做好，其余设置写马上生效", () => {
  const setting = (key: string, value: string) => card({ draft: { ...draft, template: "single", items: [
    item({ object: "设置", verb: "修改", fields: [field({ key, type: "choice", value, text: value, before_text: "原来" })] }),
  ] } });
  expect(setting("theme", "dark")).toContain("深色还没做好，先记下你的选择");
  expect(setting("theme", "light")).toContain("确认后马上生效");
  expect(setting("accent", "blue")).toContain("确认后马上生效");
});

describe("只带路的卡片", () => {
  it("跳转卡写去哪里，打开面板的说明由用户保存", () => {
    const html = renderToStaticMarkup(<JumpCard draft={{ kind: "link", draft_id: "n", url: "aiolist://new/todo", label: "新建待办" }} now={now} onFollow={noop} />);
    expect(html).toMatch(/新建待办.*打开面板 · 填好后由你保存/);
    button(html, "前往");
  });

  it("代办不了卡写原因和去处", () => {
    const html = renderToStaticMarkup(<BlockedCard draft={{ kind: "blocked", draft_id: "n", reason: "我看不到密钥。", url: "aiolist://settings/model", label: "模型服务" }} onFollow={noop} />);
    expect(html).toMatch(/这件事要你自己来.*我看不到密钥。/);
    button(html, "带我去 · 模型服务");
  });
});

describe("结果卡", () => {
  const result: ResultCard = { result_id: "r", action: "todo.search", title: "搜索「体检」", rows: [], more: 0, url: null };
  const view = (over: Partial<ResultCard>) => renderToStaticMarkup(<ResultView results={[{ ...result, ...over }]} now={now} onFollow={noop} />);

  it("搜索结果有地址的能点，没有的只是文字，列不下写还有几条", () => {
    const html = view({ rows: [{ title: "去体检", text: "周六上午", url: "aiolist://todo/1" }, { title: "旧的", text: null, url: null }], more: 3 });
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toMatch(/去体检.*周六上午.*旧的.*还有 .*3.* 条没列出来/);
    expect(html).not.toContain("去看看");
  });

  it("日期换成平常的说法，一条也没有时说没有找到", () => {
    expect(view({ title: "2026-12-29 安排", rows: [{ title: "开会", text: "2026-12-30 15:00 至 2026-12-30 16:00", url: null }] }))
      .toMatch(/>今天安排<.*明天 15:00–16:00/);
    expect(view({})).toContain("没有找到");
  });

  it("上面已经有一句话说明时，单张搜索结果不写标题", () => {
    const html = renderToStaticMarkup(<ResultView titled={false} results={[{ ...result, rows: [{ title: "去体检", text: null, url: null }] }]} now={now} onFollow={noop} />);
    expect(html).toContain('aria-label="搜索「体检」"');
    expect(html).not.toContain(">搜索「体检」<");
  });

  it("统计有大数字时，前三行排成一行，其余照常列", () => {
    const row = (title: string, text: string) => ({ title, text, url: null });
    const html = view({ headline: { value: "12", unit: "件已完成" }, rows: [row("按时", "10 件"), row("延期", "2 件"), row("最忙", "周三"), row("学习", "5 件")], url: "aiolist://stats" });
    expect(html).toMatch(/去看看.*>12<.*件已完成.*按时.*最忙.*as-panel.*学习/);
    expect(view({ rows: [row("按时", "10 件")] })).toContain("as-panel");
  });

  const group = (...results: Partial<ResultCard>[]) => renderToStaticMarkup(
    <ResultView titled={false} results={results.map((over, i) => ({ ...result, result_id: String(i), ...over }))} now={now} onFollow={noop} />
  );

  it("几条同类结果合在一张卡里：一个组标题，每段有小标题、入口和没列出的条数，不再垫灰底", () => {
    const html = group(
      { title: "今天的待办", rows: [{ title: "去体检", text: "周六上午", url: "aiolist://todo/1" }], more: 3, url: "aiolist://todo" },
      { title: "搜索「牛奶」" },
      { title: "2026-12-30 安排", rows: [{ title: "开会", text: null, url: null }] },
    );
    expect(html.match(/as-soft-glass/g)).toHaveLength(1);
    expect(html.match(/data-fold-item/g)).toHaveLength(3);
    expect(html).not.toContain("as-panel");
    expect(html).toMatch(/>查了 3 项<.*>今天的待办<.*去看看.*去体检.*周六上午.*还有 .*3.* 条没列出来.*>搜索「牛奶」<.*没有找到.*>明天安排<.*开会/);
    // 「去看看」和能点的那一行
    expect(html.match(/<button/g)).toHaveLength(2);
  });

  it("统计合在一张卡里时各有各的大数字；只有一条时没有组标题", () => {
    const html = group(
      { title: "本周", headline: { value: "12", unit: "件已完成" } },
      { title: "上周", headline: { value: "9", unit: "件已完成" } },
    );
    expect(html).toMatch(/>查了 2 项统计<.*>本周<.*>12<.*>上周<.*>9</);
    expect(group({ title: "本周", headline: { value: "12", unit: "件已完成" } })).not.toContain("查了");
  });

  it("只有一条结果时按行数算藏起来的项数", () => {
    const rows = ["甲", "乙", "丙"].map((title) => ({ title, text: null, url: null }));
    expect(view({ rows }).match(/data-fold-item/g)).toHaveLength(3);
  });
});

function history(sessions: SessionSummary[] | null, current: string | null = null) {
  return renderToStaticMarkup(
    <History sessions={sessions} current={current} now={now} onPick={noop} onNew={noop} />
  );
}

function session(title: string, day: number, hour: number): SessionSummary {
  return {
    title,
    session_id: title,
    updated_at: new Date(2026, 11, day, hour, 5).toISOString(),
    tags: [{ tone: "result", label: "待办 2" }, { tone: "status", label: "等你确认" }],
  };
}

describe("以前的会话", () => {
  it("加载时只显示底部标题和新会话，加载为空后才显示空态", () => {
    const loading = history(null);
    expect(loading).toMatch(/以前的会话.*新会话/);
    expect(loading).not.toContain("还没有会话");
    expect(loading).not.toContain("as-scroll");
    expect(history([])).toMatch(/还没有会话.*以前的会话.*新会话/);
  });

  it("旧会话在上，当前行用正在聊替换时间，底部标题在列表外", () => {
    const html = history([
      session("开题报告", 29, 19), session("复习安排", 20, 9),
      session("例会", 28, 10), session("采购", 29, 11),
    ], "开题报告");
    expect(html).toMatch(/更早.*复习安排.*12月20日.*昨天.*例会.*10:05.*今天.*采购.*11:05.*开题报告.*正在聊.*以前的会话/);
    expect(html).not.toContain("19:05");
    expect(html).toMatch(/待办 2.*等你确认/);
    expect(html.match(/<button\b/g)).toHaveLength(5);
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("as-glass");
    expect(html.match(/--i:\d+/g)).toEqual(["--i:3", "--i:2", "--i:1", "--i:0"]);
  });

  it("长列表只让末尾九行浮现，最多延迟到第 8 档", () => {
    const html = history(Array.from({ length: 10 }, (_, i) => session(String(i), 29, i)));
    expect(html.match(/as-rise/g)).toHaveLength(9);
    expect(html.match(/--i:8/g)).toHaveLength(2);
    expect(html).not.toContain("--i:9");
  });
});
