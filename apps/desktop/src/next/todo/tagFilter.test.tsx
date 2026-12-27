import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MotionRoot } from "../motion";
import TagFilterBar from "./TagFilterBar";

const tag = { id: "t", name: "学习", color: "#4C97D8", sort_order: 0, created_at: "", updated_at: "", deleted_at: null };
const bar = (all: number | null, count: number) => renderToStaticMarkup(
  <MotionRoot>
    <TagFilterBar
      all={all} tags={count ? [{ tag, open: count }] : []} selected={null} onSelect={() => {}}
      canAdd={all !== null && !count} adding={false} onAdd={() => {}}
    />
  </MotionRoot>,
);

describe("标签栏", () => {
  it("没有标签、没有待办时，「全部」还在，旁边是「添加标签」", () => {
    expect(bar(0, 0)).toContain('aria-label="全部，还有 0 件"');
    expect(bar(0, 0)).toContain('aria-label="添加标签"');
  });
  it("有标签时、还没读到时，都不显示「添加标签」", () => {
    expect(bar(3, 2)).not.toContain("添加标签");
    expect(bar(null, 0)).toContain('aria-label="全部"');
    expect(bar(null, 0)).not.toContain("添加标签");
  });
});
