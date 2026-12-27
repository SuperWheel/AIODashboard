/** 折线图的坐标换算和平滑曲线，数值与画板一致。 */
export interface Point {
  x: number;
  y: number;
}

const STEPS = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100];

/** 从 0 起的四条刻度线，最上面一条不低于最大值。 */
export function countTicks(max: number): number[] {
  const need = Math.max(max, 1) / 3;
  let scale = 1;
  while (STEPS[STEPS.length - 1] * scale < need) scale *= 10;
  const step = STEPS.find((s) => s * scale >= need)! * scale;
  return [0, step, step * 2, step * 3];
}

/** 百分比的刻度：都在 60 以上时从 60 起，曲线的起伏才看得出来。 */
export function percentTicks(min: number): number[] {
  return min >= 60 ? [60, 80, 100] : [0, 50, 100];
}

export function scaleY(value: number, ticks: number[], top: number, bottom: number): number {
  const low = ticks[0];
  const high = ticks[ticks.length - 1];
  return bottom - ((value - low) / (high - low)) * (bottom - top);
}

export function slotX(index: number, count: number, left: number, right: number): number {
  return count <= 1 ? (left + right) / 2 : left + ((right - left) * index) / (count - 1);
}

export function nearestIndex(xs: number[], x: number): number {
  let best = -1;
  xs.forEach((v, i) => {
    if (best < 0 || Math.abs(v - x) < Math.abs(xs[best] - x)) best = i;
  });
  return best;
}

const fixed = (n: number) => n.toFixed(1);

/** 单调三次曲线：平滑，但不会冲过相邻两点，所以不会画到 0 以下或最大值以上。 */
export function smoothPath(points: Point[]): string {
  if (points.length === 0) return "";
  const slopes: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    slopes.push((points[i + 1].y - points[i].y) / (points[i + 1].x - points[i].x));
  }
  const tangents = points.map((_, i) => {
    if (i === 0) return slopes[0] ?? 0;
    if (i === points.length - 1) return slopes[i - 1];
    return slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2;
  });
  slopes.forEach((slope, i) => {
    if (slope === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
      return;
    }
    const length = Math.hypot(tangents[i] / slope, tangents[i + 1] / slope);
    if (length > 3) {
      tangents[i] *= 3 / length;
      tangents[i + 1] *= 3 / length;
    }
  });
  let path = `M${fixed(points[0].x)} ${fixed(points[0].y)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const third = (b.x - a.x) / 3;
    path +=
      ` C${fixed(a.x + third)} ${fixed(a.y + tangents[i] * third)}` +
      ` ${fixed(b.x - third)} ${fixed(b.y - tangents[i + 1] * third)}` +
      ` ${fixed(b.x)} ${fixed(b.y)}`;
  }
  return path;
}

export function areaPath(points: Point[], bottom: number): string {
  if (points.length < 2) return "";
  const last = points[points.length - 1];
  return (
    `${smoothPath(points)} L${fixed(last.x)} ${fixed(bottom)}` +
    ` L${fixed(points[0].x)} ${fixed(bottom)} Z`
  );
}
