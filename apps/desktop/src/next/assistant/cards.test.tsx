import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Draft, EventDraft, SessionSummary, TodoDraft } from "./client";
import { DraftCard } from "./DraftCard";
import { History } from "./History";
import type { DraftState } from "./state";

const now = new Date(2026, 11, 29, 21);
const todo: TodoDraft = {
  item_id: "a", kind: "todo", op: "create", title: "改完开题报告",
  when: { day: "2026-12-30", time: "15:00", relation: "before" },
};
const exam: TodoDraft = {
  item_id: "b", kind: "todo", op: "create", title: "去体检",
  when: { day: "2027-01-01", period: "morning" },
};
const meeting: EventDraft = {
  item_id: "c", kind: "event", op: "create", title: "和导师开会",
  start: "2026-12-30T15:00", end: "2026-12-30T16:00",
};
const draft: Draft = { kind: "items", draft_id: "d", items: [todo, exam, meeting] };
const noop = () => {};

function card(overrides: Partial<DraftState> = {}) {
  return renderToStaticMarkup(
    <DraftCard
      state={{ draft, phase: "pending", excluded: [], ...overrides }}
      now={now}
      onToggle={noop}
      onRevise={noop}
      onConfirm={noop}
      onUndo={noop}
    />
  );
}

function button(html: string, name: string) {
  const buttons = html.match(/<button\b[^>]*>.*?<\/button>/g) ?? [];
  const match = buttons.find((tag) => tag.includes(`>${name}<`));
  expect(match).toBeDefined();
  return match!;
}

describe("等你确认", () => {
  it("全选时显示两个面板、起止时间和合计", () => {
    const html = card();
    expect(html).toContain('<section aria-label="等你确认的内容"');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(3);
    expect(html).toMatch(/>待办<.*改完开题报告.*明天 15:00 前.*去体检.*周五上午/);
    expect(html).toMatch(/>日程<.*和导师开会.*1 小时.*开始.*明天 15:00.*结束.*明天 16:00/);
    expect(html).toMatch(/共 <span[^>]*>3<\/span> 项.*2 条待办 · 1 个日程/);
    expect(button(html, "确认加入")).not.toContain("disabled");
    expect(button(html, "再改改")).not.toContain("disabled");
  });

  it("取消日程后仍保留勾选框，标题和时间一起淡出，合计只含待办", () => {
    const html = card({ excluded: ["c"] });
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(1);
    expect(html).toContain("border-[1.5px] border-[#B4BAC6]");
    expect(html).toMatch(/opacity-45.*>和导师开会<.*opacity-45.*开始.*结束/);
    expect(html).toMatch(/共 <span[^>]*>2<\/span> 项.*>2 条待办</);
    expect(html).not.toContain("1 个日程");
    expect(button(html, "确认加入")).not.toContain("disabled");
  });

  it("全部取消时只禁用确认加入", () => {
    const html = card({ excluded: ["a", "b", "c"] });
    expect(html).toMatch(/共 <span[^>]*>0<\/span> 项/);
    expect(html).not.toContain("aria-pressed=\"true\"");
    expect(button(html, "确认加入")).toContain('disabled=""');
    expect(button(html, "确认加入")).toContain("opacity-45");
    expect(button(html, "再改改")).not.toContain("disabled");
  });

  it("只有修改项被选中时显示确认修改，没有日程就省略整个面板", () => {
    const change: TodoDraft = { ...exam, op: "update", target_id: "exam", when: null };
    const mixed: Draft = { ...draft, kind: "items", items: [todo, change] };
    expect(card({ draft: mixed })).toContain("确认加入");
    const html = card({ draft: mixed, excluded: ["a"] });
    expect(html).not.toContain(">日程<");
    expect(html).toContain("改 1 条");
    expect(button(html, "确认修改")).not.toContain("disabled");
  });

  it("多个日程共用一个面板，分别显示起止时间", () => {
    const second = { ...meeting, item_id: "e", title: "讨论选题" };
    const html = card({ draft: { kind: "items", draft_id: "d", items: [meeting, second] } });
    expect(html).not.toContain(">待办<");
    expect(html.match(/>日程</g)).toHaveLength(1);
    expect(html).toMatch(/和导师开会.*开始.*结束.*讨论选题.*开始.*结束/);
  });

  it("提交时禁用操作，写入失败时在合计下方提示并恢复按钮", () => {
    const html = card({ phase: "committing" });
    expect(button(html, "正在加入…")).toContain('disabled=""');
    expect(button(html, "再改改")).toContain('disabled=""');
    const failed = card({ failed: true });
    expect(failed).toMatch(/2 条待办 · 1 个日程.*没写进去，再试一次.*再改改/);
    expect(button(failed, "确认加入")).not.toContain("disabled");
  });
});

describe("写入与跳转", () => {
  it("已加入的摘要只列选中项，撤销失败时替换副文字", () => {
    const html = card({ phase: "committed", excluded: ["a"] });
    expect(html).toContain("已加入 1 条待办、1 个日程");
    expect(html).toContain("去体检 · 和导师开会");
    expect(html).not.toContain("改完开题报告");
    expect(button(html, "撤销")).not.toContain("disabled");
    expect(button(card({ phase: "undoing" }), "撤销")).toContain('disabled=""');
    const failed = card({ phase: "committed", failed: true });
    expect(failed).toContain("没撤销成功，再试一次");
    expect(failed).not.toContain("和导师开会");
  });

  it("跳转前显示箭头和打开按钮，打开后显示勾并移除按钮", () => {
    const nav: Draft = { draft_id: "n", kind: "navigate", page: "stats" };
    const html = card({ draft: nav });
    expect(html).toMatch(/>统计<.*打开这个页面/);
    expect(html).toContain("M5 12h14");
    expect(button(html, "打开")).not.toContain("disabled");
    expect(button(card({ draft: nav, phase: "committing" }), "打开")).toContain("disabled");
    const opened = card({ draft: nav, phase: "committed" });
    expect(opened).toContain("已打开");
    expect(opened).toContain("M5 12.5l4.5");
    expect(opened).not.toContain("<button");
  });
});

function history(sessions: SessionSummary[] | null, current: string | null = null) {
  return renderToStaticMarkup(
    <History sessions={sessions} current={current} now={now} onPick={noop} onNew={noop} />
  );
}

function session(title: string, day: number, hour: number): SessionSummary {
  return {
    title,
    session_id: title,
    updated_at: new Date(2026, 11, day, hour, 5).toISOString(),
    tags: [{ tone: "result", label: "待办 2" }, { tone: "status", label: "等你确认" }],
  };
}

describe("以前的会话", () => {
  it("加载时只显示底部标题和新会话，加载为空后才显示空态", () => {
    const loading = history(null);
    expect(loading).toMatch(/以前的会话.*新会话/);
    expect(loading).not.toContain("还没有会话");
    expect(loading).not.toContain("as-scroll");
    expect(history([])).toMatch(/还没有会话.*以前的会话.*新会话/);
  });

  it("旧会话在上，当前行用正在聊替换时间，底部标题在列表外", () => {
    const html = history([
      session("开题报告", 29, 19), session("复习安排", 20, 9),
      session("例会", 28, 10), session("采购", 29, 11),
    ], "开题报告");
    expect(html).toMatch(/更早.*复习安排.*12月20日.*昨天.*例会.*10:05.*今天.*采购.*11:05.*开题报告.*正在聊.*以前的会话/);
    expect(html).not.toContain("19:05");
    expect(html).toMatch(/待办 2.*等你确认/);
    expect(html.match(/<button\b/g)).toHaveLength(5);
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("as-glass");
    expect(html.match(/--i:\d+/g)).toEqual(["--i:3", "--i:2", "--i:1", "--i:0"]);
  });

  it("长列表浮现顺序最多延迟到第 8 档", () => {
    const html = history(Array.from({ length: 10 }, (_, i) => session(String(i), 29, i)));
    expect(html.match(/--i:8/g)).toHaveLength(2);
    expect(html).not.toContain("--i:9");
  });
});
