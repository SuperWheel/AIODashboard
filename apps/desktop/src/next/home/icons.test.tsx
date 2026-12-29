import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import BottomNav from "../shell/BottomNav";
import { CalendarIcon } from "./icons";

it("日程的图标和底栏的日历是同一枚", () => {
  const inside = (svg: string) => svg.replace(/^<svg[^>]*>|<\/svg>$/g, "");
  const icon = renderToStaticMarkup(<CalendarIcon size={24} />);
  expect(icon).toContain('width="24"');
  expect(inside(icon).match(/<(rect|path)/g)).toHaveLength(3);
  expect(renderToStaticMarkup(<BottomNav page="home" onNavigate={() => {}} />)).toContain(inside(icon));
});
