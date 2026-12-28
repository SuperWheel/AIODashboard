import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { History } from "./History";

const NOW = new Date(2026, 11, 26, 19, 24);

it("以前的会话：只有标题的卡片，标题在卡片里垂直居中", () => {
  const session = { session_id: "s1", title: "你好", updated_at: NOW.toISOString(), tags: [] };
  const html = renderToStaticMarkup(
    <History sessions={[session]} current={null} now={NOW} onPick={() => {}} onNew={() => {}} />
  );
  const card = html.match(/<button[^>]*class="([^"]*min-h-\[66px\][^"]*)"/)![1];
  expect(card.split(" ")).toEqual(expect.arrayContaining(["flex-col", "justify-center"]));
});
