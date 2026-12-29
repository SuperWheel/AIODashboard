import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ComposerAction, composerMode, tooSoon, type ComposerMode } from "./ComposerAction";

describe("输入框右边的按钮", () => {
  it("有字总是发送，空着时看是不是在生成", () => {
    expect(composerMode("", false)).toBe("add");
    expect(composerMode("  \n", true)).toBe("stop");
    expect(composerMode("再问一句", true)).toBe("send");
    expect(composerMode("", false, true)).toBe("send");
    expect(composerMode("", false, true, true)).toBe("close");
  });

  it("刚变样时的点击不算，发送除外", () => {
    expect(tooSoon("stop", 399)).toBe(true);
    expect(tooSoon("add", 100)).toBe(true);
    expect(tooSoon("stop", 400)).toBe(false);
    expect(tooSoon("send", 0)).toBe(false);
  });

  function press(mode: ComposerMode) {
    const on = { onAdd: vi.fn(), onStop: vi.fn(), onSend: vi.fn() };
    let tree: ReactNode;
    function Probe() {
      tree = ComposerAction({ mode, ...on });
      return null;
    }
    renderToStaticMarkup(<Probe />);
    if (!isValidElement(tree)) throw new Error("没有按钮");
    (tree as ReactElement<{ onClick(): void }>).props.onClick();
    return on;
  }

  it("一开始就是这个样子时，第一下就有效", () => {
    expect(press("stop").onStop).toHaveBeenCalledOnce();
    expect(press("add").onAdd).toHaveBeenCalledOnce();
    expect(press("send").onSend).toHaveBeenCalledOnce();
  });

  it("读屏名称跟着变", () => {
    const html = (mode: ComposerMode) =>
      renderToStaticMarkup(<ComposerAction mode={mode} onStop={() => {}} onSend={() => {}} />);
    expect(html("stop")).toContain('aria-label="停止"');
    expect(html("send")).toContain('aria-label="发送"');
    expect(html("add")).toContain('aria-label="新建待办"');
  });

  it("有菜单时读屏知道它会打开什么、开着没有", () => {
    const html = (mode: ComposerMode, held = false) =>
      renderToStaticMarkup(<ComposerAction mode={mode} menu held={held} onStop={() => {}} onSend={() => {}} />);
    expect(html("add")).toContain('aria-label="添加图片或文件" aria-haspopup="dialog" aria-expanded="false"');
    expect(html("close")).toContain('aria-label="收起菜单" aria-expanded="true"');
    expect(html("send")).not.toContain("aria-expanded");
    expect(html("send", true)).toContain('aria-disabled="true"');
  });
});
