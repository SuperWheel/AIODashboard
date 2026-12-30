import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AppIcon } from "./AppIcon";

it("有图片画图片，没有时画灰底和字形；圆角跟着边长", () => {
  const image = renderToStaticMarkup(<AppIcon id="system_calendar" glyph="calendar" size={56} />);
  expect(image).toContain("<img");
  expect(image).toContain("border-radius:15px");
  const glyph = renderToStaticMarkup(<AppIcon id="system_todo" glyph="todo" size={44} />);
  expect(glyph).not.toContain("<img");
  expect(glyph).toContain("<svg");
  expect(glyph).toContain("border-radius:12px");
  // 没见过的字形也有得画
  expect(renderToStaticMarkup(<AppIcon id="x" glyph="?" size={64} />)).toContain("<svg");
});
