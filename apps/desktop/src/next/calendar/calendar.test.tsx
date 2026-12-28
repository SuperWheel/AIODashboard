import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { KindIcon } from "../days/icons";
import { daysOn } from "../days/schedule";
import DayCell from "./DayCell";
import { DayList, UpcomingList } from "./DayList";
import { CLIP_BLEED, fullGrid } from "./layout";
import type { CalendarDay } from "./types";

// 静态渲染只核对结构，不执行浏览器布局副作用。
vi.mock("react", async importOriginal => {
  const react = await importOriginal<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const noop = () => {};
const day = "2026-12-27";
const today = "2026-12-26";
const specials = daysOn([{
  id: "anniversary", name: "在一起", kind: "anniversary", date: "2023-12-27",
  repeat: "yearly", note: null, color: "#C4588F", reminders: [],
}], day, today);
const info: CalendarDay = {
  day, total: 4, open: 3,
  entries: [
    { id: "1", label: "和导师开会", kind: "timed" },
    { id: "2", label: "改完开题报告", kind: "open" },
    { id: "3", label: "给奶奶打电话", kind: "late" },
    { id: "4", label: "整理衣柜", kind: "done" },
  ],
};
const cell = { day, info, specials, inMonth: true, isToday: false, lineWidth: 41, onPick: noop };

it("月历按条数上色，未完成和特殊日各有标记，选中今天保留描边", () => {
  const compact = renderToStaticMarkup(<DayCell {...cell} selected={false} />);
  expect(compact).toContain("cal-lv-4");
  expect(compact).toContain("background:var(--nx-ink)");
  expect(compact).toContain("background:#C4588F");
  expect(compact).toContain('data-press="icon"');
  expect(compact).not.toContain("和导师开会");
  const selected = renderToStaticMarkup(<DayCell {...cell} isToday selected />);
  expect(selected).toContain('aria-current="date"');
  expect(selected).toContain('aria-pressed="true"');
  expect(selected).toContain("outline:2px solid var(--aci)");
  expect(selected).toContain("cal-jade");
});

it("单周时标出别的周，整月展开的格子不裁投影", () => {
  expect(renderToStaticMarkup(<DayCell {...cell} selected={false} offWeek />)).toContain("data-off-week");
  expect(renderToStaticMarkup(<DayCell {...cell} selected={false} offWeek={false} />)).not.toContain("data-off-week");
  expect(renderToStaticMarkup(<DayCell {...cell} selected fullRow={114} />)).not.toContain("overflow-hidden");
});

it("今天的描边在首列和末列都落在裁切余量里", () => {
  const html = renderToStaticMarkup(<DayCell {...cell} isToday selected={false} />);
  const box = Number(/size-\[(\d+)px\]/.exec(html)![1]);
  const [, line, offset] = /outline:(\d+)px[^;]*;outline-offset:(\d+)px/.exec(html)!.map(Number);
  const ring = box + 2 * (line + offset);
  expect(ring).toBe(46);
  // 页边 22×2、卡片边框和内边距 9×2、列间 2×6
  for (const width of [320, 360, 393, 430]) {
    const column = (width - 44 - 18 - 12) / 7;
    expect((ring - column) / 2, `屏宽 ${width}`).toBeLessThanOrEqual(CLIP_BLEED);
  }
});

it("整月展开先列特殊日，五行和六行月份各自留出剩余条数", () => {
  const render = (rows: number) => renderToStaticMarkup(
    <DayCell {...cell} selected fullRow={fullGrid(rows, 638).row} />,
  );
  const five = render(5);
  expect(five).toMatch(/cal-line-special.*>在一起<.*cal-line-timed.*>和导师开会<.*cal-line-open.*>改完开题报告<.*>\+2</);
  const six = render(6);
  expect(six).not.toContain("改完开题报告");
  expect(six).toContain(">+3<");
});

it("色块保持完整，只有超长的文字渐隐", () => {
  const html = renderToStaticMarkup(<DayCell {...cell} selected={false} fullRow={114} />);
  expect(html).not.toMatch(/cal-line cal-line-\w+[^"]*cal-line-fade/);
  expect(html).toMatch(/class="cal-line cal-line-open"[^>]*><span class="cal-line-text cal-line-fade">改完开题报告</);
});

it("特殊日的色块前面是主题色的类型图标，普通条目没有", () => {
  const render = (kind: "birthday" | "anniversary" | "countdown", name: string) => renderToStaticMarkup(
    <DayCell {...cell} selected={false} fullRow={114}
      specials={specials.map(view => ({ ...view, day: { ...view.day, kind, name } }))} />,
  );
  for (const kind of ["birthday", "anniversary", "countdown"] as const) {
    const html = render(kind, "妈妈生日");
    const icon = renderToStaticMarkup(<KindIcon kind={kind} size={10} />);
    expect(html).toContain(`style="color:#C4588F">${icon}</span><span class="cal-line-text cal-line-fade">妈妈生日`);
    expect(html.match(/<svg/g)).toHaveLength(1);
  }
  expect(render("anniversary", "在一起")).toMatch(/cal-line-text ?">在一起/);
});

it("特殊日独占一行且不能左滑，接下来有特殊日时保留区块", () => {
  const actions = {
    onToggleDone: noop, onOpenDetail: noop, onOpenSpecial: noop, swipeOpenId: null,
    swipe: { onOpenChange: noop, onRequestDelete: noop },
  };
  const props = { today, specials, actions };
  const html = renderToStaticMarkup(
    <DayList {...props} day={day} direction={1} state={{ plan: { day, tasks: [] }, failed: false }}
      onRetry={noop} onAdd={noop} />,
  );
  expect(html).toContain("mo-swap-layer nx-glass");
  expect(html.match(/mo-flip-item/g)).toHaveLength(2);
  expect(html).toMatch(/<button[^>]*data-press="row"[^>]*nx-day-row/);
  expect(html).not.toContain("mo-swipe");
  expect(html).toContain("添加到这一天");
  expect(renderToStaticMarkup(<UpcomingList {...props} tasks={[]} />)).toContain("接下来");
  expect(renderToStaticMarkup(<UpcomingList {...props} tasks={null} />)).toBe("");
  expect(renderToStaticMarkup(<UpcomingList {...props} tasks={[]} specials={[]} />)).toBe("");
});
