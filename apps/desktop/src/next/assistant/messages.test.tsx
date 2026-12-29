import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ResultCard } from "./client";
import type { AssistantController } from "./controller";
import { Conversation, messageText } from "./Conversation";
import { History } from "./History";
import { MessageMenu } from "./MessageMenu";
import type { ProcessState, StepState } from "./process";
import type { AssistantMessage, Message } from "./state";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const NOW = new Date(2026, 11, 26, 19, 24);
const reply = (patch: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id: "a1", role: "assistant", text: "找到 2 条。", status: "done", results: [], ...patch,
});
const asked: Message = { id: "u1", role: "user", text: "找一下跟体检有关的" };
const render = (messages: Message[]) =>
  renderToStaticMarkup(<Conversation messages={messages} grow={0} now={NOW} controller={{} as AssistantController} />);

it("自己发的和助手的回复能长按，卡片和还在想的不能", () => {
  const card: ResultCard = {
    result_id: "r1", action: "todo.search", title: "找到的待办", rows: [{ title: "去体检", text: null, url: null }], more: 0, url: null,
  };
  const html = render([asked, reply({ results: [card] })]);
  expect(html.match(/as-msg/g)).toHaveLength(2);
  // 三段都会跟着变淡，卡片那段不带长按
  expect(html.match(/data-part/g)).toHaveLength(3);
  expect(html.slice(html.lastIndexOf("data-part"))).toContain("去体检");

  const thinking = render([asked, reply({ text: "", status: "thinking" })]);
  expect(thinking.match(/as-msg/g)).toHaveLength(1);
  expect(thinking.match(/data-part/g)).toHaveLength(2);
});

it("长对话只让末尾九条参与入场，渐隐蒙版包住滚动视口", () => {
  const html = render(Array.from({ length: 32 }, (_, i) => ({ ...asked, id: String(i) })));
  expect(html.match(/as-rise/g)).toHaveLength(9);
  expect(html.match(/as-msg/g)).toHaveLength(32);
  // 入场期间留着各自的层，等全部浮现完再撤
  expect(html.match(/as-keep/g)).toHaveLength(9);
  expect(html).toMatch(/as-log-clip[^>]*mask-image:[^>]*><div role="log"/);
});

it("复制的是界面上看到的那几句", () => {
  expect(messageText(asked, NOW)).toBe("找一下跟体检有关的");
  expect(messageText(reply(), NOW)).toBe("找到 2 条。");
  expect(messageText(reply({ text: "查到一半", status: "error", error: { text: "没连上" } }), NOW)).toBe("查到一半\n没连上");
  expect(messageText(reply({ text: "", status: "streaming" }), NOW)).toBe("");
});

const LIST = "**今天（2026-12-28）的待办**\n- 弹窗页和商业化埋点（全天）\n1. 看[文档](https://a.test/x)";

it("助手的回复按 Markdown 显示，自己发的保持原样", () => {
  const html = render([{ ...asked, text: LIST }, reply({ text: LIST })]);
  const [mine, theirs] = html.split("as-reply-line");
  expect(mine).toContain("**今天（2026-12-28）的待办**\n- 弹窗页");
  expect(theirs).toContain('<p class="as-md-line"><strong>今天（2026-12-28）的待办</strong></p>');
  expect(theirs).toContain('<li data-mark="•"><div class="as-md-line">弹窗页和商业化埋点（全天）</div></li>');
  expect(theirs).toMatch(/<a href="https:\/\/a\.test\/x" target="_blank" rel="noreferrer noopener"[^>]*>文档<\/a>/);
  expect(theirs).not.toMatch(/\*\*|\]\(/);
});

it("回复里的 HTML 和不安全的链接只显示文字", () => {
  const html = render([reply({ text: '<img src=x onerror="alert(1)"> [点我](javascript:alert(1))' })]);
  expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; 点我");
  expect(html).not.toMatch(/<img src=x|<a |javascript:/);
});

it("复制的回复不带 Markdown 符号", () => {
  expect(messageText(reply({ text: LIST }), NOW)).toBe("今天（2026-12-28）的待办\n弹窗页和商业化埋点（全天）\n1. 看文档");
  expect(messageText({ ...asked, text: LIST }, NOW)).toBe(LIST);
});

const step = (over: Partial<StepState>): StepState => ({ step_id: "s1", kind: "thinking", status: "done", elapsed_ms: 8000, at: 0, ...over });
const process = (status: ProcessState["status"], ...steps: StepState[]): ProcessState => ({ status, startedAt: 0, elapsed_ms: 12_000, steps });
const answering = (status: StepState["status"]) => step({ step_id: "s3", kind: "answer", status });
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

it("还没有步骤时是三个点，有了步骤换成过程", () => {
  const waiting = render([asked, reply({ text: "", status: "thinking", process: process("running") })]);
  expect(waiting).toContain("助手正在想");
  const thinking = render([asked, reply({ text: "", status: "thinking", process: process("running", step({ status: "running", text: "先查" })) })]);
  expect(thinking).not.toContain("助手正在想");
  expect(plain(thinking)).toContain("正在思考");
});

it("一步做完、下一步还没来时有三个点，不像卡住", () => {
  const html = render([asked, reply({ text: "", status: "thinking", process: process("running", step({})) })]);
  expect(plain(html)).toContain("已思考");
  expect(html).toContain("助手正在想");
});

it("有过程的回答仍按 Markdown 显示、能长按，正在出字时末尾有光标", () => {
  const live = render([reply({ text: "- 找到**两条**", status: "streaming", process: process("running", step({}), answering("running")) })]);
  expect(live).toContain("<strong>两条</strong><span aria-hidden");
  expect(live.match(/as-msg/g)).toHaveLength(1);
  const done = render([reply({ text: "- 找到**两条**", process: process("completed", step({}), answering("done")) })]);
  expect(done).toContain("<strong>两条</strong></div>");
  expect(plain(done)).toContain("已完成 · 用时 12 秒");
});

it("只有思考时停下：只写已停止，不补别的话，也没有可以复制的", () => {
  const stopped = reply({ text: "", process: process("stopped", step({ status: "stopped", text: "先查" })) });
  expect(plain(render([asked, stopped]))).toBe("找一下跟体检有关的 已停止 · 用时 12 秒");
  expect(messageText(stopped, NOW)).toBe("");
});

it("停在加粗中间：没闭合的星号不露出来", () => {
  const stopped = reply({ text: "完成了 **0", process: process("stopped", step({}), step({ step_id: "b", kind: "answer", status: "stopped" })) });
  expect(render([asked, stopped])).not.toContain("**");
});

it("出错时过程留在屏幕上，下面是原因和重试", () => {
  const failed = reply({ text: "", status: "error", error: { text: "没连上。" }, process: process("failed", step({})) });
  expect(plain(render([asked, failed]))).toMatch(/已思考 · 8 秒 没连上。 重试$/);
});

it("菜单只有复制和选择文本两项", () => {
  const noop = () => {};
  const html = renderToStaticMarkup(
    <MessageMenu open anchor={{ current: null }} side="user" onCopy={noop} onSelect={noop} onClose={noop} />
  );
  expect(html).toContain('role="menu"');
  expect(html.match(/role="menuitem"/g)).toHaveLength(2);
  expect(html.replace(/<[^>]+>/g, " ").trim().split(/\s+/)).toEqual(["复制", "选择文本"]);
});

it("以前的会话：只有标题的卡片，标题在卡片里垂直居中", () => {
  const session = { session_id: "s1", title: "你好", updated_at: NOW.toISOString(), tags: [] };
  const html = renderToStaticMarkup(
    <History sessions={[session]} current={null} now={NOW} onPick={() => {}} onNew={() => {}} />
  );
  const card = html.match(/<button[^>]*class="([^"]*min-h-\[66px\][^"]*)"/)![1];
  expect(card.split(" ")).toEqual(expect.arrayContaining(["flex-col", "justify-center"]));
});
