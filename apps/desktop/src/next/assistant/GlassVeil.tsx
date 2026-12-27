import { useRef, type CSSProperties } from "react";

/** 输入框往上的毛玻璃渐变：从 range[0] 开始出现，到 range[1] 完全成形（占屏高的百分比）。null 时淡出。 */
export function GlassVeil({ range }: { range: readonly [number, number] | null }) {
  // 淡出时保持原来的范围
  const last = useRef<readonly [number, number]>([22, 56]);
  if (range) last.current = range;
  const [from, to] = last.current;
  return (
    <div
      aria-hidden="true"
      className="as-veil"
      data-open={range !== null}
      style={{ "--as-from": `${from}%`, "--as-to": `${to}%` } as CSSProperties}
    >
      <div className="as-veil-light" />
      <div className="as-veil-medium" />
      <div className="as-veil-heavy" />
    </div>
  );
}
