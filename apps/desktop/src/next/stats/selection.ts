/** 页面上同时只开一个小窗，记下是哪张图的哪一项，以及尖角指着的位置。 */
export interface Selection {
  chart: string;
  id: string;
  /** 相对图表容器的坐标 */
  x: number;
  y: number;
  /** 图表容器的宽度，小窗靠边时用来往里收 */
  width: number;
}

export interface SelectProps {
  /** 只会收到属于自己这张图的选中项 */
  selected: Selection | null;
  onSelect: (selection: Selection | null) => void;
}

/** 带这个属性的元素自己处理点击；点在别处就收起小窗。 */
export const KEEP_OPEN = { "data-stats-keep": "" };
export const KEEP_OPEN_SELECTOR = "[data-stats-keep]";
