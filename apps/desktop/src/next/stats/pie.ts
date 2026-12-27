import type { TagStat } from "./types";

/** 六种标签色加「其他」的灰。相邻顺序通过了色弱校验，不要换。 */
const TAG_COLORS: Record<string, string> = {
  学习: "#4C97D8",
  工作: "#C7772B",
  健康: "#C4588F",
  生活: "#6A4FBE",
  阅读: "#A3912C",
  家务: "#109E94",
};
export const OTHER_COLOR = "#B4BAC5";
export const OTHER_LABEL = "其他";

// PieSlice 固定外移 6 个用户单位，按比例放大画布坐标，实际仍是 4px。
const SCALE = 6 / 4;
export const PIE = { size: 132 * SCALE, center: 66 * SCALE, radius: 63 * SCALE, gap: 2 * SCALE };
/** 小窗尖角指在离圆心多远的地方 */
const ANCHOR = 50;

export interface Slice {
  key: string;
  label: string;
  color: string;
  count: number;
  percent: number;
  startAngle: number;
  endAngle: number;
  anchor: { x: number; y: number };
  stat: TagStat;
}

/** 最大余数法取整，加起来正好 100。 */
export function percentShares(counts: number[]): number[] {
  const total = counts.reduce((sum, n) => sum + n, 0);
  if (total === 0) return counts.map(() => 0);
  const shares = counts.map((n) => Math.floor((n * 100) / total));
  const order = counts
    .map((n, i) => ({ i, rest: (n * 100) % total }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  let left = 100 - shares.reduce((sum, n) => sum + n, 0);
  for (const { i } of order) {
    if (left-- <= 0) break;
    shares[i]++;
  }
  return shares;
}

/** 按件数从多到少，没有标签的「其他」永远在最后。 */
export function sortTags(tags: TagStat[]): TagStat[] {
  return tags
    .filter((t) => t.done_count > 0)
    .sort((a, b) =>
      a.tag === null || b.tag === null
        ? Number(a.tag === null) - Number(b.tag === null)
        : b.done_count - a.done_count,
    );
}

const SPARE_COLORS = Object.values(TAG_COLORS);

export function buildSlices(tags: TagStat[]): Slice[] {
  const sorted = sortTags(tags);
  const total = sorted.reduce((sum, t) => sum + t.done_count, 0);
  const percents = percentShares(sorted.map((t) => t.done_count));
  let done = 0;
  return sorted.map((stat, i) => {
    const startAngle = (done / total) * 360;
    done += stat.done_count;
    const endAngle = (done / total) * 360;
    const middle = ((startAngle + endAngle) * Math.PI) / 360;
    return {
      key: stat.id ?? stat.tag ?? "",
      label: stat.tag ?? OTHER_LABEL,
      color:
        stat.tag === null
          ? OTHER_COLOR
          : (stat.color ?? TAG_COLORS[stat.tag] ?? SPARE_COLORS[i % SPARE_COLORS.length]),
      count: stat.done_count,
      percent: percents[i],
      startAngle,
      endAngle,
      anchor: { x: 66 + ANCHOR * Math.sin(middle), y: 66 - ANCHOR * Math.cos(middle) },
      stat,
    };
  });
}

/** 右边的占比说明只列前五项，「其他」也算一项。 */
export function legendSlices(slices: Slice[], limit = 5): Slice[] {
  const other = slices.filter((s) => s.stat.tag === null);
  const named = slices.filter((s) => s.stat.tag !== null);
  return [...named.slice(0, limit - other.length), ...other];
}
