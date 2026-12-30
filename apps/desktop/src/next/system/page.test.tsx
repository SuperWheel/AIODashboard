import { invoke } from "@tauri-apps/api/core";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MotionRoot } from "../motion";
import { buildCatalog } from "../settings/catalog";
import { searchSettings } from "../settings/match";
import { DEFAULTS, parsePreferences } from "../settings/preferences";
import { CalendarPicker } from "./CalendarPicker";
import { createSystemController, type SystemController } from "./controller";
import { exportingOf } from "./exporting";
import { exportItems } from "./exportText";
import { systemItems } from "./describe";
import { createHubController, type HubController } from "./hub/controller";
import { DetailPage } from "./hub/DetailPage";
import { HubStack } from "./hub/HubStack";
import { ReminderGroup } from "./ReminderGroup";
import { createSampleSystemSource, sampleEvents, type Scenario } from "./sample";
import { tauriSystemSource } from "./source";
import SystemEventDialog from "./SystemEventDialog";
import SystemEventRow from "./SystemEventRow";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
// 静态渲染不执行浏览器布局副作用。
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const noop = () => {};
/** 去掉标签，只看文字 */
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

async function open(scenario: Scenario) {
  const source = createSampleSystemSource(scenario, "off");
  const controller = createSystemController(source, noop);
  const exporting = exportingOf(source);
  const hub = createHubController(source, { system: controller, exporting, notice: noop });
  await Promise.all([controller.load(), exporting.load(), hub.load()]);
  return { source, controller, exporting, hub };
}
function draw(node: ReactNode) {
  const html = renderToStaticMarkup(<MotionRoot>{node}</MotionRoot>);
  const button = (label: string) => html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? "";
  return {
    html, text: textOf(html), button,
    toggle: (label: string) => /aria-checked="(true|false)"/.exec(button(label))?.[1],
    disabled: (label: string) => button(label).includes('disabled=""'),
  };
}
async function stack(scenario: Scenario, act: (hub: HubController) => unknown = noop) {
  const { controller, exporting, hub } = await open(scenario);
  await act(hub);
  return draw(
    <HubStack hub={hub} hubView={hub.getSnapshot()} controller={controller} view={controller.getSnapshot()}
      exporting={exporting} exportView={exporting.getSnapshot()} flash={null} onFlashed={noop} onBack={noop} />,
  );
}
/** 系统日历的详情 */
async function page(scenario: Scenario, act: (c: SystemController) => unknown = noop) {
  const { controller, exporting, hub } = await open(scenario);
  await act(controller);
  return draw(
    <DetailPage entry={hub.getSnapshot().entries![0]} hub={hub} hubView={hub.getSnapshot()}
      controller={controller} view={controller.getSnapshot()}
      exporting={exporting} exportView={exporting.getSnapshot()} flash={null} onFlashed={noop} />,
  );
}
async function reminder(scenario: Scenario, showTitle = false) {
  const { controller } = await open(scenario);
  return draw(
    <ReminderGroup controller={controller} view={controller.getSnapshot()} flash={null}
      showTitle={showTitle} onShowTitle={noop} />,
  );
}
const SHOW = "在日历里显示系统日程";
const WRITE = "写进系统日历";
const DAYS = "读入特殊日";
const ASSISTANT = "让助手看系统日程";

describe("连接页", () => {
  it.each([
    ["off", "可连接 系统日历 读写手机日历里的日程和特殊日 连接"],
    ["on", "已连接 · 1 系统日历 正常"],
    ["readonly", "已连接 · 1 系统日历 修改日历没开，现在只读不写"],
    ["paused", "可连接 系统日历 已停用，数据都保留着 重新连接"],
    ["mobile_only", "可连接 系统日历 读写手机日历里的日程和特殊日 仅手机可用"],
    ["error", "已连接 · 1 系统日历 系统日历没有读出来"],
    ["reselect", "已连接 · 1 系统日历 手机上的日历有变化，要重新选"],
  ] as const)("%s：%s", async (scenario, want) => {
    const { text } = await stack(scenario);
    expect(text).toContain(want);
    expect(text).toContain("每个连接默认关闭，由你逐个开启。");
    // 登记了但还不支持的不显示
    expect(text).not.toContain("系统待办");
    expect(text.includes("一键开启")).toBe(scenario === "readonly");
  });

  it("差授权时写清是哪个连接的哪一项", async () => {
    expect((await stack("readonly")).text).toContain("还有 1 项授权没开 系统日历 · 修改日历 一键开启");
    expect((await stack("needs_permission")).text).toContain("还有 2 项授权没开 系统日历 · 读取日历、修改日历");
  });

  it("读不出来时能重试", async () => {
    const { controller, exporting, source } = await open("on");
    source.hub = async () => { throw new Error(); };
    const hub = createHubController(source, { system: controller, exporting, notice: noop });
    await hub.load();
    const { text } = draw(
      <HubStack hub={hub} hubView={hub.getSnapshot()} controller={controller} view={controller.getSnapshot()}
        exporting={exporting} exportView={exporting.getSnapshot()} flash={null} onFlashed={noop} onBack={noop} />,
    );
    expect(text).toMatch(/没有读出来有哪些连接。 重试$/);
  });

  it("连接前的抽屉列出要申请的；没开全时说还差几项和后果", async () => {
    const ask = await stack("denied", (hub) => hub.start("system_calendar"));
    expect(ask.text).toContain("连接系统日历 读写手机日历里的日程和特殊日 会向你申请这 2 项 读取日历 把手机日历里的日程和特殊日显示进来 修改日历");
    expect(ask.text).toContain("第一次往系统日历里写之前，会先给你一张清单确认。 连接并开启");
    const gap = await stack("denied", async (hub) => {
      await hub.start("system_calendar");
      await hub.grant();
    });
    expect(gap.text).toContain("还差 2 项 ! 读取日历 没开，现在读不到系统日程");
    expect(gap.text).toMatch(/去开启$/);
    // 必需的还没有，不能先只读连接
    expect(gap.text).not.toContain("先只读连接");
  });

  it("不出现内部用词，画板里没做的也不画", async () => {
    for (const scenario of ["off", "on", "readonly", "paused", "mobile_only", "error"] as const) {
      const text = (await stack(scenario)).text + (await page(scenario)).text;
      expect(text).not.toMatch(/连接器|MCP|bridge|即将|自动同步|系统连接/i);
    }
  });
});

describe("系统日历的详情", () => {
  it("已连接：授权都打勾，能更换日历，写入说明先看清单", async () => {
    const { text, toggle, disabled } = await page("on");
    expect(text).toContain("授权 2 / 2 已开启");
    expect(text).not.toContain("去开启");
    expect([toggle(SHOW), toggle(WRITE), toggle(ASSISTANT), disabled(ASSISTANT)]).toEqual(["true", "false", "false", false]);
    expect(text).toContain("更换日历 已选 3 个");
    expect(text).toContain("打开后先给你看清单");
  });

  it("差修改日历：写入和读入特殊日的开关不能动，写明先开哪一项", async () => {
    const { text, toggle, disabled, button } = await page("readonly");
    expect(text).toContain("授权 1 / 2 已开启");
    expect(text).toContain("! 修改日历 没开，现在只读不写 去开启");
    expect(button("去开启修改日历")).not.toBe("");
    expect([toggle(WRITE), disabled(WRITE), toggle(SHOW), disabled(SHOW)]).toEqual(["false", true, "true", false]);
    expect([toggle(DAYS), disabled(DAYS)]).toEqual(["false", true]);
    expect(text.match(/先开启「修改日历」才能打开/g)).toHaveLength(2);
  });

  it("权限被撤回：四个开关都显示为关", async () => {
    const { text, toggle, disabled } = await page("needs_permission", (c) => c.acceptAssistant());
    expect([SHOW, WRITE, DAYS, ASSISTANT].map(toggle)).toEqual(["false", "false", "false", "false"]);
    expect([SHOW, WRITE, DAYS, ASSISTANT].every(disabled)).toBe(true);
    expect(text).toContain("先开启「读取日历」才能打开");
    expect(text).not.toContain("更换日历");
  });

  it("停用着：没有设置，「重新连接」能点", async () => {
    const { text, html } = await page("paused");
    expect(text).toContain("已停用 数据都保留着，重新连接后接着用 重新连接 授权");
    expect(html).not.toContain('role="switch"');
    expect(html).not.toContain('disabled=""');
  });

  it("日历对不上、出错时各给一个按钮；读不到时助手那一项打不开，开着的要能关", async () => {
    const reselect = await page("reselect");
    expect(reselect.text).toContain("重新选日历");
    expect(reselect.disabled(ASSISTANT)).toBe(true);
    expect((await page("error")).text).toContain("系统日历没有读出来。 重试");
    const on = await page("error", (c) => c.acceptAssistant());
    expect([on.toggle(ASSISTANT), on.disabled(ASSISTANT)]).toEqual(["true", false]);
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
    const { controller } = await open("empty");
    await controller.setShow(true);
    const empty = draw(<CalendarPicker step={controller.getSnapshot().step as never} saving={false}
      onToggle={noop} onFinish={noop} onOpenSettings={noop} onClose={noop} />);
    expect(empty.text).toMatch(/还没有日历账号.*返回了空白信息.*权限管理/);
    expect(empty.text).not.toContain("完成");
  });
});

describe("提醒", () => {
  it("没开通知、没有准时权限时说清楚后果", async () => {
    const { text, toggle, button } = await reminder("off");
    expect(text).toContain("现在不会提醒");
    expect(toggle("提醒通知")).toBe("false");
    expect(text).toContain("没开时提醒可能晚几分钟 去开启");
    expect(button("去开启准时提醒")).not.toBe("");
    expect(text).toContain("请在系统设置里允许自启动。 打开系统设置");
    expect(toggle("锁屏显示标题")).toBe("false");
  });

  it("都开着时只写已开启；电脑上整组只有一句", async () => {
    const on = await reminder("on", true);
    expect(on.text).not.toContain("现在不会提醒");
    expect(on.text).toContain("准时提醒 已开启");
    expect([on.toggle("提醒通知"), on.toggle("锁屏显示标题")]).toEqual(["true", "true"]);
    const desktop = await reminder("mobile_only");
    expect(desktop.text).toBe("提醒 只在手机上可用");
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
    const { controller, exporting, hub } = await open(scenario);
    const { entries } = hub.getSnapshot();
    const items = buildCatalog({
      preferences: DEFAULTS, accentName: "", syncValue: "", server: "", tokenSet: false, version: "",
      classic: false, system: [...systemItems(controller.getSnapshot(), entries, false), ...exportItems(exporting.getSnapshot().status)],
    });
    return searchSettings(items, query).map(({ item }) => [item.name, item.value, item.row]);
  };
  it("子页里的几行都能搜到，电脑上没有的不列", async () => {
    expect((await search("on", "系统日历")).slice(0, 2)).toEqual([
      ["系统日历", "已连接", "connector_system_calendar"], ["写进系统日历", "已关闭", "system_export"],
    ]);
    expect(await search("on", "管理连接")).toEqual([["管理连接", "已连接 1 个", "system"]]);
    // 没连接时没有详情，里面的行不列
    expect(await search("off", "助手看")).toEqual([]);
    expect(await search("on", "特殊日")).toContainEqual(["读入特殊日", "已关闭", "system_days"]);
    expect(await search("on", "写进")).toEqual([["写进系统日历", "已关闭", "system_export"]]);
    expect(await search("mobile_only", "写进")).toEqual([]);
    expect(await search("on", "锁屏")).toEqual([["锁屏显示标题", "已关闭", "reminder_show_title"]]);
    expect(await search("on", "助手看")).toEqual([["让助手看系统日程", "已关闭", "system_assistant"]]);
    expect(await search("mobile_only", "锁屏")).toEqual([]);
    expect(await search("mobile_only", "助手看")).toEqual([]);
  });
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
  await s.hub();
  await s.requestConnector("system_calendar");
  await s.connect("system_calendar");
  await s.stop("system_calendar", true);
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
    ["connector_hub"],
    ["connector_request", { id: "system_calendar" }],
    ["connector_connect", { id: "system_calendar" }],
    ["connector_stop", { id: "system_calendar", clear: true }],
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
