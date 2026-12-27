import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { WEEK_STARTS } from "./catalog";
import { ChoiceDialog } from "./Dialog";
import { SyncDialog } from "./SyncDialog";

// 只核对服务端输出，跳过浏览器布局副作用。
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const config = { url: "https://sync.example.com", token_set: true };
const sync = (focus: "token" | "server" | null) =>
  renderToStaticMarkup(
    <SyncDialog config={config} focus={focus} onSave={async () => {}} onClose={() => {}} />,
  );

describe("设置弹窗", () => {
  it("关闭时不渲染表单，打开时只有对应的输入框自动聚焦", () => {
    expect(sync(null)).toBe("");
    for (const focus of ["server", "token"] as const) {
      const html = sync(focus);
      const fields = html.match(/<input[^>]*>/g) ?? [];
      expect(html).toContain('aria-modal="true"');
      expect(html).toContain('aria-label="同步服务器"');
      expect(fields.filter((field) => field.includes("autofocus"))).toEqual([
        fields[focus === "server" ? 0 : 1],
      ]);
      expect(fields[0]).toContain(`value="${config.url}"`);
      expect(fields[1]).toContain('type="password"');
      expect(fields[1]).toContain('value=""');
    }
  });

  it("单选弹窗保留标题、选中状态和行反馈", () => {
    const html = renderToStaticMarkup(
      <ChoiceDialog open title="每周第一天" options={WEEK_STARTS} value={6}
        onChoose={() => {}} onClose={() => {}} />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="每周第一天"');
    expect(html.match(/data-press="row"/g)).toHaveLength(2);
    expect(html.match(/aria-pressed="(true|false)"/g)).toEqual([
      'aria-pressed="false"', 'aria-pressed="true"',
    ]);
  });
});
