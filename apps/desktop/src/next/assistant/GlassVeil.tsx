import { useRef, type CSSProperties } from "react";
import { VEIL, type VeilView } from "./veil";

/** 输入框往上的毛玻璃渐变。null 时淡出。 */
export function GlassVeil({ view }: { view: VeilView | null }) {
  // 淡出时保持原来的范围
  const last = useRef<VeilView>("intro");
  if (view) last.current = view;
  const { light, medium, heavy, tint } = VEIL[last.current];
  return (
    <div
      aria-hidden="true"
      className="as-veil"
      data-open={view !== null}
      style={{
        "--as-l0": `${light[0]}%`,
        "--as-l1": `${light[1]}%`,
        "--as-m0": `${medium[0]}%`,
        "--as-m1": `${medium[1]}%`,
        "--as-h0": `${heavy[0]}%`,
        "--as-h1": `${heavy[1]}%`,
      } as CSSProperties}
    >
      <div className="as-veil-light" />
      <div className="as-veil-medium" />
      <div className="as-veil-heavy">
        <div className="as-veil-tint as-veil-linear" data-on={tint === "linear"} />
        <div className="as-veil-tint as-veil-eased" data-on={tint === "eased"} />
      </div>
    </div>
  );
}
