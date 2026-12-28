import { isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Sheet, SheetContent, sheetItems } from "./ui";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

it("首帧跳过空子项，补挂后前两项的显式和隐式 key 不变", () => {
  const children = [false, <input key="title" />, null, <textarea />, <input type="file" />];
  const first = sheetItems(children, false);
  const all = sheetItems(children, true);
  const keys = (items: typeof first) => items.map((item) => isValidElement(item) && item.key);
  expect(first).toHaveLength(2);
  expect(all).toHaveLength(3);
  expect(keys(first)).toEqual(keys(all).slice(0, 2));
  expect(new Set(keys(first)).size).toBe(2);
  expect(sheetItems(<input />, false)).toHaveLength(1);
});

function renderSheet(deferBody?: boolean) {
  const noop = () => {};
  return renderToStaticMarkup(
    <Sheet title="测试" onClose={noop} deferBody={deferBody}>
      <SheetContent title="测试" canSave onSave={noop} onClose={noop}>
        <div>第一项</div>
        <div>第二项</div>
        <div>第三项</div>
        <div>第四项</div>
      </SheetContent>
    </Sheet>,
  );
}

it("静态渲染直接输出标题栏和全部表单项", () => {
  expect(renderSheet()).toMatch(/<h2[^>]*>测试<.*第一项.*第二项.*第三项.*第四项/);
});

it("有 window 时首次只输出标题栏和前两项，切换类型时直接挂齐", () => {
  vi.stubGlobal("window", {});
  try {
    const first = renderSheet();
    expect(first).toMatch(/<h2[^>]*>测试<.*第一项.*第二项/);
    expect(first).not.toContain("第三项");
    expect(first).not.toContain("第四项");
    expect(renderSheet(false)).toMatch(/第一项.*第二项.*第三项.*第四项/);
  } finally {
    vi.unstubAllGlobals();
  }
});
