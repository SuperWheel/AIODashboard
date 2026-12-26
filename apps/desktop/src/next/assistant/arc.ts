/**
 * 录音条与上方两段按钮的几何，来自画板 GlassAgentVoiceSwipe（358 × 154）。
 * bulge 从 0（54px 高的胶囊）到 1（中间鼓起 26px）；两端高度始终不变。
 * 取消与编辑的中线是弧顶上移 35px，所以任何鼓起程度下都与录音条平行。
 */
export const ARC_HEIGHT = 154;
export const BAR_HEIGHT = 54;
/** 按钮的厚度，画成这么粗的圆头线 */
export const LOBE_THICKNESS = 50;

const R = BAR_HEIGHT / 2;
/** 完全鼓起时弧在两端的切线斜率。画板宽 358 时中点正好升高 26px */
const RISE = 26;
const LOBE_INSET = 25;
const LOBE_CENTER_GAP = 31;
const LOBE_LIFT = 35;
const STEPS = 28;

export interface LobeLabel {
  x: number;
  y: number;
  /** 度，顺时针为正 */
  angle: number;
}
export interface ArcGeometry {
  bar: string;
  cancel: { path: string; label: LobeLabel };
  edit: { path: string; label: LobeLabel };
}

/** 端部切线角。中点升高 = R(1-cosθ) + (半宽 - R + R·sinθ)·tanθ/2，对 θ 二分求解 */
function endAngle(width: number, rise: number): number {
  const half = width / 2;
  let lo = 0;
  let hi = Math.PI / 3;
  for (let i = 0; i < 40; i++) {
    const t = (lo + hi) / 2;
    const h = (half - R + R * Math.sin(t)) * (Math.tan(t) / 2) - R * (1 - Math.cos(t));
    if (h < rise) lo = t;
    else hi = t;
  }
  return (lo + hi) / 2;
}

export function arcGeometry(width: number, bulge: number): ArcGeometry {
  const half = width / 2;
  const theta = endAngle(width, RISE * bulge);
  const bottom = ARC_HEIGHT;
  const cy = bottom - R;
  const endX = R - R * Math.sin(theta);
  const endY = cy - R * Math.cos(theta);
  const slope = Math.tan(theta);
  const reach = half - endX;
  const peak = endY - (reach * slope) / 2;
  const k = slope / (2 * reach);
  const n = (v: number) => v.toFixed(2);

  const top = (x: number) => peak + k * (x - half) ** 2;
  const lobe = (from: number, to: number) => {
    const points = Array.from({ length: STEPS + 1 }, (_, i) => {
      const x = from + ((to - from) * i) / STEPS;
      return `${n(x)},${n(top(x) - LOBE_LIFT)}`;
    });
    const x = (from + to) / 2;
    return {
      path: `M${points.join(" L")}`,
      label: {
        x,
        y: top(x) - LOBE_LIFT,
        angle: (Math.atan(2 * k * (x - half)) * 180) / Math.PI,
      },
    };
  };

  return {
    bar:
      `M${n(R)},${bottom} A${R},${R} 0 0 1 ${n(endX)},${n(endY)} ` +
      `Q${n(half)},${n(endY - reach * slope)} ${n(width - endX)},${n(endY)} ` +
      `A${R},${R} 0 0 1 ${n(width - R)},${bottom} Z`,
    cancel: lobe(LOBE_INSET, half - LOBE_CENTER_GAP),
    edit: lobe(half + LOBE_CENTER_GAP, width - LOBE_INSET),
  };
}
