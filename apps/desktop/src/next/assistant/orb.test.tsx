import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { MotionOrb, OrbAvatar } from "./Orb";

it("悬浮球整体换色，光瓣和声波两种形态都算在内", () => {
  for (const voice of [false, true]) {
    const html = renderToStaticMarkup(<MotionOrb voice={voice} />);
    expect(html).toMatch(/^<span class="ago-orb as-orb-tint"/);
    expect(html.match(/as-orb-tint/g)).toHaveLength(1);
  }
});

it("头像只有图片换色，主题色投影留在外层", () => {
  const html = renderToStaticMarkup(<OrbAvatar size={32} />);
  const [wrapper, image] = html.match(/<(?:span|img)[^>]*>/g)!;
  expect(wrapper).toContain("box-shadow");
  expect(wrapper).not.toContain("as-orb-tint");
  expect(image).toContain("as-orb-tint");
  expect(image).not.toContain("box-shadow");
});
