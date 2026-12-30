import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dueAt } from "../model/schedule";
import type { AlarmInfo } from "../system/alarm";
import { RemindForm, RemindRow, type RemindFormProps } from "./RemindDrawer";
import { SAMPLE_NOW } from "./samples";
import { TodoForm, type TodoSheetProps } from "./TodoSheet";
import { KindSwitch, Switch } from "./ui";

// 和 remindDrawer.test.tsx 同一个办法，多接几个 TodoForm 用到的。
const hooks = vi.hoisted(() => ({ cells: null as unknown[] | null, at: 0 }));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const cell = (first: () => unknown) => {
    const cells = hooks.cells!;
    const i = hooks.at++;
    if (!(i in cells)) cells[i] = first();
    return [cells[i], (next: unknown) => {
      cells[i] = typeof next === "function" ? (next as (now: unknown) => unknown)(cells[i]) : next;
    }];
  };
  return {
    ...react,
    useState: (first: unknown) =>
      hooks.cells ? cell(() => (typeof first === "function" ? (first as () => unknown)() : first)) : react.useState(first),
    useRef: (first: unknown) => (hooks.cells ? cell(() => ({ current: first }))[0] : react.useRef(first)),
    useCallback: (run: never) => (hooks.cells ? run : react.useCallback(run, [])),
    useContext: (context: never) => (hooks.cells ? () => {} : react.useContext(context)),
    useEffect: (run: never) => (hooks.cells ? undefined : react.useEffect(run)),
    useLayoutEffect: (run: never) => (hooks.cells ? undefined : react.useEffect(run)),
    useId: () => (hooks.cells ? "id" : react.useId()),
  };
});
afterEach(() => { hooks.cells = null; });

type Props = { children?: ReactNode; switcher?: ReactNode };
function elements(node: ReactNode): ReactElement[] {
  return Children.toArray(node).flatMap((child) => isValidElement<Props>(child)
    ? [child, ...elements(child.props.switcher), ...elements(child.props.children)] : []);
}
const textOf = (node: ReactNode): string => Children.toArray(node)
  .map((child) => (isValidElement<Props>(child) ? textOf(child.props.children) : String(child))).join("");

/** 保管 state，每次取都重新画一遍 */
function mount<P>(component: (props: P) => ReactNode, first: P) {
  const cells: unknown[] = [];
  let props = first;
  const all = () => {
    hooks.cells = cells;
    hooks.at = 0;
    const tree = component(props);
    hooks.cells = null;
    return elements(tree);
  };
  return {
    all,
    find: <T,>(type: (props: T) => ReactNode) => all().find((el) => el.type === type)?.props as T,
    set: (patch: Partial<P>) => { props = { ...props, ...patch }; },
  };
}
const phone: AlarmInfo = { kind: "todo", supported: true, connected: true, item: null, notify: "granted", exact: true };
const status = (form: { all(): ReactElement[] }) => form.all()
  .filter((el) => (el.props as { role?: string }).role === "status").map((el) => textOf((el.props as Props).children));

describe("T46 面板里切换类型", () => {
  const panel = (extra: Partial<TodoSheetProps> = {}) => mount(TodoForm, {
    mode: "new", initial: { title: "交周报", reminders: [15], remind_alarm: true, schedule: dueAt("2026-12-28", "15:00") },
    tags: [], now: SAMPLE_NOW, onSave: () => {}, onClose: () => {}, alarm: phone, ...extra,
  } as TodoSheetProps);
  const drawer = (form: ReturnType<typeof panel>) => {
    const { value, schedule, alarm } = form.find(RemindRow);
    return status(mount(RemindForm, { value, schedule, alarm, onChange: () => {} }))[0];
  };

  it("从待办切到日程，说明跟着变，切回来也是", () => {
    const form = panel();
    expect(drawer(form)).toBe("到点由 AIOlist 像闹钟一样响，最多响 5 分钟");
    form.find(KindSwitch).onChange("event");
    expect(drawer(form)).toBe("交给系统日历按闹钟方式提醒");
    form.find(KindSwitch).onChange("todo");
    expect(drawer(form)).toBe("到点由 AIOlist 像闹钟一样响，最多响 5 分钟");
  });

  it("新建和编辑都把「去开启」交出去", () => {
    for (const mode of ["new", "edit"] as const) {
      const onEnableRemind = vi.fn();
      panel({ mode, onEnableRemind }).find(RemindRow).alarm!.onEnable!("exact_alarm");
      expect(onEnableRemind).toHaveBeenCalledExactlyOnceWith("exact_alarm");
    }
  });
});

describe("抽屉里缺权限", () => {
  const open = (info: AlarmInfo) => {
    const onEnable = vi.fn();
    const alarm = (next: AlarmInfo): RemindFormProps["alarm"] => ({ on: false, saved: false, info: next, onEnable });
    const form = mount(RemindForm, {
      value: [15], schedule: dueAt("2026-12-28", "15:00"), alarm: alarm(info), onChange: () => {},
    } as RemindFormProps);
    const button = () => form.all().find((el) => el.type === "button" && textOf((el.props as Props).children) === "去开启");
    return { ...form, onEnable, button, reread: (next: AlarmInfo) => form.set({ alarm: alarm(next) }) };
  };

  it.each([
    [{ ...phone, notify: "denied" as const, exact: false }, "没有通知权限，现在不会响", "notification"],
    [{ ...phone, exact: false }, "没有「闹钟和提醒」权限，可能晚几分钟", "exact_alarm"],
  ])("打开开关才说，点「去开启」后重读，抽屉里改过的还在 %#", (info, text, need) => {
    const form = open(info);
    expect(form.button()).toBeUndefined();
    form.find(Switch).onChange(true);
    expect(status(form)[1]).toBe(text);
    (form.button()!.props as { onClick(): void }).onClick();
    expect(form.onEnable).toHaveBeenCalledExactlyOnceWith(need);
    form.reread(phone);
    expect(form.button()).toBeUndefined();
    expect(status(form)).toEqual(["到点由 AIOlist 像闹钟一样响，最多响 5 分钟"]);
    expect(form.find(Switch).checked).toBe(true);
  });

  it("日程没有这一句", () => {
    const form = open({ ...phone, kind: "event", notify: "denied", exact: false });
    form.find(Switch).onChange(true);
    expect(form.button()).toBeUndefined();
    expect(status(form)).toEqual(["交给系统日历按闹钟方式提醒"]);
  });
});
