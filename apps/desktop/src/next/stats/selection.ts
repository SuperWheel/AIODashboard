import type { ReactNode } from "react";
import type { Rect } from "../motion/overlay";

/** 同一张图里切换选中项时，共用一个小窗。 */
export interface Selection {
  chart: string;
  id: string;
  anchor: HTMLElement | Rect;
  bounds: Rect;
  label: string;
  width: number;
  roomy?: boolean;
  content: ReactNode;
}

export interface SelectProps {
  selected: Selection | null;
  onSelect: (selection: Selection | null) => void;
}

export const KEEP_OPEN = { "data-stats-keep": "" };
export const KEEP_OPEN_SELECTOR = "[data-stats-keep]";
