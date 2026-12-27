import { expect, it } from "vitest";
import { coverColor, DAY_COLORS } from "./color";

it("预设颜色原样用在封面上", () => {
  for (const color of DAY_COLORS) expect(coverColor(color)).toBe(color);
});

it("太浅的自选颜色会压深，坏的色值退回默认", () => {
  expect(coverColor("#FFF3B0")).not.toBe("#FFF3B0");
  expect(coverColor("#FFFFFF")).toMatch(/^#[0-9A-F]{6}$/);
  expect(coverColor("red")).toBe(DAY_COLORS[0]);
});
