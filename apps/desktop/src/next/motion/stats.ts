import { clamp, mix } from "./physics";

const DEG = Math.PI / 180;

export type ChartPoint = { x: number; y: number };

export function countAt(from: number, to: number, progress: number) {
  return mix(from, to, 1 - (1 - clamp(progress)) ** 3);
}

export function nearestIndex(points: readonly (number | { x: number })[], x: number) {
  let best = -1;
  let distance = Infinity;
  points.forEach((point, i) => {
    const next = Math.abs((typeof point === "number" ? point : point.x) - x);
    if (next < distance) {
      best = i;
      distance = next;
    }
  });
  return best;
}

// 角度以正上方为 0°，沿顺时针递增。
export function sliceOffset(startAngle: number, endAngle: number, distance = 6): ChartPoint {
  const angle = (startAngle + endAngle) * DEG / 2;
  return { x: Math.sin(angle) * distance, y: -Math.cos(angle) * distance };
}

export function slicePath(startAngle: number, endAngle: number, radius: number, cx: number, cy: number) {
  if (!(radius > 0 && endAngle > startAngle)) return "";
  const point = (angle: number) => {
    const { x, y } = sliceOffset(angle, angle, radius);
    return `${cx + x} ${cy + y}`;
  };
  const span = endAngle - startAngle;
  const start = point(startAngle);
  const arc = `A${radius} ${radius} 0`;
  // 整圆用两段弧闭合，不经过圆心，避免描边画出一条白缝。
  if (span >= 360 - 1e-9) {
    return `M${start} ${arc} 0 1 ${point(startAngle + 180)} ${arc} 0 1 ${start} Z`;
  }
  return `M${cx} ${cy} L${start} ${arc} ${span > 180 ? 1 : 0} 1 ${point(endAngle)} Z`;
}

// 等间距折线用相邻斜率的调和平均值作切线，极值处保持水平。
export function smoothLine(points: readonly ChartPoint[]) {
  if (!points.length) return "";
  const tangents = points.map(({ y }, i) => {
    const left = y - points[i - 1]?.y;
    const right = points[i + 1]?.y - y;
    if (!i) return right;
    if (i === points.length - 1) return left;
    return left * right > 0 ? 2 * left * right / (left + right) : 0;
  });
  let path = `M${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const step = (b.x - a.x) / 3;
    path += ` C${a.x + step} ${a.y + tangents[i - 1] / 3} ${b.x - step} ${b.y - tangents[i] / 3} ${b.x} ${b.y}`;
  }
  return path;
}
