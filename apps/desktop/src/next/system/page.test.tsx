import { invoke } from "@tauri-apps/api/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MotionRoot } from "../motion";
import { buildCatalog } from "../settings/catalog";
import { searchSettings } from "../settings/match";
import { DEFAULTS, parsePreferences } from "../settings/preferences";
import { createSystemController, type SystemController } from "./controller";
import { exportingOf } from "./exporting";
import { exportItems } from "./exportText";
import { connectorDetail, systemItems } from "./describe";
import { createSampleSystemSource, sampleEvents, type Scenario } from "./sample";
import { tauriSystemSource } from "./source";
import SystemEventDialog from "./SystemEventDialog";
import SystemEventRow from "./SystemEventRow";
import SystemPage from "./SystemPage";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
// 静态渲染不执行浏览器布局副作用。
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const noop = () => {};
/** 去掉标签，只看文字 */
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

async function page(scenario: Scenario, act: (c: SystemController) => unknown = noop, showTitle = false) {
  const source = createSampleSystemSource(scenario, "off");
  const controller = createSystemController(source, noop);
  const exporting = exportingOf(source);
  await Promise.all([controller.load(), exporting.load()]);
  await act(controller);
  const html = renderToStaticMarkup(
    <MotionRoot>
      <SystemPage controller={controller} view={controller.getSnapshot()}
        exporting={exporting} exportView={exporting.getSnapshot()} flash={null} onFlashed={noop}
        showTitle={showTitle} onShowTitle={noop} onBack={noop} />
    </MotionRoot>,
  );
  const toggle = (label: string) =>
    /aria-checked="(true|false)"/.exec(html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? "")?.[1];
  const disabled = (label: string) =>
    (html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? "").includes('disabled=""');
  return { html, text: textOf(html), toggle, disabled, view: controller.getSnapshot(), exportView: exporting.getSnapshot() };
}
const SHOW = "在日历里显示系统日程";
const ASSISTANT = "让助手看系统日程";

describe("系统连接页的几种状态", () => {
  it.each([
    ["off", "未开启"], ["on", "已开启"], ["needs_permission", "需要授权"],
    ["mobile_only", "只在手机上可用"], ["error", "出错"],
  ] as const)("%s 写「%s」，系统待办写「还不支持」", async (scenario, state) => {
    const { text } = await page(scenario);
    expect(text).toContain(`系统日历 在 AIOlist 里查看手机日历的日程 ${state} 系统待办`);
    expect(text).toContain("还不支持");
  });

  it("没开启时助手的开关不能用，写清只读取", async () => {
    const { text, toggle, disabled } = await page("off");
    expect([toggle(SHOW), toggle(ASSISTANT), disabled(ASSISTANT)]).toEqual(["false", "false", true]);
    expect(text).toContain("这个开关只读取，不会改动系统日历里的日程。");
    expect(text).not.toContain("更换日历");
  });

  it("已开启时能更换日历，助手那一行写明会发出什么", async () => {
    const { text, toggle, disabled } = await page("on");
    expect([toggle(SHOW), toggle(ASSISTANT), disabled(ASSISTANT)]).toEqual(["true", "false", false]);
    expect(text).toContain("更换日历 已选 3 个");
    expect(text).toContain("标题、时间、地点会发给当前的模型服务");
  });

  it("权限被撤回、日历对不上、出错时各给一个按钮", async () => {
    expect((await page("needs_permission")).text).toContain("重新授权");
    const reselect = await page("reselect");
    expect(reselect.text).toContain("重新选日历");
    expect(reselect.disabled(ASSISTANT)).toBe(true);
    expect((await page("error")).text).toContain("系统日历没有读出来。 重试");
    // 读不到时不能打开助手那一项，已经开着的要能关
    const revoked = await page("needs_permission", (c) => c.acceptAssistant());
    expect([revoked.toggle(ASSISTANT), revoked.disabled(ASSISTANT)]).toEqual(["true", false]);
  });

  it("被拒时说明原因；不再弹窗时给去系统设置的按钮", async () => {
    const ask = async (c: SystemController) => {
      await c.setShow(true);
      await c.acceptPurpose();
    };
    const once = await page("denied", ask);
    expect(once.text).toContain("你没有允许读取日历，所以没有打开");
    expect(once.text).not.toContain("去系统设置打开");
    const twice = await page("denied", async (c) => {
      await ask(c);
      await ask(c);
    });
    expect(twice.text).toContain("去系统设置打开");
    expect(twice.toggle(SHOW)).toBe("false");
  });

  it("打开助手的开关前，说明会发出什么、不发什么", async () => {
    const { text, toggle } = await page("on", (c) => c.setAssistant(true));
    expect(text).toContain("标题、时间、地点会发给当前的模型服务。说明和参与人不发。");
    expect(toggle(ASSISTANT)).toBe("false");
  });

  it("选日历：名称、账号、能否写入，建议的勾上；空的时候说明两种可能", async () => {
    const { html, text } = await page("on", (c) => c.chooseCalendars());
    expect(text).toContain("工作 work@example.com · 可以写入");
    expect(text).toContain("中国节假日 holiday@example.com · 只读");
    expect(text).toContain("通讯录里的生日 本机 · 只读");
    expect(text).toContain("钉钉日历 me@example.com · 只读 · 钉钉");
    expect(html.match(/type="checkbox"[^>]*checked=""/g)).toHaveLength(3);
    const empty = await page("empty", (c) => c.setShow(true));
    expect(empty.text).toMatch(/还没有日历账号.*返回了空白信息.*权限管理/);
    expect(empty.text).not.toContain("完成");
  });

  it("不出现内部用词；电脑上没有写进系统日历", async () => {
    for (const scenario of ["off", "on", "needs_permission", "mobile_only", "error"] as const) {
      const { text } = await page(scenario);
      expect(text).not.toMatch(/连接器|MCP|bridge|即将/i);
      expect(text.includes("写进系统日历")).toBe(scenario !== "mobile_only");
    }
  });
});

describe("提醒", () => {
  it("没开通知、没有准时权限时说清楚后果", async () => {
    const { text, toggle } = await page("off");
    expect(text).toContain("现在不会提醒 开启");
    expect(text).toContain("可能晚几分钟 开启");
    expect(text).toContain("锁屏只显示「有一个提醒」");
    expect(text).toContain("请在系统设置里允许自启动");
    expect(toggle("锁屏显示标题")).toBe("false");
    expect((await page("blocked")).text).toContain("现在不会提醒 去设置");
  });

  it("都开着时只写已开启；电脑上整段只有一句", async () => {
    const on = await page("on", noop, true);
    expect(on.text).not.toContain("现在不会提醒");
    expect(on.toggle("锁屏显示标题")).toBe("true");
    const desktop = await page("mobile_only");
    expect(desktop.text).toMatch(/提醒 只在手机上可用$/);
    expect(desktop.html).not.toContain('role="switch"');
  });

  it("锁屏显示标题默认关", () => {
    expect(DEFAULTS.reminder_show_title).toBe(false);
    expect(parsePreferences('{"reminder_show_title":true}').reminder_show_title).toBe(true);
    expect(parsePreferences('{"reminder_show_title":"是"}').reminder_show_title).toBe(false);
  });
});

describe("搜索", () => {
  const search = async (scenario: Scenario, query: string) => {
    const { view, exportView } = await page(scenario);
    const items = buildCatalog({
      preferences: DEFAULTS, accentName: "", syncValue: "", server: "", tokenSet: false, version: "",
      classic: false, system: [...systemItems(view, false), ...exportItems(exportView.status)],
    });
    return searchSettings(items, query).map(({ item }) => [item.name, item.value, item.row]);
  };
  it("子页里的几行都能搜到，电脑上没有的不列", async () => {
    expect(await search("on", "系统日历")).toEqual([
      ["系统日历", "已开启", "connector_system_calendar"], ["写进系统日历", "已关闭", "system_export"], ["系统连接", "系统日历已开启", "system"],
    ]);
    expect(await search("on", "特殊日")).toContainEqual(["读入特殊日", "已关闭", "system_days"]);
    expect(await search("on", "写进")).toEqual([["写进系统日历", "已关闭", "system_export"]]);
    expect(await search("mobile_only", "写进")).toEqual([]);
    expect(await search("on", "锁屏")).toEqual([["锁屏显示标题", "已关闭", "reminder_show_title"]]);
    expect(await search("on", "助手看")).toEqual([["让助手看系统日程", "已关闭", "system_assistant"]]);
    expect(await search("mobile_only", "锁屏")).toEqual([]);
    expect(await search("mobile_only", "助手看")).toEqual([]);
  });
});

it("补充的话和状态重复时不写两遍", () => {
  const info = { id: "a", name: "甲", summary: "一句说明", state: "mobile_only" as const };
  expect(connectorDetail({ ...info, note: "只在手机上可用" })).toBe("一句说明");
  expect(connectorDetail({ ...info, note: null })).toBe("一句说明");
  expect(connectorDetail({ ...info, note: "换台手机试试" })).toBe("一句说明。换台手机试试");
  expect(connectorDetail({ ...info, note: "只在手机上可用。换台手机试试" })).toBe("一句说明。换台手机试试");
});

describe("系统日程的行和详情", () => {
  const now = new Date("2026-12-30T14:40:00");
  const [first, second, , , holiday] = sampleEvents("2026-12-30");
  const row = (event: typeof first) => renderToStaticMarkup(<SystemEventRow event={event} now={now} onOpen={noop} />);

  it("没有勾选框，写时间、地点，右边固定写「系统日历」；结束的变淡", () => {
    const html = row(second);
    expect(html).not.toContain("checkbox");
    expect(textOf(html)).toMatch(/14:00–15:30 · 进行中 · 望京 SOHO T1 28 层 2805 会议室 系统日历$/);
    expect(html).not.toContain("data-ended");
    expect(row(first)).toContain("data-ended");
    expect(textOf(row(first))).toContain("09:30–10:30 · 已结束");
  });

  it("标题按普通文字显示，颜色写坏了也能用", () => {
    const html = row({ ...first, title: "**点我** [链接](https://a.example) <img src=x>", color: "red;}" });
    expect(html).toContain("**点我** [链接](https://a.example) &lt;img src=x&gt;");
    expect(html).not.toMatch(/<a |<img|<strong|red;/);
    expect(textOf(row({ ...first, title: "  " }))).toContain("没有标题");
  });

  it("详情写标题、时间、地点、所属日历；还没读到能不能改时只有「在系统日历里打开」", () => {
    const render = (event: typeof first | null) => renderToStaticMarkup(
      <SystemEventDialog event={event} now={now} source={createSampleSystemSource("on")} onClose={noop} onChanged={noop} />,
    );
    expect(render(null)).toBe("");
    const text = textOf(render(second));
    expect(text).toContain("在系统日历里打开");
    expect(text).toContain("今天 14:00–15:30 进行中 系统日历 地点：望京 SOHO T1");
    expect(text).toContain("来自系统日历「工作」");
    expect(render(second).match(/<button/g)).toHaveLength(2);
    expect(textOf(render(holiday))).not.toContain("地点");
  });
});

it("命令名和参数与接口约定一致", async () => {
  const call = vi.mocked(invoke);
  call.mockClear();
  const s = tauriSystemSource;
  await s.connectors();
  await s.connector("system_calendar");
  await s.setConnector("system_calendar", { show: false });
  await s.requestCalendar();
  await s.calendars();
  await s.events("2026-12-01", "2026-12-31");
  await s.openEvent({ event_id: "9007199254740993", begin: 1, end: 2 });
  await s.openSettings("exact_alarm");
  await s.reminderStatus();
  await s.requestReminder();
  await s.refreshReminders();
  await s.takeMissed();
  await s.takeOpened();
  const item = { kind: "todo" as const, id: "tdo_1", title: "只留在这边", day: null, time: null, repeat: false };
  const form = {
    title: "周会", location: "", all_day: false, start_day: "2026-12-30", start_time: "10:00", end_day: "2026-12-30",
    end_time: "11:00", reminders: [15], repeat: "weekly" as const, repeat_interval: 1, repeat_weekdays: [3],
  };
  await s.exportStatus();
  await s.requestExport();
  await s.previewExport();
  await s.previewExport("11");
  await s.confirmExport("t1", [item]);
  await s.disableExport("clear");
  await s.syncExport();
  await s.decideMissing([item], "rewrite");
  await s.rewriteExport();
  await s.restoreDeleted([item]);
  await s.revertConflict("k1");
  await s.exportItem("todo", "tdo_1");
  await s.eventDetail({ event_id: "9007199254740993", calendar_id: "11", begin: 1 });
  await s.convertEvent("d1", "series");
  await s.deleteEvent("d1", "once", false);
  await s.editEvent("d1", "series", form, true);
  await s.confirmDeletes([item]);
  await s.keepOriginals([item]);
  await s.previewWithdraw();
  await s.withdrawTodos("w1");
  await s.previewDays();
  await s.confirmDays("s1", ["k1"]);
  await s.disableDays("remove");
  const items = [{ kind: "todo", id: "tdo_1" }];
  expect(call.mock.calls).toEqual([
    ["connector_list"],
    ["connector_show", { id: "system_calendar" }],
    ["connector_set", { id: "system_calendar", patch: { show: false } }],
    ["system_calendar_request"],
    ["system_calendar_calendars"],
    ["system_calendar_range", { from: "2026-12-01", to: "2026-12-31" }],
    ["system_calendar_open", { eventId: "9007199254740993", begin: 1, end: 2 }],
    ["system_settings_open", { kind: "exact_alarm" }],
    ["reminder_status"],
    ["reminder_request"],
    ["reminder_refresh"],
    ["reminder_take_missed"],
    ["reminder_take_opened"],
    ["system_export_status"],
    ["system_export_request"],
    ["system_export_preview", { calendarId: null }],
    ["system_export_preview", { calendarId: "11" }],
    ["system_export_confirm", { token: "t1", include: items }],
    ["system_export_disable", { mode: "clear" }],
    ["system_export_sync"],
    ["system_export_decide", { items, choice: "rewrite" }],
    ["system_export_rewrite"],
    ["system_export_restore", { items }],
    ["system_export_revert", { id: "k1" }],
    ["system_export_item", { kind: "todo", id: "tdo_1" }],
    ["system_calendar_detail", { eventId: "9007199254740993", calendarId: "11", begin: 1 }],
    ["system_calendar_convert", { token: "d1", scope: "series" }],
    ["system_calendar_delete", { token: "d1", scope: "once", guestsConfirmed: false }],
    ["system_calendar_edit", { token: "d1", scope: "series", form, guestsConfirmed: true }],
    ["system_calendar_confirm_delete", { items }],
    ["system_calendar_keep_original", { items }],
    ["system_todo_withdraw_preview"],
    ["system_todo_withdraw", { token: "w1" }],
    ["system_days_preview"],
    ["system_days_confirm", { token: "s1", skip: ["k1"] }],
    ["system_days_disable", { mode: "remove" }],
  ]);
});
