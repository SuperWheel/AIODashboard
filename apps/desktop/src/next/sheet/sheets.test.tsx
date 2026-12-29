import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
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
      <TodoSheet {...base} {...sheet} tags={SAMPLE_TAGS} onDelete={noop} onSwitchType={noop} {...extra} />
    ) : (
      <DaySheet {...base} {...sheet} onSwitchType={noop} {...extra} />
    ),
  );
}
const EVENT = {
  title: "和导师开会",
  schedule: {
    start: { day: "2026-12-27", time: "15:00", period: null },
    end: { day: "2026-12-27", time: "16:00" },
    all_day: false,
  },
};
const saveDisabled = (html: string) => /<button[^>]*aria-label="保存"[^>]* disabled=""/.test(html);

describe("待办和日程面板", () => {
  it("没有标题不能保存", () => {
    expect(saveDisabled(board("GlassTodoNew"))).toBe(true);
    expect(saveDisabled(board("GlassTodoNew", { initial: { title: "   " } }))).toBe(true);
    expect(saveDisabled(board("GlassTodoNewDate"))).toBe(false);
    expect(saveDisabled(board("GlassTodoNewDate", { saving: true }))).toBe(true);
  });
  it("三处入口只差标题、类型和删除", () => {
    const [fresh, edit, event] = ["GlassTodoNew", "GlassTodoEdit", "GlassEventNew"].map((n) => board(n));
    expect([fresh, edit, event].map((h) => /<h2[^>]*>([^<]*)/.exec(h)![1])).toEqual(["新建待办", "编辑待办", "新建日程"]);
    expect([fresh, edit, event].map((h) => h.includes('role="tablist"'))).toEqual([false, false, true]);
    expect([fresh, edit, event].map((h) => h.includes("删除待办"))).toEqual([false, true, false]);
  });
  it("日程预填传入的那天，提醒默认开始时", () => {
    const html = board("GlassEventNew");
    expect(html).toContain("开始日期：12月27日 周日");
    expect(html).toContain("开始时间：15:00");
    expect(html).toContain("结束时间：16:00");
    expect(html).toContain("开始时</span>");
  });
  it("结束早于开始时说明原因并且不能保存", () => {
    const html = board("GlassTodoNew", {
      initial: {
        title: "开会",
        schedule: {
          start: { day: "2026-12-27", time: "15:00", period: null },
          end: { day: "2026-12-27", time: "14:00" },
          all_day: false,
        },
      },
    });
    expect(html).toContain("结束要晚于开始");
    expect(saveDisabled(html)).toBe(true);
  });
  it("预填了重复但没有日期的，开始是今天", () => {
    const html = board("GlassTodoNew", { initial: { title: "跑步", repeat: daily } });
    expect(html).toContain("开始日期：今天");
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
    const html = board("GlassTodoNew", {
      initial: {
        title: "值夜班",
        repeat: daily,
        schedule: {
          start: { day: "2026-12-27", time: "23:00", period: null },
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
    board("GlassTodoNewDate", { initial: { ...EVENT, repeat: { unit: "weekly", interval: 1, weekdays } } });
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

it("CreateSheet 按类型打开对应的表单，关着时什么都不画", () => {
  const create = (extra: object) =>
    renderToStaticMarkup(
      <CreateSheet tags={[]} onClose={noop} onSaveTodo={noop} onSaveDay={noop} now={SAMPLE_NOW} {...extra} />,
    );
  expect(create({})).toContain("新建日程");
  expect(create({ kind: "countdown", initial: { title: "答辩", notes: "", day: "2027-03-15" } })).toContain("2027/03/15");
  expect(create({ open: false })).toBe("");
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
  expect(html.match(/role="tab"/g)).toHaveLength(4);
});

it("展开选择器、日期清除和附件列表保留操作入口", () => {
  const time = board("GlassEventTime");
  expect(time).toContain("mo-collapse");
  expect(time).toContain("mo-switch");
  expect(time).toMatch(/mo-presence[^>]*><button[^>]*aria-label="清空开始"/);
  expect(time.match(/role="spinbutton"/g)).toHaveLength(2);
  expect(board("GlassTodoNew")).not.toContain("清空开始");
  const images = board("GlassTodoEdit", { initialPanel: "image" });
  expect(images.match(/aria-label="删除图片：/g)).toHaveLength(2);
  expect(images).toContain('aria-label="再加图片"');
  const links = board("GlassTodoEdit", { initialPanel: "link" });
  expect(links).toContain('aria-label="删除链接：第 6 章讲义"');
  expect(links).toContain('aria-label="链接地址"');
  expect(board("GlassTodoNewDate")).toContain('aria-label="删除子任务：带上开题报告初稿"');
});
