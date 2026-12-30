import { Children, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AlarmInfo } from "../system/alarm";
import { dueAt } from "../model/schedule";
import { AddButton, ChipGrid, Drawer, DrawerContent, DrawerLabel, ExpandRow, Segments, Stepper } from "./Drawer";
import type { RemindUnit } from "./remind";
import { RemindForm, RemindRow, type RemindFormProps } from "./RemindDrawer";
import type { Schedule } from "./types";
import { ClearButton, Switch, ValueRow } from "./ui";

// 和 drawer.test.tsx 同一个办法：测试保管 state，把组件当函数反复调用，就能点里面的控件。
const hooks = vi.hoisted(() => ({ cells: null as unknown[] | null, at: 0 }));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useLayoutEffect: react.useEffect,
    useEffect: (...args: Parameters<typeof react.useEffect>) => { if (!hooks.cells) react.useEffect(...args); },
    useRef: (initial: unknown) => {
      const { cells } = hooks;
      return cells ? (cells[hooks.at++] ??= { current: initial }) : react.useRef(initial);
    },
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
    expect(text).toMatch(/到期前多久提醒.*全部取消/);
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

describe("C4 提醒行的叉", () => {
  const info = { kind: "todo" as const, supported: true, connected: true, item: null, notify: "granted" as const, exact: true };
  const row = (props: Partial<ComponentProps<typeof RemindRow>>) => (
    { value: [15], schedule: report, onChange: () => {}, ...props }
  );
  const html = (props: Partial<ComponentProps<typeof RemindRow>>) => renderToStaticMarkup(<RemindRow {...row(props)} />);

  it("有提醒才有；没选、没有到期日期时都没有", () => {
    expect(html({})).toContain('aria-label="清空提醒"');
    expect(html({ value: [] })).not.toContain("清空提醒");
    expect(html({ disabled: true })).not.toContain("清空提醒");
  });

  it("清空以后不再提示「现在不会提醒」", () => {
    const blocked = { ...info, notify: "blocked" as const, item: { reminded_by: "none" } } as unknown as AlarmInfo;
    const props = { alarm: { on: false, saved: false, info: blocked }, coming: true };
    expect(html(props)).toContain("不会提醒");
    expect(html({ ...props, value: [] })).not.toContain("不会提醒");
  });

  it("不在行按钮里面；代替箭头的位置，箭头还占着地方", () => {
    const [button] = /<button[^>]*aria-haspopup.*?<\/button>/.exec(html({}))!;
    expect(button).not.toContain("清空提醒");
    const size = (text: string) => /<button[^>]*aria-haspopup[^>]*class="([^"]*)"/.exec(text)![1];
    expect(size(html({}))).toBe(size(html({ value: [] })));
    const arrow = (text: string) => text.match(/<svg[^>]*width="18"/g)?.length;
    expect(arrow(html({}))).toBe(1);
    expect(arrow(html({ value: [] }))).toBe(1);
  });

  it("点了清空提醒、闹钟一起关，焦点回到提醒这一行，不打开抽屉", () => {
    const calls: unknown[] = [];
    const cells: unknown[] = [];
    const draw = () => {
      hooks.cells = cells;
      hooks.at = 0;
      const tree = RemindRow(row({
        alarm: { on: true, saved: true, info }, onChange: (...args) => { calls.push(args); },
      }));
      hooks.cells = null;
      return elements(tree);
    };
    const find = (type: unknown) => draw().find((el) => el.type === type)!;
    const box = draw().find((el) => "ref" in el && el.ref) as unknown as { ref: { current: unknown } };
    box.ref.current = { querySelector: (what: string) => ({ focus: () => calls.push(`focus ${what}`) }) };
    find(ClearButton).props.onClick();
    expect(calls).toEqual(["focus button", [[], false]]);
    expect(find(ValueRow).props.open).toBe(false);
    expect(find(Drawer).props.open).toBe(false);
  });
});

describe("C5 全部取消", () => {
  const html = (value: number[]) => renderToStaticMarkup(
    <Drawer open title="提醒" onClose={() => {}}>
      <RemindForm value={value} schedule={report} onChange={() => {}} />
    </Drawer>,
  );

  it("一个没选时写「可以多选」，选了换成按钮", () => {
    expect(html([])).toContain("可以多选");
    expect(html([])).not.toContain("全部取消");
    expect(html([15])).not.toContain("可以多选");
    expect(html([15])).toMatch(/<button[^>]*min-h-\[44px\][^>]*>全部取消</);
  });

  it("清掉预设和自定义，说明写「不提醒」；点勾才写回", () => {
    const form = drive([15, 95]);
    form.label().action!.onClick();
    expect(form.grid().value).toEqual([]);
    expect(form.extra()).toEqual([]);
    expect(form.note()).toBe("不提醒");
    expect(form.label()).toMatchObject({ hint: "可以多选", action: undefined });
    // 点叉、背景、返回键都不经过 onConfirm
    expect(form.onChange).not.toHaveBeenCalled();
    expect(form.confirm()).toEqual([]);
    expect(form.onChange).toHaveBeenCalledExactlyOnceWith([], false);
  });

  it("清空后闹钟开关变灰，点勾一起关掉", () => {
    const info = { kind: "todo" as const, supported: true, connected: true, item: null, notify: "granted" as const, exact: true };
    const form = drive([15], report, { on: true, saved: true, info });
    form.label().action!.onClick();
    expect(form.ring()).toMatchObject({ checked: false, disabled: true });
    form.confirm();
    expect(form.onChange).toHaveBeenCalledExactlyOnceWith([], false);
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
