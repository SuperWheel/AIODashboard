/** 毛玻璃渐变跟着画面走：对话展开、点开还没说话、以前的会话、长按小球说话 */
export type VeilView = "chat" | "intro" | "history" | "voice";
type Span = readonly [number, number];

export interface VeilStops {
  /** 三层模糊各自从哪里开始出现、到哪里完全成形，占屏高的百分比 */
  light: Span;
  medium: Span;
  heavy: Span;
  /** 底色怎么变满：和模糊一起到位、缓入缓出且更晚变满、跟着重模糊走的平滑过渡 */
  tint: "linear" | "eased" | "smooth";
}

/** 历史和语音的三层按同一比例排在起止点之间 */
function spread(from: number, to: number): VeilStops {
  const at = (t: number) => Math.round((from + (to - from) * t) * 10) / 10;
  return { light: [from, at(0.3)], medium: [at(0.2), at(0.6)], heavy: [at(0.45), to], tint: "linear" };
}

export const VEIL: Record<VeilView, VeilStops> = {
  chat: { light: [0, 5], medium: [3, 10], heavy: [6, 16], tint: "eased" },
  intro: { light: [0, 5], medium: [0, 7], heavy: [0, 8], tint: "smooth" },
  history: spread(0, 20),
  voice: spread(16, 48),
};

/** 玻璃越过屏顶时 Chromium 会镜像取样，三层各自在屏顶停住。 */
export function introCoverage(top: number, height: number) {
  if (height <= 0 || !Number.isFinite(height) || !Number.isFinite(top)) {
    return { light: 0, medium: 0, heavy: 0 };
  }
  const end = Math.min(height, top) - 14;
  const shift = (percent: number) => Math.max(0, end - height * percent / 100);
  return { light: shift(16), medium: shift(13), heavy: shift(VEIL.intro.heavy[1]) };
}

/** 底色跟随重模糊的范围，对话在 46% 处才到 84%。 */
export function tintStops(view: VeilView): [number, string][] {
  const { tint, light, heavy } = VEIL[view];
  let stops: Span[];
  if (tint === "smooth") {
    // 重模糊遮罩还会乘一次 t，合成后是 0.84 × smoothstep(t)。
    stops = Array.from({ length: 9 }, (_, i) => {
      const t = i / 8;
      return [heavy[1] * t, 0.84 * t * (3 - 2 * t)];
    });
    stops.push([100, 0.96]);
  } else if (tint === "linear") {
    stops = [[light[1], 0], [heavy[1], 0.84], [100, 0.96]];
  } else {
    stops = [[2, 0], [8, 0.05], [14, 0.14], [20, 0.28], [26, 0.45], [32, 0.62], [38, 0.75], [46, 0.84], [100, 0.96]];
  }
  return stops.map(([at, alpha]) => [at, `rgb(244 246 248 / ${alpha})`]);
}
