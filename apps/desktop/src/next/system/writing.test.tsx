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
    "previewWithdraw", "withdrawTodos", "previewDays", "confirmDays", "disableDays",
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
    expect(text).toContain("跳过 5 条：系统日历写不了这种重复 3 条、已经过去 2 条");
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
    for (const title of ["和导师开会", "看牙医", "组会", "体检"]) expect(text).toContain(title);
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
    expect(first.text).toContain("保留原日程：系统日历里的不动，以后两边各改各的，之后不再问");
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

  it("有其他参与人：确认里写明可能会通知他们，确认了才带着标志删", async () => {
    const t = await open("102");
    await t.render().click("删除");
    expect(t.render().text).toContain("这条日程有其他参与人，删除后系统日历可能会通知他们");
    expect(t.source.deleteEvent).not.toHaveBeenCalled();
    await t.actions.confirm();
    expect(t.source.deleteEvent).toHaveBeenCalledExactlyOnceWith(expect.any(String), "series", true);
    expect(t.done).toHaveBeenCalledTimes(1);
  });

  it("只读的日历：没有编辑和删除，写明原因", async () => {
    const t = await open("105");
    const now = t.render();
    expect([now.has("删除"), now.has("转成待办")]).toEqual([false, true]);
    expect(now.text).toContain("这个日历是只读的，AIOlist 改不了");
    t.actions.ask("delete");
    t.actions.ask("edit");
    expect(t.actions.getSnapshot()).toMatchObject({ ask: null, edit: null });
  });

  it("钉钉的日程：没有编辑和删除，写明到钉钉里改；转成待办还在，写明不会写回去", async () => {
    const t = await open("107");
    const now = t.render();
    expect([now.has("删除"), now.has("转成待办"), now.has("打开系统日历")]).toEqual([false, true, false]);
    expect(now.text).toContain("这是钉钉的日程，要修改请到钉钉里改。");
    expect(t.actions.getSnapshot().detail).toMatchObject({ can_edit: false, edit_reason: "calendar_dingtalk" });
    t.actions.ask("delete");
    t.actions.ask("edit");
    expect(t.actions.getSnapshot()).toMatchObject({ ask: null, edit: null });
    await now.click("转成待办");
    expect(t.render().text).toContain("只从系统日历读，在 AIOlist 里改了不会写回去。");
    await t.actions.confirm();
    expect(t.source.convertEvent).toHaveBeenCalledTimes(1);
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
    expect(t.source.deleteEvent).toHaveBeenCalledExactlyOnceWith(expect.any(String), "once", false);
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

describe("写到钉钉的日历", () => {
  it("默认日历是钉钉的：说明写不了，列表里没有它，另选一个再取清单", async () => {
    const t = await page("dingtalk");
    await t.render().click(SWITCH);
    const choice = t.render();
    expect(choice.text).toContain("手机的默认日历是钉钉的日历，不能写进去，请另选一个");
    expect(choice.text).not.toContain("没认出");
    expect(t.exporting.getSnapshot().step).toMatchObject({ choices: [{ id: "11" }, { id: "12" }, { id: "13" }] });
    await expect(choice.click("下一步")).rejects.toThrow("不能点");
    await choice.pick("radio", 0);
    await t.render().click("下一步");
    expect(t.source.previewExport).toHaveBeenLastCalledWith("11");
    expect(t.render().text).toContain("写到「工作」");
  });

  it("没有别的能写：写明原因，没有可以确认的按钮", async () => {
    const t = await page("dingtalk_only");
    await t.render().click(SWITCH);
    const { text, has } = t.render();
    expect(text).toMatch(/没有能写入的日历 .*默认日历是钉钉的日历，不能写进去，手机上也没有其他能写入的日历/);
    expect([has("下一步"), has("确认写入"), has("确认开启")]).toEqual([false, false, false]);
    expect(t.source.confirmExport).not.toHaveBeenCalled();
  });

  it("已经写到它的：暂停，没有重试；关掉只能保留，再打开另选一个", async () => {
    const t = await page("dingtalk_paused");
    const now = t.render();
    expect(now.text).toContain("写到的是钉钉的日历，已经暂停。以前写进去的不会动。要继续写，先关掉再打开，另选一个日历。");
    expect(now.has("重试")).toBe(false);
    expect(now.text).not.toContain("还没写进去");
    await now.click(SWITCH);
    const close = t.render();
    expect(close.text).toContain("以前写进钉钉日历的不会动");
    expect(close.text).not.toContain("清除已经写进去的");
    await close.click("关闭", -1);
    expect(t.source.disableExport).toHaveBeenCalledExactlyOnceWith("keep");
    await t.render().click(SWITCH);
    expect(t.render().text).toContain("请另选一个");
  });

  it("不在系统日历的详情时提示一次，点「去处理」打开那一页", async () => {
    const t = await page("dingtalk_paused");
    const open = vi.fn();
    t.exporting.setOpenPage(open);
    t.exporting.sync();
    await settle();
    t.exporting.sync();
    await settle();
    expect(t.notice).toHaveBeenCalledExactlyOnceWith("写到的是钉钉的日历，已经暂停写入", expect.objectContaining({ label: "去处理" }));
    t.notice.mock.calls[0][1]!.run();
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe("还没写进去的", () => {
  it("写着条数，点开是同一张清单，写到现在的日历，确认了才写", async () => {
    const t = await page("unwritten");
    const now = t.render();
    expect(now.text).toMatch(/还没写进去 点开看清单，确认了才写 3 条/);
    t.exporting.writeRest();
    await settle();
    expect(t.source.previewExport).toHaveBeenCalledExactlyOnceWith("11");
    expect(t.source.confirmExport).not.toHaveBeenCalled();
    await t.render().click("确认写入");
    expect(t.source.confirmExport).toHaveBeenCalledTimes(1);
  });
  it("没有就不显示", async () => {
    expect((await page("on")).render().text).not.toContain("还没写进去");
  });
});

describe("撤回以前写进去的待办", () => {
  const show = async (t: Awaited<ReturnType<typeof page>>) => {
    t.exporting.showWithdraw();
    await settle();
    return t.render();
  };
  it("写入没开也显示；清单写明日期、日历和撤不回来的原因，点了按钮才撤", async () => {
    const t = await page("withdraw");
    expect(t.render().text).toMatch(/系统日历里的旧待办 .*4 条/);
    const { text, click } = await show(t);
    expect(text).toContain("现在待办不写了。撤回只删 AIOlist 写进去的，待办本身不受影响");
    expect(text).toMatch(/给奶奶打电话 明天 · 工作/);
    expect(text).toContain("手机本地日历");
    expect(text).not.toContain("calendar_displayname_local");
    expect(text).toMatch(/撤不回来 3 条 和导师对一下开题报告 有其他参与人.*交周报 在钉钉的日历里，要删请到钉钉里删/);
    expect(t.source.withdrawTodos).not.toHaveBeenCalled();
    await click("从系统日历里撤回");
    expect(t.source.withdrawTodos).toHaveBeenCalledTimes(1);
    expect(t.notice).toHaveBeenLastCalledWith("已从系统日历里撤回 4 条");
    expect(t.changed).toHaveBeenCalledTimes(1);
    expect(t.exporting.getSnapshot().step).toBeNull();
    expect(t.render().text).not.toContain("旧待办");
  });
  it("清单过时了就重新取，说明还没有撤", async () => {
    const t = await page("withdraw");
    vi.mocked(t.source.withdrawTodos).mockRejectedValueOnce(new Error("preview_changed"));
    await (await show(t)).click("从系统日历里撤回");
    expect(t.source.previewWithdraw).toHaveBeenCalledTimes(2);
    expect(t.render().text).toContain("还没有撤回。请再看一遍新的清单");
  });
  it("启动时提示一次，点「去看看」打开这个抽屉；条数变了也不再提示", async () => {
    const t = await page("withdraw");
    const open = vi.fn();
    t.exporting.setOpenPage(open);
    t.exporting.sync();
    await settle();
    t.exporting.sync();
    await settle();
    expect(t.notice).toHaveBeenCalledTimes(1);
    const [text, action] = t.notice.mock.calls[0];
    expect(text).toBe("系统日历里还有 4 条以前写进去的待办");
    action!.run();
    expect(open).toHaveBeenCalledTimes(1);
    t.exporting.enterPage();
    await settle();
    expect(t.exporting.getSnapshot().step).toMatchObject({ kind: "withdraw" });
  });
});

describe("读入特殊日", () => {
  const DAYS = "读入特殊日";
  it("先列出来：默认都勾上，写明合并和只读；去掉勾的交出去", async () => {
    const t = await page("off");
    expect(t.render().text).toContain("读入后会同步到你的其他设备");
    await t.render().click(DAYS);
    const { text } = t.render();
    expect(text).toMatch(/妈妈生日 生日 · 1974\/12\/31 · 个人 和已有的「妈妈生日」合并/);
    expect(text).toMatch(/结婚纪念日 纪念日 · 2021\/05\/20 · 手机本地日历/);
    expect(text).toMatch(/表哥的生日 .* 只读，改不了名称和日期/);
    expect(t.source.confirmDays).not.toHaveBeenCalled();
    await t.render().pick("checkbox", 1);
    await t.render().click("读入 2 个");
    expect(t.source.confirmDays).toHaveBeenCalledExactlyOnceWith(expect.any(String), ["f2"]);
    expect(t.exporting.getSnapshot()).toMatchObject({ step: null, status: { state: "off", days: { on: true, count: 2 } } });
    expect(t.changed).toHaveBeenCalledTimes(1);
  });
  it("一个都没找到也能打开", async () => {
    const t = await page("days_empty");
    await t.render().click(DAYS);
    expect(t.render().text).toContain("以后加的会自动读进来");
    await t.render().click("打开");
    expect(t.exporting.getSnapshot().status?.days.on).toBe(true);
  });
  it("没给权限不读，不再弹窗时给去系统设置的按钮", async () => {
    const t = await page("denied");
    await t.render().click(DAYS);
    expect(t.render().text).toContain("所以没有读入");
    await t.render().click(DAYS);
    expect(t.render().has("去系统设置打开")).toBe(true);
    expect(t.exporting.getSnapshot().step).toBeNull();
  });
  it("清单过时了就重新取，去掉的还是去掉的", async () => {
    const t = await page("off");
    await t.render().click(DAYS);
    await t.render().pick("checkbox", 0);
    vi.mocked(t.source.confirmDays).mockRejectedValueOnce(new Error("preview_changed"));
    await t.render().click("读入 2 个");
    expect(t.exporting.getSnapshot().step).toMatchObject({ kind: "days", changed: true, skipped: ["f1"] });
  });
  it.each([["留着", "keep", 0], ["去掉读入的", "remove", 1]] as const)("关闭时问，选「%s」", async (_, mode, index) => {
    const t = await page("days");
    await t.render().click(DAYS);
    expect(t.render().text.match(/系统日历里的不动/g)).toHaveLength(2);
    expect(t.source.disableDays).not.toHaveBeenCalled();
    await t.render().pick("radio", index);
    await t.render().click("关闭", -1);
    expect(t.source.disableDays).toHaveBeenCalledExactlyOnceWith(mode);
    expect(t.exporting.getSnapshot().status?.days.on).toBe(false);
  });
  it("显示和写入都关着，只要还在读入就能「立即同步」；读不出来时能重试", async () => {
    const t = await page("days");
    await t.source.setConnector("system_calendar", { show: false });
    const status = { ...await t.source.exportStatus(), paused: "unavailable" as const };
    const quiet = await page("days", {
      connector: t.source.connector, exportStatus: async () => status,
    });
    const now = quiet.render();
    expect(now.text).not.toContain("下面的开关都关着");
    expect(now.text).toContain("系统日历没有读出来，读入的特殊日先不更新。 重试");
    await now.click("立即同步");
  });
  it("只开了读入：几种要决定的事照样显示，比对后也提示", async () => {
    const t = await page("days");
    const { text } = t.render();
    for (const row of ["系统日历里不见了", "等你确认删除", "两边都改过", "有问题的"]) {
      expect(text.split(row)).toHaveLength(2);
    }
    expect(text).toContain("已读入 3 个");
    expect(text).not.toContain("已写好");
    t.exporting.sync();
    await settle();
    expect(t.notice.mock.calls[0][0]).toBe("有 3 条在系统日历里不见了，要你决定");
  });
});
