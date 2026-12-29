import { Children, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_REPEAT, type RepeatRule } from "../model/repeat";
import { ChipGrid, Drawer, DrawerContent, ExpandRow, RoundToggle, Segments, Stepper } from "./Drawer";
import { PRESETS, type RepeatPreset } from "./repeat";
import { RepeatForm, RepeatRow, type RepeatFormProps } from "./RepeatDrawer";
import { draftOf, EMPTY_SCHEDULE, type ScheduleDraft } from "./schedule";

// 没有浏览器环境。cells 不为空时由测试保管 state，把组件当函数反复调用，就能点里面的控件。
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

const today = "2026-12-26";
const sunday: ScheduleDraft = { ...draftOf(EMPTY_SCHEDULE), endDay: "2026-12-27" };
const rule = (unit: RepeatRule["unit"], interval = 1, weekdays: number[] = []): RepeatRule => ({ unit, interval, weekdays });

function drive(value: RepeatRule, extra: Partial<RepeatFormProps> = {}) {
  const cells: unknown[] = [];
  const onChange = vi.fn();
  function all<P>(type: (props: P) => ReactNode): P[] {
    hooks.cells = cells;
    hooks.at = 0;
    const tree = RepeatForm({ value, schedule: sunday, today, onChange, ...extra });
    hooks.cells = null;
    return elements(tree).filter((el) => el.type === type).map((el) => el.props as P);
  }
  const chips = () => all<ComponentProps<typeof ChipGrid<RepeatPreset>>>(ChipGrid)[0];
  return {
    onChange,
    note: () => all(DrawerContent)[0].note,
    warn: () => all(DrawerContent)[0].warn,
    chosen: () => chips().value,
    pick: (key: RepeatPreset) => (chips().onChange as (value: RepeatPreset) => void)(key),
    custom: () => all(ExpandRow)[0],
    unit: (unit: "daily" | "weekly" | "monthly" | "yearly") => all<ComponentProps<typeof Segments<typeof unit>>>(Segments)[0].onChange(unit),
    step: (by: 1 | -1) => all(Stepper)[0].onStep(by),
    days: () => all(RoundToggle),
    day: (n: number) => all(RoundToggle)[n - 1].onClick(),
    confirm: () => {
      all(DrawerContent)[0].onConfirm();
      return onChange.mock.lastCall?.[0] as RepeatRule | undefined;
    },
  };
}

describe("重复抽屉", () => {
  it.each(PRESETS)("预设 $key 点确定才写回", ({ key, rule: expected }) => {
    const form = drive(key === "none" ? rule("daily") : NO_REPEAT);
    form.pick(key);
    expect(form.chosen()).toBe(key);
    expect(form.onChange).not.toHaveBeenCalled();
    expect(form.confirm()).toEqual(expected);
  });

  it("没有改动时点确定也不写回，免得把面板标成改过", () => {
    const form = drive(rule("weekly", 2, [3, 7]));
    form.day(5);
    form.day(5);
    form.confirm();
    expect(form.onChange).not.toHaveBeenCalled();
  });

  it.each(["daily", "weekly", "monthly", "yearly"] as const)("自定义每 3 个 %s", (unit) => {
    const form = drive(rule(unit === "daily" ? "weekly" : "daily"));
    form.custom().onClick();
    form.unit(unit);
    form.step(1);
    form.step(1);
    expect(form.chosen()).toBeNull();
    expect(form.custom()).toMatchObject({ open: true, active: true });
    expect(form.confirm()).toEqual(rule(unit, 3));
  });

  it("从不重复展开自定义先定每周；再选不重复就收起", () => {
    const form = drive(NO_REPEAT);
    expect(form.custom()).toMatchObject({ open: false, active: false, value: "间隔、周几" });
    form.custom().onClick();
    expect(form.custom()).toMatchObject({ open: true, value: "每周" });
    expect(form.chosen()).toBe("weekly");
    form.pick("none");
    expect(form.custom().open).toBe(false);
    form.confirm();
    expect(form.onChange).not.toHaveBeenCalled();
  });

  it("自定义的规则一打开就展开，收起后仍写着规则", () => {
    const form = drive(rule("weekly", 2, [3, 7]));
    expect(form.custom()).toMatchObject({ open: true, active: true, value: "每 2 周 · 周三、周日" });
    form.custom().onClick();
    expect(form.custom()).toMatchObject({ open: false, active: true, value: "每 2 周 · 周三、周日" });
  });

  it("周几至少留一个，只剩到期那天的周几时记成空", () => {
    const form = drive(rule("weekly", 2));
    expect(form.days().map((d) => d.on)).toEqual([false, false, false, false, false, false, true]);
    expect(form.days()[6].locked).toBe(true);
    form.day(7);
    expect(form.days()[6].on).toBe(true);
    form.day(3);
    expect(form.days()[6].locked).toBe(false);
    expect(form.confirm()).toEqual(rule("weekly", 2, [3, 7]));
    form.day(7);
    expect(form.confirm()).toEqual(rule("weekly", 2, [3]));
  });

  it("凑成周一到周五就是「工作日」那一枚", () => {
    const form = drive(rule("weekly", 1, [1, 2, 3, 4]));
    form.day(5);
    expect(form.chosen()).toBe("workdays");
  });

  it("没有日期时按今天算，说明里写清楚", () => {
    const form = drive(NO_REPEAT, { schedule: draftOf(EMPTY_SCHEDULE) });
    form.pick("weekly");
    expect(form.note()).toBe("每周六重复，到期日期会填成今天");
    form.custom().onClick();
    form.day(1);
    expect(form.confirm()).toEqual(rule("weekly", 1, [1, 6]));
  });

  it("一次比间隔长时，说明换成原因", () => {
    const form = drive(NO_REPEAT, { schedule: { ...sunday, kind: "event", startDay: "2026-12-27", endDay: "2026-12-28" } });
    form.pick("daily");
    expect(form.note()).toBe("每天重复的安排不能跨到第二天");
    expect(form.warn()).toBe(true);
    form.pick("weekly");
    expect(form.warn()).toBe(false);
  });
});

describe("抽屉外壳", () => {
  const html = (value: RepeatRule, extra: Partial<RepeatFormProps> = {}) => renderToStaticMarkup(
    <Drawer open title="重复" onClose={() => {}}>
      <RepeatForm value={value} schedule={sunday} today={today} onChange={() => {}} {...extra} />
    </Drawer>,
  );

  it("是有标题的弹窗，背后是三层渐变磨砂，没有压暗", () => {
    const text = html(rule("weekly"));
    const id = /<h2 id="([^"]+)"[^>]*>重复<\/h2>/.exec(text)![1];
    expect(text).toMatch(/role="dialog" aria-modal="true"/);
    expect(text).toContain(`aria-labelledby="${id}"`);
    expect(text).toContain('aria-label="取消"');
    expect(text).toContain('aria-label="确定"');
    expect(text).toContain('class="mo-sheet-mist"><div></div><div></div><div></div></div>');
    expect(text).not.toContain("mo-sheet-scrim");
    expect(text).not.toContain("mo-sheet-frost");
  });

  it("预设是一组单选，只有一枚选中；自定义收着", () => {
    const text = html(rule("weekly", 1, [1, 2, 3, 4, 5]));
    expect(text).toContain('role="radiogroup" aria-label="多久重复一次"');
    expect([...text.matchAll(/<input type="radio"[^>]*? checked=""[^>]*\/>([^<]*)/g)].map((m) => m[1])).toEqual(["工作日"]);
    expect(text).toMatch(/aria-expanded="false"[^>]*>.*自定义/);
    expect(text).not.toContain("在周几");
  });

  it("按周才有周几，间隔到头的按钮不可用", () => {
    expect(html(rule("weekly", 2, [3, 7])).match(/aria-pressed="true"[^>]*>[三日]</g)).toHaveLength(2);
    const months = html(rule("monthly", 99));
    expect(months).not.toContain("在周几");
    expect(months).toMatch(/aria-label="间隔加一"[^>]* disabled=""/);
    expect(months).not.toMatch(/aria-label="间隔减一"[^>]* disabled=""/);
  });

  it("面板里的一行写着规则，会弹出抽屉；关着时不画抽屉", () => {
    const text = renderToStaticMarkup(
      <RepeatRow value={rule("weekly", 2, [3, 7])} schedule={sunday} today={today} onChange={() => {}} />,
    );
    expect(text).toContain('aria-haspopup="dialog" aria-expanded="false"');
    expect(text).toContain("每 2 周 · 周三、周日");
    expect(text).not.toContain('role="dialog"');
  });
});

describe("胶囊网格的多选", () => {
  const OPTIONS = [{ value: 0, text: "准时" }, { value: 15, text: "15 分钟" }, { value: 180, text: "3 小时", removable: true }];

  it("是一组复选框，可以选几个，自己加的带一个叉", () => {
    const text = renderToStaticMarkup(<ChipGrid multiple label="提前多久" columns={4} options={OPTIONS} value={[0, 180]} onChange={() => {}} />);
    expect(text).toContain('role="group" aria-label="提前多久"');
    expect(text.match(/type="checkbox"/g)).toHaveLength(3);
    expect(text.match(/checked=""/g)).toHaveLength(2);
    expect(text.match(/<svg/g)).toHaveLength(1);
  });

  it("点一下加上或去掉，按选项的顺序交回", () => {
    const onChange = vi.fn();
    const tap = (value: number[], index: number) => {
      hooks.cells = [];
      const tree = ChipGrid({ multiple: true, label: "提前多久", columns: 4, options: OPTIONS, value, onChange });
      const input = elements(tree).filter((el) => el.type === "input")[index] as ReactElement<{ onChange(): void }>;
      input.props.onChange();
      return onChange.mock.lastCall![0];
    };
    expect(tap([180], 0)).toEqual([0, 180]);
    expect(tap([0, 180], 2)).toEqual([0]);
    expect(tap([0], 0)).toEqual([]);
  });
});
