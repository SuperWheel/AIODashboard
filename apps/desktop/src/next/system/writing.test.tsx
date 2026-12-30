import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MotionRoot } from "../motion";
import { NoticeBody, type NoticeAction } from "../shell/Notice";
import { createSystemController } from "./controller";
import { createEventActions } from "./eventActions";
import { EventAsks, EventButtons } from "./EventAsks";
import { createExporting } from "./exporting";
import { createHubController } from "./hub/controller";
import { DetailPage } from "./hub/DetailPage";
import { createSampleSystemSource, sampleEvents } from "./sample";
import type { ExportScenario } from "./sampleExport";
import type { SystemSource } from "./types";

// 静态渲染点不了按钮：把画出来的按钮和选项记下来，用它们真正的回调来点。
const drawn = vi.hoisted(() => ({ list: [] as { type: string; props: Record<string, unknown> }[] }));
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<{ jsxDEV: (...args: unknown[]) => unknown }>();
  return {
    ...runtime,
    jsxDEV: (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => {
      if (typeof type !== "string" || !(props.onClick || props.onChange)) return runtime.jsxDEV(type, props, ...rest);
      // 没打开的弹窗也会建出元素，编上号，只认真的画出来的
      const marked = { ...props, "data-n": drawn.list.length };
      drawn.list.push({ type, props: marked });
      return runtime.jsxDEV(type, marked, ...rest);
    },
  };
});
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const noop = () => {};
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const settle = () => new Promise((done) => setTimeout(done));

/** 画一遍，记下能点的 */
function draw(node: ReactNode) {
  drawn.list = [];
  const html = renderToStaticMarkup(<MotionRoot>{node}</MotionRoot>);
  const shown = drawn.list.filter((item) => html.includes(`data-n="${item.props["data-n"]}"`));
  const buttons = shown.filter((item) => item.type === "button");
  const name = ({ props }: (typeof buttons)[number]) =>
    String(props["aria-label"] ?? textOf(renderToStaticMarkup(<>{props.children as ReactNode}</>)));
  return {
    text: textOf(html),
    has: (label: string) => buttons.some((b) => name(b) === label),
    /** at：同名的不止一个时点第几个，-1 是最后一个 */
    async click(label: string, at?: number) {
      const found = buttons.filter((b) => name(b) === label);
      if (at === undefined && found.length !== 1) throw new Error(`「${label}」有 ${found.length} 个`);
      const button = found[at === -1 ? found.length - 1 : at ?? 0];
      if (!button) throw new Error(`没有「${label}」`);
      if (button.props.disabled) throw new Error(`「${label}」不能点`);
      (button.props.onClick as () => void)();
      await settle();
    },
    /** 第几个勾选框或单选 */
    async pick(type: "checkbox" | "radio", index: number) {
      const input = shown.filter((item) => item.type === "input" && item.props.type === type)[index];
      (input.props.onChange as () => void)();
      await settle();
    },
  };
}

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
});

async function page(scenario: ExportScenario, patch: Partial<SystemSource> = {}) {
  const source = { ...createSampleSystemSource("on", scenario), ...patch };
  for (const key of [
    "requestExport", "previewExport", "confirmExport", "disableExport", "decideMissing", "rewriteExport",
    "restoreDeleted", "revertConflict", "confirmDeletes", "keepOriginals",
  ] as const) vi.spyOn(source, key);
  const notice = vi.fn<(text: string, action?: NoticeAction) => void>();
  const controller = createSystemController(source, noop);
  const exporting = createExporting(source, notice);
  const changed = vi.fn();
  exporting.onChanged(changed);
  const hub = createHubController(source, { system: controller, exporting, notice: noop });
  await Promise.all([controller.load(), exporting.load(), hub.load()]);
  const render = () => draw(
    <DetailPage entry={hub.getSnapshot().entries![0]} hub={hub} hubView={hub.getSnapshot()}
      controller={controller} view={controller.getSnapshot()} exporting={exporting}
      exportView={exporting.getSnapshot()} flash={null} onFlashed={noop} />,
  );
  return { source, exporting, notice, changed, render };
}
const SWITCH = "写进系统日历";

describe("打开「写进系统日历」", () => {
  it("先要权限再取清单；清单写明日历、账号、同步到云端、条数、跳过的和要清理的", async () => {
    const t = await page("off");
    await t.render().click(SWITCH);
    expect(t.source.requestExport).toHaveBeenCalledBefore(vi.mocked(t.source.previewExport));
    const { text } = t.render();
    expect(text).toContain("写到「工作」 work@example.com 标题会随这个账号同步到云端。");
    expect(text).toContain("将写入 7 条，其中 5 条会提醒");
    expect(text).toContain("可能重复 2 条 系统日历里已有同样的，默认不写");
    expect(text).toContain("你在 AIOlist 删了 2 条，系统日历里写出的那 2 条也会删掉");
    expect(text).toContain("跳过 5 条：没有日期 3 条、已经过去 2 条");
    expect(text).toContain("看全部 7 条");
    expect(t.source.confirmExport).not.toHaveBeenCalled();
  });

  it("取消清单时什么都不写，开关还是关的", async () => {
    const t = await page("off");
    await t.render().click(SWITCH);
    await t.render().click("取消");
    expect(t.source.confirmExport).not.toHaveBeenCalled();
    expect(t.exporting.getSnapshot()).toMatchObject({ step: null, status: { state: "off" } });
    expect(t.render().text).toContain("打开后先给你看清单");
  });

  it("可能重复的默认不勾，只有勾上的交出去，而且只交类型和编号", async () => {
    const t = await page("off");
    await t.render().click(SWITCH);
    await t.render().pick("checkbox", 1);
    expect(t.render().text).toContain("将写入 8 条");
    await t.render().click("确认写入");
    expect(t.source.confirmExport).toHaveBeenCalledExactlyOnceWith(expect.any(String), [{ kind: "todo", id: "i" }]);
    const { text } = t.render();
    expect(text).toContain("还在排队 8 条");
    expect(text).toContain("两台手机登同一个账号时，两台都会提醒");
    expect(t.changed).toHaveBeenCalledTimes(1);
  });

  it("确认时内容变了：没有写，换成新清单并说明，勾过的还在", async () => {
    const t = await page("changed");
    await t.render().click(SWITCH);
    await t.render().pick("checkbox", 0);
    await t.render().click("确认写入");
    expect(t.source.previewExport).toHaveBeenCalledTimes(2);
    expect(t.exporting.getSnapshot()).toMatchObject({ status: { state: "off" }, step: { changed: true, included: ["todo:h"] } });
    expect(t.render().text).toContain("刚才内容有变化，还没有写");
    await t.render().click("确认写入");
    expect(t.exporting.getSnapshot()).toMatchObject({ status: { state: "on" }, step: null });
  });

  it("默认日历定不下来时先选一个，再按它取清单", async () => {
    const t = await page("choose");
    await t.render().click(SWITCH);
    const choice = t.render();
    expect(choice.text).toContain("没认出手机的默认日历");
    await expect(choice.click("下一步")).rejects.toThrow("不能点");
    await choice.pick("radio", 1);
    await t.render().click("下一步");
    expect(t.source.previewExport).toHaveBeenLastCalledWith("12");
    expect(t.render().text).toContain("写到「个人」");
  });

  it("没给权限就不取清单；不再弹窗时给去系统设置的按钮", async () => {
    const t = await page("denied");
    await t.render().click(SWITCH);
    expect(t.render().text).toContain("没有允许使用日历");
    await t.render().click(SWITCH);
    expect(t.render().has("去系统设置打开")).toBe(true);
    expect(t.source.previewExport).not.toHaveBeenCalled();
  });

  it("没有要写的也能打开", async () => {
    const t = await page("nothing");
    await t.render().click(SWITCH);
    expect(t.render().text).toContain("现在没有要写入的，以后新建的会写进去");
    await t.render().click("确认开启");
    expect(t.source.confirmExport).toHaveBeenCalledTimes(1);
  });
});

it("写入开着才有「写入」那张卡", async () => {
  expect((await page("off")).render().text).not.toContain("已写好");
  expect((await page("on")).render().text).toMatch(/写入 写到 .*已写好/);
});

describe("关闭", () => {
  it.each([["保留", "keep"], ["清除", "clear"]] as const)("选「%s」", async (_, mode) => {
    const t = await page("on");
    await t.render().click(SWITCH);
    expect(t.source.disableExport).not.toHaveBeenCalled();
    if (mode === "clear") await t.render().pick("radio", 1);
    await t.render().click("关闭", -1);
    expect(t.source.disableExport).toHaveBeenCalledExactlyOnceWith(mode);
    expect(t.exporting.getSnapshot()).toMatchObject({ step: null, status: { state: "off" } });
  });

  it("取消就还开着", async () => {
    const t = await page("on");
    await t.render().click(SWITCH);
    await t.render().click("取消");
    expect(t.source.disableExport).not.toHaveBeenCalled();
    expect(t.exporting.getSnapshot()).toMatchObject({ step: null, status: { state: "on" } });
  });
});

describe("等用户决定的", () => {
  it.each([["都删掉", "delete"], ["保留并重新写入", "rewrite"]] as const)("一次不见多条，列出来，选「%s」", async (label, choice) => {
    const t = await page("missing");
    const button = t.render();
    expect(button.text).toContain("系统日历里不见了");
    t.exporting.show("missing");
    const { text } = t.render();
    for (const title of ["和导师开会", "给奶奶打电话", "组会", "交体检表"]) expect(text).toContain(title);
    await t.render().click(label);
    const items = ["c", "d", "e", "f"].map((id) => expect.objectContaining({ kind: "todo", id }));
    expect(t.source.decideMissing).toHaveBeenCalledExactlyOnceWith(items, choice);
    expect(t.exporting.getSnapshot().step).toBeNull();
  });

  it("整个日历读到 0 条，问过才重新写", async () => {
    const t = await page("empty");
    await t.render().click("重新写进系统日历");
    expect(t.source.rewriteExport).not.toHaveBeenCalled();
    await t.render().click("重新写入");
    expect(t.source.rewriteExport).toHaveBeenCalledTimes(1);
    expect(t.exporting.getSnapshot()).toMatchObject({ step: null, status: { state: "on" } });
  });

  it("等确认的删除默认不勾，写明找不回来，只删勾上的", async () => {
    const t = await page("deletes");
    t.exporting.show("deletes");
    const first = t.render();
    expect(first.text).toContain("找不回来");
    await expect(first.click("删掉")).rejects.toThrow("不能点");
    await expect(first.click("保留原日程")).rejects.toThrow("不能点");
    await first.pick("checkbox", 1);
    await t.render().click("删掉 1 条");
    expect(t.source.confirmDeletes).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: "y" })]);
    expect(t.source.keepOriginals).not.toHaveBeenCalled();
    // 还剩一条，抽屉留着，勾选清空
    expect(t.exporting.getSnapshot()).toMatchObject({ step: { kind: "deletes", picked: [] }, status: { deletes: [{ id: "x" }] } });
  });

  it("保留原日程：只交勾上的，不删系统里的，都处理完就关上", async () => {
    const t = await page("deletes");
    t.exporting.show("deletes");
    const first = t.render();
    expect(first.text).toContain("保留原日程：系统日历里的不动，和 AIOlist 不再关联，之后不再问");
    await first.pick("checkbox", 0);
    await t.render().click("保留原日程");
    expect(t.source.keepOriginals).toHaveBeenCalledExactlyOnceWith([{ kind: "todo", id: "x" }]);
    await t.render().pick("checkbox", 0);
    await t.render().click("保留原日程");
    expect(t.source.confirmDeletes).not.toHaveBeenCalled();
    expect(t.exporting.getSnapshot()).toMatchObject({ step: null, status: { deletes: [] } });
  });

  it("冲突显示两边的值，换回一条只动那一条，都处理完就关上", async () => {
    const t = await page("conflicts");
    t.exporting.show("conflicts");
    const { text, click } = t.render();
    expect(text).toContain("12月27日 15:00");
    expect(text).toContain("12月27日 16:00");
    await click("换成系统日历的", 1);
    expect(t.source.revertConflict).toHaveBeenCalledExactlyOnceWith("k2");
    expect(t.exporting.getSnapshot().status?.conflicts.map((c) => c.id)).toEqual(["k1"]);
    await t.render().click("换成系统日历的");
    expect(t.exporting.getSnapshot().step).toBeNull();
  });
});

describe("比对", () => {
  it("系统里删了的，提示条数并能恢复", async () => {
    const t = await page("deleted");
    t.exporting.sync();
    await settle();
    const call = t.notice.mock.calls.find(([text]) => text === "系统日历里删了 2 条，这里也删了")!;
    expect(call[1]?.label).toBe("恢复");
    expect(textOf(renderToStaticMarkup(<NoticeBody text={call[0]} action={call[1]} onDone={noop} />))).toContain("恢复");
    call[1]!.run();
    await settle();
    expect(t.source.restoreDeleted).toHaveBeenCalledExactlyOnceWith(
      ["a", "b"].map((id) => expect.objectContaining({ id })),
    );
  });

  it("系统日历的详情开着时不提示「去处理」，关上后没做完的那一步也收起", async () => {
    const t = await page("missing");
    const leave = t.exporting.enterPage();
    t.exporting.show("missing");
    t.exporting.sync();
    await settle();
    expect(t.notice).not.toHaveBeenCalled();
    leave();
    expect(t.exporting.getSnapshot().step).toBeNull();
  });

  it("没改到条目时只换状态，各页不重读；改到了才重读", async () => {
    const t = await page("on");
    const status = { ...(await t.source.exportStatus()), linked: 99 };
    const sync = vi.spyOn(t.source, "syncExport").mockResolvedValue({ deleted: [], changed: false, status });
    t.exporting.sync();
    await settle();
    expect(t.exporting.getSnapshot().status?.linked).toBe(99);
    expect(t.changed).not.toHaveBeenCalled();
    sync.mockResolvedValue({ deleted: [], changed: true, status });
    t.exporting.sync();
    await settle();
    expect(t.changed).toHaveBeenCalledTimes(1);
  });

  it("没开启时各页不重读，也不提示", async () => {
    const t = await page("off");
    t.exporting.sync();
    await settle();
    expect(t.changed).not.toHaveBeenCalled();
    expect(t.notice).not.toHaveBeenCalled();
  });
});

describe("系统日程的转成待办和删除", () => {
  const today = "2026-12-30";
  async function open(id: string) {
    const source = createSampleSystemSource("on", "on");
    vi.spyOn(source, "convertEvent");
    vi.spyOn(source, "deleteEvent");
    const { localDay } = await import("../model/day");
    const { currentTime } = await import("../model/clock");
    const event = sampleEvents(localDay(currentTime())).find((e) => e.event_id === id)!;
    const [done, notice, openCalendar] = [vi.fn(), vi.fn(), vi.fn()];
    const actions = createEventActions(source, event, done, notice);
    await actions.load();
    const render = () => draw(
      <>
        <EventButtons view={actions.getSnapshot()} actions={actions} onOpenCalendar={openCalendar} />
        <EventAsks view={actions.getSnapshot()} actions={actions} today={today} />
      </>,
    );
    return { source, actions, done, notice, openCalendar, event, render };
  }

  it("有其他参与人：没有删除按钮，写明原因，能打开系统日历", async () => {
    const t = await open("102");
    const drawnNow = t.render();
    expect(drawnNow.has("删除")).toBe(false);
    expect(drawnNow.has("转成待办")).toBe(true);
    expect(drawnNow.text).toContain("有其他参与人，请到系统日历里删");
    await drawnNow.click("打开系统日历");
    expect(t.openCalendar).toHaveBeenCalledTimes(1);
    t.actions.ask("delete");
    expect(t.actions.getSnapshot().ask).toBeNull();
  });

  it("重复的默认只删这一次；确认里写明标题、日历和找不回来", async () => {
    const t = await open("101");
    await t.render().click("删除");
    const { text } = t.render();
    expect(text).toContain(t.event.title);
    expect(text).toContain(t.event.calendar_name);
    expect(text).toContain("系统日历里也会删掉，找不回来，登了同一账号的其他设备也会删");
    expect(t.source.deleteEvent).not.toHaveBeenCalled();
    await t.actions.confirm();
    expect(t.source.deleteEvent).toHaveBeenCalledExactlyOnceWith(expect.any(String), "once");
    expect(t.done).toHaveBeenCalledTimes(1);
  });

  it("取消不删", async () => {
    const t = await open("101");
    t.actions.ask("delete");
    t.actions.cancel();
    await t.actions.confirm();
    expect(t.source.deleteEvent).not.toHaveBeenCalled();
  });

  it("转成待办能选整个系列；写明会存进来并同步到其他设备", async () => {
    const t = await open("101");
    await t.render().click("转成待办");
    expect(t.render().text).toContain("会存进 AIOlist，并同步到你的其他设备");
    await t.render().pick("radio", 1);
    await t.actions.confirm();
    expect(t.source.convertEvent).toHaveBeenCalledExactlyOnceWith(expect.any(String), "series");
  });

  it("规则写不了的只能转这一次", async () => {
    const t = await open("106");
    t.actions.ask("convert");
    expect(t.render().text).toContain("只能转这一次");
    t.actions.setScope("series");
    await t.actions.confirm();
    expect(t.source.convertEvent).toHaveBeenCalledExactlyOnceWith(expect.any(String), "once");
  });

  it("删不了时说明，不关详情", async () => {
    const t = await open("101");
    vi.mocked(t.source.deleteEvent).mockResolvedValue({ deleted: false, reason: "calendar_guests" });
    t.actions.ask("delete");
    await t.actions.confirm();
    expect(t.done).not.toHaveBeenCalled();
    expect(t.notice).toHaveBeenCalledTimes(1);
  });
});
