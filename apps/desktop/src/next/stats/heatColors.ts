import type { HeatLevel } from "../model/types";

const tint = (percent: number) => `color-mix(in srgb, var(--ac) ${percent}%, #fff)`;

/** 周和月的格子大，颜色浅一些；下标是档位。 */
export const SOFT_HEAT: Record<HeatLevel, string> = {
  0: "rgb(20 24 33 / 0.05)",
  1: tint(11),
  2: tint(23),
  3: tint(37),
  4: tint(53),
};

/** 全年的格子只有几像素，颜色要深才看得清。 */
export const DEEP_HEAT: Record<HeatLevel, string> = {
  0: "rgb(20 24 33 / 0.08)",
  1: tint(24),
  2: tint(48),
  3: tint(74),
  4: "var(--ac)",
};

export const DEEP_HEAT_FUTURE = "rgb(20 24 33 / 0.035)";

export const legendColors = (heat: Record<HeatLevel, string>) => [heat[1], heat[2], heat[3], heat[4]];
