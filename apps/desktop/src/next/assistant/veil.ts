/** 毛玻璃渐变跟着画面走：对话展开、点开还没说话、以前的会话、长按小球说话 */
export type VeilView = "chat" | "intro" | "history" | "voice";
type Span = readonly [number, number];

export interface VeilStops {
  /** 三层模糊各自从哪里开始出现、到哪里完全成形，占屏高的百分比 */
  light: Span;
  medium: Span;
  heavy: Span;
  /** 底色是和模糊一起到位，还是缓入缓出、比模糊晚变满 */
  tint: "linear" | "eased";
}

/** 除了对话展开，其他画面的三层按同一比例排在起止点之间 */
function spread(from: number, to: number): VeilStops {
  const at = (t: number) => Math.round((from + (to - from) * t) * 10) / 10;
  return { light: [from, at(0.3)], medium: [at(0.2), at(0.6)], heavy: [at(0.45), to], tint: "linear" };
}

export const VEIL: Record<VeilView, VeilStops> = {
  chat: { light: [0, 5], medium: [3, 10], heavy: [6, 16], tint: "eased" },
  intro: spread(22, 56),
  history: spread(0, 20),
  voice: spread(16, 48),
};

/** 底色跟随重模糊的范围，对话在 46% 处才到 84%。 */
export function tintStops(view: VeilView): [number, string][] {
  const { tint, light, heavy } = VEIL[view];
  const stops: Span[] = tint === "linear"
    ? [[light[1], 0], [heavy[1], 0.84], [100, 0.96]]
    : [[2, 0], [8, 0.05], [14, 0.14], [20, 0.28], [26, 0.45], [32, 0.62], [38, 0.75], [46, 0.84], [100, 0.96]];
  return stops.map(([at, alpha]) => [at, `rgb(244 246 248 / ${alpha})`]);
}
