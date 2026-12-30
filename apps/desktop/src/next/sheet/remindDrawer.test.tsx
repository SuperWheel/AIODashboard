import { Children, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dueAt } from "../model/schedule";
import { AddButton, ChipGrid, Drawer, DrawerContent, DrawerLabel, ExpandRow, Segments, Stepper } from "./Drawer";
import type { RemindUnit } from "./remind";
import { RemindForm, RemindRow, type RemindFormProps } from "./RemindDrawer";
import type { Schedule } from "./types";
import { Switch } from "./ui";

// 和 drawer.test.tsx 同一个办法：测试保管 state，把组件当函数反复调用，就能点里面的控件。
const hooks = vi.hoisted(() => ({ cells: null as unknown[] | null, at: 0 }));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useLayoutEffect: react.useEffect,
    useId: () => (hooks.cells ? "id" : react.useId()),
    useState: (initial: unknown) => {
      const { cells } = hooks;
      if (!cells) return react.useState(initial);
      const i = hooks.at++;
      if (!(i in cells)) cells[i] = initial;
      return [cells[i], (next: unknown) => { cells[i] = next; }];
    },
  };
});
afterEach(() => { hooks.cells = null; });

function elements(node: ReactNode): ReactElement[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<{ children?: ReactNode }>(child) ? [child, ...elements(child.props.children)] : []);
}

const report = dueAt("2026-12-28", "15:00");
const meeting: Schedule = {
  start: { day: "2026-12-28", time: "15:00" }, end: { day: "2026-12-28", time: "16:00" }, all_day: false,
};

function drive(value: number[], schedule = report, alarm?: RemindFormProps["alarm"]) {
  const cells: unknown[] = [];
  const onChange = vi.fn();
  function all<P>(type: (props: P) => ReactNode): P[] {
    hooks.cells = cells;
    hooks.at = 0;
    const tree = RemindForm({ value, schedule, alarm, onChange });
    hooks.cells = null;
    return elements(tree).filter((el) => el.type === type).map((el) => el.props as P);
  }
  type Grid = Extract<ComponentProps<typeof ChipGrid<number>>, { multiple: true }>;
  const grid = () => all<ComponentProps<typeof ChipGrid<number>>>(ChipGrid)[0] as Grid;
  return {
    onChange,
    grid,
    texts: () => grid().options.map((o) => o.text),
    extra: () => grid().options.slice(8).map(({ text, removable }) => [text, removable]),
    disabled: () => grid().options.filter((o) => o.disabled).map((o) => o.text),
    tap: (minutes: number) => {
      const { value: on, onChange: change } = grid();
      change(on.includes(minutes) ? on.filter((m) => m !== minutes) : [...on, minutes], minutes);
    },
    label: () => all(DrawerLabel)[0],
    custom: () => all(ExpandRow)[0],
    step: (by: 1 | -1) => all(Stepper)[0].onStep(by),
    unit: (unit: RemindUnit) => all<ComponentProps<typeof Segments<RemindUnit>>>(Segments)[0].onChange(unit),
    plus: () => all(AddButton)[0],
    note: () => all(DrawerContent)[0].note,
    ring: () => all(Switch)[0],
    confirm: () => {
      all(DrawerContent)[0].onConfirm();
      return onChange.mock.lastCall?.[0] as number[] | undefined;
    },
  };
}

describe("K3.1 提醒抽屉的结构", () => {
  const html = (value: number[], schedule = report) => renderToStaticMarkup(
    <Drawer open title="提醒" onClose={() => {}}>
      <RemindForm value={value} schedule={schedule} onChange={() => {}} />
    </Drawer>,
  );

  it("标题、8 枚预设多选、自定义一行、说明和确定", () => {
    const text = html([15, 1440]);
    expect(text).toMatch(/<h2[^>]*>提醒<\/h2>/);
    expect(text).toMatch(/到期前多久提醒.*可以多选/);
    expect(text.match(/type="checkbox"/g)).toHaveLength(8);
    expect([...text.matchAll(/checked=""[^>]*\/>([^<]*)/g)].map((m) => m[1])).toEqual(["15 分钟", "1 天"]);
    expect(text).toMatch(/aria-expanded="false"[^>]*>.*自定义.*自己填提前多久/);
    expect(text).toMatch(/role="status"[^>]*>12月27日 15:00、12月28日 14:45 提醒</);
    expect(text).toContain('aria-label="确定"');
    expect(text).toContain('aria-label="取消"');
    expect(text).not.toContain("不提醒");
  });

  it("展开自定义：数字、四个单位、加号；日程写「开始前」", () => {
    const form = drive([15], meeting);
    expect(form.label().children).toBe("开始前多久提醒");
    form.custom().onClick();
    expect(form.custom()).toMatchObject({ open: true, value: "12月26日 15:00" });
    form.unit("hour");
    form.step(1);
    expect(form.custom().value).toBe("12月28日 12:00");
    expect(form.plus()).toMatchObject({ label: "加上这个提醒", disabled: false });
  });

  it("面板里的一行：没有到期日期时不可点，写「先填到期时间」", () => {
    const row = (props: Partial<RemindFormProps & { disabled: boolean }>) => renderToStaticMarkup(
      <RemindRow value={[]} schedule={report} onChange={() => {}} {...props} />,
    );
    expect(row({ value: [0, 15] })).toMatch(/aria-haspopup="dialog".*准时、提前 15 分钟/);
    expect(row({ value: [] })).toContain("不提醒");
    const off = row({ disabled: true });
    expect(off).toMatch(/<button[^>]* disabled=""/);
    expect(off).toContain("先填到期时间");
    expect(off).not.toContain("不提醒");
  });
});

describe("K3.2 选、加、去掉", () => {
  it("点预设加上，再点去掉，确定才写回", () => {
    const form = drive([15]);
    form.tap(1440);
    form.tap(0);
    form.tap(15);
    expect(form.grid().value).toEqual([0, 1440]);
    expect(form.onChange).not.toHaveBeenCalled();
    expect(form.confirm()).toEqual([0, 1440]);
  });

  it("自定义加上的是一枚带叉的胶囊，排在预设后面，点叉去掉", () => {
    const form = drive([15, 1440]);
    form.custom().onClick();
    form.unit("hour");
    form.step(1);
    form.plus().onClick();
    expect(form.extra()).toEqual([["3 小时", true]]);
    expect(form.grid().value).toEqual([15, 180, 1440]);
    form.tap(180);
    expect(form.extra()).toEqual([]);
    expect(form.confirm()).toBeUndefined();
  });

  it("换算后和预设相同的直接点亮那枚预设；库里有的 95 分钟显示成带叉的胶囊", () => {
    const form = drive([95]);
    expect(form.extra()).toEqual([["95 分钟", true]]);
    form.custom().onClick();
    form.unit("hour");
    form.plus().onClick();
    expect(form.extra()).toEqual([["95 分钟", true]]);
    expect(form.grid().value).toEqual([95, 120]);
  });

  it("到 5 个后没选的变灰、加号不可用，写「最多 5 个」；去掉一个就恢复", () => {
    const form = drive([0, 5, 15, 30, 95]);
    form.custom().onClick();
    expect(form.disabled()).toEqual(["1 小时", "2 小时", "1 天", "1 周"]);
    expect(form.plus().disabled).toBe(true);
    expect(form.note()).toContain("最多 5 个");
    form.tap(1440);
    expect(form.grid().value).toHaveLength(5);
    form.tap(95);
    expect(form.disabled()).toEqual([]);
    expect(form.plus().disabled).toBe(false);
    expect(form.note()).not.toContain("最多 5 个");
  });

  it("超过 366 天的加不了", () => {
    const form = drive([0]);
    form.custom().onClick();
    form.unit("week");
    for (let i = 0; i < 51; i++) form.step(1);
    expect(form.plus().disabled).toBe(true);
    expect(form.custom().value).toBe("最多提前 366 天");
    form.step(-1);
    expect(form.plus().disabled).toBe(false);
  });

  it("没有改动时点确定也不写回；放弃就是不点确定，草稿不变", () => {
    const value = [15];
    const form = drive(value);
    form.tap(0);
    form.tap(0);
    form.confirm();
    expect(form.onChange).not.toHaveBeenCalled();
    expect(value).toEqual([15]);
  });
});

describe("K3.3 说明行", () => {
  it("按先后写出时刻，没选写「不提醒」，没有钟点按 09:00", () => {
    expect(drive([15, 180, 1440]).note()).toBe("12月27日 15:00、12月28日 12:00、14:45 提醒");
    const form = drive([0]);
    form.tap(0);
    expect(form.note()).toBe("不提醒");
    expect(form.confirm()).toEqual([]);
    expect(drive([0], dueAt("2026-12-28")).note()).toBe("12月28日 09:00 提醒");
    expect(drive([15], meeting).note()).toBe("12月28日 14:45 提醒");
  });
});

it("灰掉的胶囊点不了", () => {
  const text = renderToStaticMarkup(
    <ChipGrid multiple label="提前多久" columns={4} options={[{ value: 0, text: "准时", disabled: true }]} value={[]} onChange={() => {}} />,
  );
  expect(text).toMatch(/type="checkbox"[^>]* disabled=""/);
});

describe("闹钟提醒", () => {
  const info = { kind: "event" as const, supported: true, connected: true, item: null, notify: "granted" as const, exact: true };

  it("点「确定」才写回，和提醒一起交出去", () => {
    const form = drive([15], report, { on: false, saved: false, info });
    expect(form.ring()).toMatchObject({ label: "闹钟提醒", checked: false, disabled: false });
    form.ring().onChange(true);
    expect(form.ring().checked).toBe(true);
    expect(form.onChange).not.toHaveBeenCalled();
    form.confirm();
    expect(form.onChange).toHaveBeenCalledExactlyOnceWith([15], true);
  });

  it("提醒都去掉时开关变灰，也不会留着闹钟", () => {
    const form = drive([15], report, { on: true, saved: true, info });
    form.tap(15);
    expect(form.ring()).toMatchObject({ checked: false, disabled: true });
    form.confirm();
    expect(form.onChange).toHaveBeenCalledExactlyOnceWith([], false);
  });

  it("手机不支持时没有开关；生日等不传就整行没有", () => {
    const none = { ...info, supported: false };
    expect(drive([15], report, { on: true, saved: true, info: none }).ring()).toBeUndefined();
    expect(drive([15]).ring()).toBeUndefined();
  });

  it("编辑时没人提醒，写出来并能开启", () => {
    const item = { linked: false, origin: null, note: null, alarm: null, alarm_supported: true, reminded_by: "none" as const };
    const html = renderToStaticMarkup(
      <RemindRow value={[15]} schedule={report} coming onChange={() => {}} onEnable={() => {}}
        alarm={{ on: true, saved: true, info: { ...info, connected: false, item, notify: "denied" } }} />,
    );
    expect(html).toContain("现在不会提醒");
    expect(html).toMatch(/<button[^>]*>开启</);
    expect(html).toContain("提前 15 分钟、闹钟");
  });
});
