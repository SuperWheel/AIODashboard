import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { dueAt } from "../model/schedule";
import { CreateSheet } from "./CreateSheet";
import { DaySheet } from "./DaySheet";
import { SAMPLE_BOARDS, SAMPLE_NOW, SAMPLE_TAGS } from "./samples";
import { TodoSheet } from "./TodoSheet";
import type { RepeatRule } from "./types";

// 静态渲染不执行浏览器布局副作用。
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const noop = () => {};
const daily: RepeatRule = { unit: "daily", interval: 1, weekdays: [] };
const base = { onSave: noop, onClose: noop, now: SAMPLE_NOW };

function board(name: string, extra: object = {}) {
  const { sheet } = SAMPLE_BOARDS[name];
  return renderToStaticMarkup(
    sheet.form === "todo" ? (
      <TodoSheet {...base} {...sheet} tags={SAMPLE_TAGS} onDelete={noop} {...extra} />
    ) : (
      <DaySheet {...base} {...sheet} onSwitchType={noop} {...extra} />
    ),
  );
}
const EVENT = {
  kind: "event",
  title: "和导师开会",
  schedule: {
    start: { day: "2026-12-27", time: "15:00" },
    end: { day: "2026-12-27", time: "16:00" },
    all_day: false,
  },
};
const saveDisabled = (html: string) => /<button[^>]*aria-label="保存"[^>]* disabled=""/.test(html);

const labels = (html: string) => {
  const text = html.replace(/<[^>]+>/g, "|");
  return ["全天", "开始", "结束", "到期", "颜色", "重复", "提醒", "地点", "添加子任务", "标签", "附件"].filter((name) =>
    text.includes(`|${name}|`) || html.includes(`aria-label="${name}"`));
};
const heading = (html: string) => /<h2[^>]*>([^<]*)/.exec(html)![1];
const chosen = (html: string) => /<input type="radio" name="[^"]*"[^>]*? checked=""[^>]*\/>([^<]*)/.exec(html)?.[1];
const cardWith = (text: string, html: string) =>
  html.split('rounded-[22px] bg-white').find((card) => card.includes(text)) ?? "";

describe("待办和日程面板", () => {
  it("没有标题不能保存", () => {
    expect(saveDisabled(board("GlassTodoNew"))).toBe(true);
    expect(saveDisabled(board("GlassTodoNew", { initial: { title: "   " } }))).toBe(true);
    expect(saveDisabled(board("GlassSplitTodoNew"))).toBe(false);
    expect(saveDisabled(board("GlassSplitTodoNew", { saving: true }))).toBe(true);
  });

  it("K2.1 待办：顶栏切换、到期、重复、提醒、地点、子任务、标签；没有全天、开始、结束", () => {
    const html = board("GlassSplitTodoNew");
    expect(labels(html)).toEqual(["到期", "重复", "提醒", "地点", "添加子任务", "标签", "附件"]);
    expect(html).toContain('role="radiogroup" aria-label="待办还是日程"');
    expect(chosen(html)).toBe("待办");
    expect(heading(html)).toBe("新建待办");
    expect(html).toContain("到期日期：12月28日 周一");
    expect(html).toContain("到期时间：15:00");
    expect(html).toContain('aria-label="清空到期"');
    expect(html).toContain("提前 15 分钟、1 天");
    expect(html).not.toMatch(/上午|下午|晚上/);
  });

  it("K2.2 日程：颜色、全天、开始、结束、重复、提醒、地点、标签；没有子任务、勾选框和清空按钮", () => {
    const html = board("GlassSplitEventNew");
    expect(labels(html)).toEqual(["全天", "开始", "结束", "颜色", "重复", "提醒", "地点", "标签", "附件"]);
    expect(chosen(html)).toBe("日程");
    expect(heading(html)).toBe("新建日程");
    expect(html).toContain("开始日期：12月28日 周一");
    expect(html).toContain("结束时间：16:00");
    expect(html).not.toContain("清空开始");
    expect(html).not.toContain("清空结束");
    // 标题前是取这条颜色的日历图标，不是方框
    const title = cardWith('aria-label="标题"', html);
    expect(title).toMatch(/style="color:#4C97D8"[^>]*><svg/);
    expect(title).not.toContain("--nx-box");
    expect(cardWith('aria-label="标题"', board("GlassSplitTodoNew"))).toContain("--nx-box");
  });

  it("全天的日程没有钟点", () => {
    const html = board("GlassSplitEventNew", { initial: { ...EVENT, schedule: {
      start: { day: "2026-12-28", time: null }, end: { day: "2026-12-30", time: null }, all_day: true,
    } } });
    expect(html).toMatch(/role="switch" aria-checked="true" aria-label="全天"/);
    expect(html).toContain("结束日期：12月30日 周三");
    expect(html).not.toContain("开始时间");
  });

  it("编辑时标题和删除按钮按类型写", () => {
    const names = (html: string) => [heading(html), /删除(?:待办|日程|子任务)(?=<)/.exec(html)?.[0]];
    expect(names(board("GlassTodoEdit"))).toEqual(["编辑待办", "删除待办"]);
    expect(names(board("GlassEventEdit"))).toEqual(["编辑日程", "删除日程"]);
    expect(names(board("GlassTodoEdit", { subtask: true }))).toEqual(["编辑子任务", "删除子任务"]);
    expect(names(board("GlassSplitTodoNew"))).toEqual(["新建待办", undefined]);
  });

  it("K2.4 没有到期时间：两枚没填的胶囊、没有叉，提醒不可点，重复照常", () => {
    const html = board("GlassSplitTodoNoDue");
    expect(html).toContain("到期日期：没填");
    expect(html).toContain("到期时间：没填");
    expect(html).not.toContain("清空到期");
    const row = (name: string) => new RegExp(`<button[^>]*>(?:(?!</button>).)*>${name}<(?:(?!</button>).)*</button>`).exec(html)![0];
    expect(row("提醒")).toMatch(/ disabled=""/);
    expect(row("提醒")).toContain("先填到期时间");
    expect(row("重复")).not.toMatch(/ disabled=""/);
    expect(row("重复")).toContain("不重复");
    expect(saveDisabled(html)).toBe(false);
  });

  it("C1 填了日期、没说提醒的，待办和日程都写「不提醒」，没有清空的叉", () => {
    const html = board("GlassTodoNew", { initial: { title: "交报告", schedule: dueAt("2026-12-28") } });
    expect(cardWith(">提醒<", html)).toContain(">不提醒<");
    expect(html).not.toContain("清空提醒");
    const event = board("GlassTodoNew", { initial: { kind: "event", title: "开会" } });
    expect(cardWith(">提醒<", event)).toContain(">不提醒<");
    expect(event).not.toContain("清空提醒");
    expect(html).toContain("到期时间：没填");
    expect(html).toContain('aria-label="清空到期"');
  });

  it("C3 C4 带着提醒打开的面板照填，有清空的叉；没有到期日期的没有", () => {
    const initial = { title: "交报告", schedule: dueAt("2026-12-28"), reminders: [15] };
    const html = board("GlassTodoNew", { initial });
    expect(cardWith(">提醒<", html)).toContain(">提前 15 分钟<");
    expect(html).toContain('aria-label="清空提醒"');
    expect(board("GlassTodoNew", { initial: { title: "交报告", reminders: [15] } })).not.toContain("清空提醒");
  });

  it("K2.5 编辑有子任务的待办，「日程」不可选并写明原因；子任务没有切换", () => {
    const html = board("GlassTodoEditChildren");
    expect(html).toMatch(/<input type="radio"[^>]*aria-disabled="true"[^>]*\/>日程<span class="sr-only">，先处理子任务，才能改成日程</);
    expect(board("GlassTodoEdit")).not.toContain("先处理子任务");
    expect(board("GlassTodoEdit", { subtask: true })).not.toContain("待办还是日程");
  });

  it("K2.5 新建待办填了子任务，「日程」同样不可选；日历的页签也是", () => {
    const reason = '<span class="sr-only">，先处理子任务，才能改成日程<';
    expect(board("GlassSplitTodoNew")).toMatch(new RegExp(`<input type="radio"[^>]*aria-disabled="true"[^>]*/>日程${reason}`));
    expect(board("GlassSplitTodoNoDue")).not.toContain("先处理子任务");
    const tabs = (children: { id: null; title: string }[]) =>
      board("GlassTodoNew", { onSwitchType: noop, initial: { title: "交报告", children } });
    expect(tabs([{ id: null, title: "核对" }])).toMatch(new RegExp(`<button[^>]*role="tab"[^>]*aria-disabled="true"[^>]*>日程${reason}`));
    expect(tabs([])).not.toContain("先处理子任务");
  });

  it("K2.7 颜色行：六个色点加色盘，默认湖蓝，选中的有标记", () => {
    const picked = (html: string) => [...html.matchAll(/aria-label="([^"]*)" aria-pressed="true"/g)].map((m) => m[1]);
    const html = cardWith(">颜色<", board("GlassSplitEventNew"));
    expect(html.match(/aria-label="(?:暖金|玫红|藤紫|湖蓝|青玉|石墨|色盘：自己调颜色)"/g)).toHaveLength(7);
    expect(picked(html)).toEqual(["湖蓝"]);
    const color = (value: string) => picked(cardWith(">颜色<", board("GlassSplitEventNew", { initial: { ...EVENT, color: value } })));
    expect(color("#087F5B")).toEqual(["青玉"]);
    expect(color("#E08A5B")).toEqual(["色盘：自己调颜色"]);
    expect(board("GlassSplitEventNew", { initialPanel: "color" })).toContain('aria-label="色值"');
  });

  it("结束早于开始时说明原因并且不能保存", () => {
    const html = board("GlassSplitEventNew", {
      initial: {
        title: "开会",
        schedule: {
          start: { day: "2026-12-27", time: "15:00" },
          end: { day: "2026-12-27", time: "14:00" },
          all_day: false,
        },
      },
    });
    expect(html).toContain("结束要晚于开始");
    expect(saveDisabled(html)).toBe(true);
  });
  it("预填了重复但没有日期的，到期是今天", () => {
    const html = board("GlassTodoNew", { initial: { title: "跑步", repeat: daily } });
    expect(html).toContain("到期日期：今天");
    expect(saveDisabled(html)).toBe(false);
  });
  it("可以藏起提醒", () => {
    const html = board("GlassTodoNew", { hideRemind: true });
    expect(html).not.toContain("提醒");
    expect(html).toContain("地点");
  });
  it("子任务没有自己的子任务，也不能设重复", () => {
    const html = board("GlassTodoEdit", { subtask: true });
    expect(html).not.toContain("添加子任务");
    expect(html).not.toContain("重复");
  });
  it("一次比间隔长时说明原因并且不能保存", () => {
    const html = board("GlassSplitEventNew", {
      initial: {
        title: "值夜班",
        repeat: daily,
        schedule: {
          start: { day: "2026-12-27", time: "23:00" },
          end: { day: "2026-12-28", time: "07:00" },
          all_day: false,
        },
      },
    });
    expect(html).toContain("每天重复的安排不能跨到第二天");
    expect(saveDisabled(html)).toBe(true);
  });
});

it("开始日期不在选中的周几里，「重复」下面写第一次是哪天", () => {
  const weekly = (weekdays: number[]) =>
    board("GlassSplitEventNew", { initial: { ...EVENT, repeat: { unit: "weekly", interval: 1, weekdays } } });
  expect(weekly([1, 2, 3, 4, 5])).toContain("第一次是 12月28日 周一");
  expect(weekly([])).not.toContain("第一次是");
});

describe("特殊日面板", () => {
  it("标题随类型变，写出还有几天", () => {
    expect(board("GlassEventBirthday")).toContain("新建生日");
    expect(board("GlassEventAnniv")).toContain("新建纪念日");
    expect(board("GlassEventCountdown").replace(/<[^>]+>/g, "")).toContain("还有 79 天");
    expect(board("GlassEventAnniv").replace(/<[^>]+>/g, "")).toContain("已经 1095 天");
  });
  it("自己调的颜色算色盘选中", () => {
    expect(board("GlassEventColor")).toMatch(/aria-label="色盘：自己调颜色" aria-pressed="true"/);
    expect(board("GlassEventAnniv")).toMatch(/aria-label="玫红" aria-pressed="true"/);
  });
});

describe("K2.6 日历的「+」", () => {
  const create = (extra: object = {}) =>
    renderToStaticMarkup(
      <CreateSheet tags={[]} onClose={noop} onSaveTodo={noop} onSaveDay={noop} now={SAMPLE_NOW} {...extra} />,
    );
  const tabs = (html: string) => [...html.matchAll(/role="tab" aria-selected="(true|false)"[^>]*>([^<]*)/g)].map((m) => [m[2], m[1] === "true"]);

  it("叉、标题、勾，下面一行五个页签，默认日程，从选中的那天开始", () => {
    const html = create({ presetDate: "2026-12-28" });
    expect(html).toMatch(/aria-label="关闭".*<h2[^>]*>新建日程<\/h2>.*aria-label="保存".*role="tablist"/);
    expect(tabs(html)).toEqual([["待办", false], ["日程", true], ["生日", false], ["纪念日", false], ["倒数日", false]]);
    expect(html).toContain("开始日期：12月28日 周一");
    expect(html).not.toContain("待办还是日程");
  });
  it("待办页的「+」是顶栏分段，没有这一行页签", () => {
    expect(board("GlassTodoNew")).not.toContain('role="tablist"');
  });
  it("按类型打开对应的表单，关着时什么都不画", () => {
    const todo = create({ kind: "todo", presetDate: "2026-12-28" });
    expect(heading(todo)).toBe("新建待办");
    expect(todo).toContain("到期日期：12月28日 周一");
    expect(create({ kind: "countdown", initial: { title: "答辩", notes: "", day: "2027-03-15" } })).toContain("2027/03/15");
    expect(create({ open: false })).toBe("");
  });
});

it("三种面板共用一层底部弹层，关闭后没有可操作的控件", () => {
  for (const name of ["GlassTodoEdit", "GlassEventBirthday"]) {
    const html = board(name);
    expect(html.match(/role="dialog"/g)).toHaveLength(1);
    expect(html).toContain("z-index:45");
    expect(html).toContain("mo-sheet-scrim");
    expect(html).toContain("mo-sheet nxs-panel");
    expect(board(name, { open: false })).toBe("");
  }
  const html = renderToStaticMarkup(
    <CreateSheet {...base} tags={[]} onSaveTodo={noop} onSaveDay={noop} kind="anniversary" />,
  );
  expect(html.match(/role="dialog"/g)).toHaveLength(1);
  expect(html).toContain("mo-swap-layer");
  expect(html).toContain('aria-label="新建纪念日"');
  expect(html.match(/role="tab"/g)).toHaveLength(5);
});

it("展开选择器和附件列表保留操作入口", () => {
  const time = board("GlassEventTime");
  expect(time).toContain("mo-collapse");
  expect(time).toContain("mo-switch");
  expect(time.match(/role="spinbutton"/g)).toHaveLength(2);
  expect(board("GlassSplitTodoNew", { initialPanel: "dueTime" }).match(/role="spinbutton"/g)).toHaveLength(2);
  expect(board("GlassSplitTodoNew", { initialPanel: "dueDay" })).toContain('aria-label="12月28日 周一" aria-pressed="true"');
  const images = board("GlassTodoEdit", { initialPanel: "image" });
  expect(images.match(/aria-label="删除图片：/g)).toHaveLength(2);
  expect(images).toContain('aria-label="再加图片"');
  const links = board("GlassTodoEdit", { initialPanel: "link" });
  expect(links).toContain('aria-label="删除链接：第 6 章讲义"');
  expect(links).toContain('aria-label="链接地址"');
  expect(board("GlassSplitTodoNew")).toContain('aria-label="删除子任务：核对参考文献格式"');
});
