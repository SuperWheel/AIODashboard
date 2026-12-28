import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ResultCard } from "./client";
import type { AssistantController } from "./controller";
import { Conversation, messageText } from "./Conversation";
import { History } from "./History";
import { MessageMenu } from "./MessageMenu";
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

it("复制的是界面上看到的那几句", () => {
  expect(messageText(asked, NOW)).toBe("找一下跟体检有关的");
  expect(messageText(reply(), NOW)).toBe("找到 2 条。");
  expect(messageText(reply({ text: "查到一半", status: "error", error: { text: "没连上" } }), NOW)).toBe("查到一半\n没连上");
  expect(messageText(reply({ text: "", status: "streaming" }), NOW)).toBe("");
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
