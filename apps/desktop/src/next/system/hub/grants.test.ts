import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportStatus } from "../exportTypes";
import { iconFor } from "../icons";
import {
  calendarFacts, calendarToggles, clearText, entryLine, gapSummary, groupEntries, hubValue, NO_FACTS, stopText,
} from "./grants";
import { noteSynced, syncedAt, syncedText } from "./synced";
import type { Grant, HubEntry, Phase } from "./types";

const grant = (id: string, name: string, access: Grant["access"] = "granted"): Grant =>
  ({ id, name, purpose: "", effect: `${name}的后果`, icon: "eye", required: id === "read", access });
const entry = (name: string, phase: Phase, grants: Grant[] = [], patch: Partial<HubEntry> = {}): HubEntry =>
  ({ id: name, name, summary: "", glyph: "link", note: null, phase, state: "on", grants, written: 0, ...patch });

describe("列表", () => {
  it("还不支持的不显示：可连接可能是空的，两张卡都可能是空的", () => {
    const soon = entry("c", "unsupported");
    const on = entry("b", "connected");
    expect(groupEntries([on, soon])).toEqual({ connected: [on], rest: [] });
    expect(groupEntries([soon])).toEqual({ connected: [], rest: [] });
    expect(groupEntries([])).toEqual({ connected: [], rest: [] });
  });

  it("只有连着的进「已连接」，停用的和别的都在「可连接」，顺序不变", () => {
    const list = [entry("a", "paused"), entry("b", "connected"), entry("c", "available"), entry("d", "connected")];
    const { connected, rest } = groupEntries(list);
    expect([connected, rest].map((part) => part.map(({ name }) => name))).toEqual([["b", "d"], ["a", "c"]]);
  });

  it.each<[Phase[], string]>([
    [["connected", "connected", "unsupported"], "已连接 2 个"],
    [["available", "unsupported"], "还没有连接"],
    [["paused"], "还没有连接"],
    [["mobile_only", "unsupported"], "只在手机上可用"],
    [[], "还没有连接"],
  ])("设置页那一行：%s 写「%s」", (phases, want) => {
    expect(hubValue(phases.map((phase) => entry("a", phase)))).toBe(want);
  });
  it("还没读到时什么都不写", () => expect(hubValue(null)).toBe(""));

  it("缺口只算已连接的，名字连起来", () => {
    const [read, write] = [grant("read", "读", "denied"), grant("write", "写", "blocked")];
    expect(gapSummary([
      entry("甲", "connected", [read, write]), entry("乙", "connected", [grant("read", "看")]),
      entry("丙", "connected", [grant("read", "看", "unasked")]), entry("丁", "available", [read]),
    ])).toEqual({ count: 3, text: "甲 · 读、写、丙 · 看" });
    expect(gapSummary([entry("乙", "connected", [grant("read", "看")])]).count).toBe(0);
  });
});

describe("那一行的一句话", () => {
  it("缺授权 → 重新选日历 → 等决定 → 没读出来 → 同步过 → 正常", () => {
    const facts = { reselect: true, pending: "有 4 条要你决定", trouble: "没有读出来", synced: "2 分钟前同步过" };
    const short = entry("a", "connected", [grant("read", "读"), grant("write", "写", "denied")]);
    const full = entry("a", "connected", [grant("read", "读")]);
    expect(entryLine(short, facts)).toEqual({ text: "写没开，写的后果", care: true });
    expect(entryLine(full, facts)).toEqual({ text: "手机上的日历有变化，要重新选", care: true });
    expect(entryLine(full, { ...facts, reselect: false })).toEqual({ text: "有 4 条要你决定", care: true });
    expect(entryLine(full, { ...facts, reselect: false, pending: "" })).toEqual({ text: "没有读出来", care: true });
    expect(entryLine(full, { ...NO_FACTS, synced: facts.synced })).toEqual({ text: "2 分钟前同步过", care: false });
    expect(entryLine(full)).toEqual({ text: "正常", care: false });
    expect(entryLine({ ...full, state: "error" }).care).toBe(true);
  });

  it("显示关着时，要重新选日历的事不提", () => {
    const calendar = { id: "", name: "", summary: "", note: null, state: "off" as const,
      settings: { show: false, assistant: false, calendars: [], needs_reselect: true } };
    expect(calendarFacts(calendar, null, null)).toEqual(NO_FACTS);
    expect(calendarFacts(null, { state: "paused", paused: "disconnected", missing: [], deletes: [], conflicts: [], notes: [] } as unknown as ExportStatus, null).trouble)
      .toContain("暂停写入");
    // 只开了读入特殊日
    expect(calendarFacts(null, { state: "off", paused: "unavailable", missing: [], deletes: [] } as unknown as ExportStatus, null).trouble)
      .toBe("系统日历没有读出来");
  });

  it("显示开着却一个日历都没选，不能说正常", () => {
    const calendar = { id: "", name: "", summary: "", note: null, state: "on" as const,
      settings: { show: true, assistant: false, calendars: [] as string[], needs_reselect: false } };
    expect(calendarFacts(calendar, null, null).trouble).toBe("还没选日历，现在读不到日程");
    calendar.settings.calendars = ["1"];
    expect(calendarFacts(calendar, null, null).trouble).toBe("");
  });
});

describe("开关", () => {
  const both = { grants: [grant("read", "读取日历"), grant("write", "修改日历")] };
  const readonly = { grants: [grant("read", "读取日历"), grant("write", "修改日历", "denied")] };
  const on = { show: true, assistant: true };
  it("授权都有时照实显示", () => {
    expect(calendarToggles(both, on, true, true, false)).toEqual({
      show: { on: true, disabled: false }, write: { on: true, disabled: false },
      days: { on: false, disabled: false }, assistant: { on: true, disabled: false },
    });
  });
  it("缺哪一项就写先开哪一项，显示为关", () => {
    const { show, write, days } = calendarToggles(readonly, on, true, true, true);
    expect(show.on).toBe(true);
    for (const state of [write, days]) {
      expect(state).toEqual({ on: false, disabled: true, note: "先开启「修改日历」才能打开" });
    }
    const none = calendarToggles({ grants: [grant("read", "读取日历", "blocked")] }, on, false, true, true);
    for (const state of Object.values(none)) {
      expect(state).toEqual({ on: false, disabled: true, note: "先开启「读取日历」才能打开" });
    }
  });
  it("助手要先显示系统日程；还没读到时都不能动", () => {
    expect(calendarToggles(both, { show: false, assistant: false }, false, false, false).assistant)
      .toEqual({ on: false, disabled: true, note: "先打开「在日历里显示系统日程」" });
    expect(Object.values(calendarToggles(both, null, false, null, null)).every(({ disabled }) => disabled)).toBe(true);
  });
});

it("停用和断开前写清条数；停用着的要先重新连接才删得掉写过去的", () => {
  const some = entry("系统日历", "connected", [], { written: 7 });
  expect(stopText(some)).toBe("停用后不再读写系统日历。已经写过去的 7 条会留着，提醒改由 AIOlist 弹。");
  expect(clearText(some, true)).toContain("删掉 AIOlist 写过去的 7 条，找不回来。你自己建的日程不动");
  expect(clearText(some, false)).toBe("以前写过去的 7 条会留在系统日历里。要一起删掉，先打开「写进系统日历」再断开。");
  expect(clearText({ ...some, phase: "paused" }, false)).toContain("先重新连接、打开「写进系统日历」再断开");
  expect(clearText({ ...some, written: 0 }, false)).not.toContain("0 条");
});

describe("同步时间", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    });
  });
  it("没有记录就不写；存坏了当没有", () => {
    expect(syncedText(syncedAt("a"), Date.now())).toBeNull();
    localStorage.setItem("aio-next-synced:a", "坏的");
    expect(syncedAt("a")).toBeNull();
  });
  it("只记时间，按过去多久写", () => {
    noteSynced("a");
    const at = syncedAt("a")!;
    expect(localStorage.getItem("aio-next-synced:a")).toMatch(/^\d+$/);
    expect(syncedText(at, at + 2 * 60_000)).toBe("2 分钟前同步过");
  });
});

describe("应用图标", () => {
  it("有图的给图，没有的给空", () => {
    expect(iconFor("system_calendar")).toMatch(/system_calendar.*\.png/);
    expect(iconFor("dingtalk")).toMatch(/dingtalk.*\.png/);
    expect(iconFor("system_todo")).toBeNull();
  });
});
