import { useEffect, useRef, useState, type ReactNode } from "react";
import { snapReveal } from "./gesture";
import { Trash } from "./icons";
import { trackPan } from "./pan";

const REVEAL = 64;

/**
 * 左滑露出删除钮。只接好手势和状态，外观由会话②的左滑组件替换
 * （文字渐隐、继续左滑拉长成「松手删除」都在那边）。
 */
export default function SwipeRow({
  open, onOpenChange, onDelete, label, children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: () => void;
  label: string;
  children: ReactNode;
}) {
  const [offset, setOffset] = useState<number | null>(null);
  const stop = useRef(() => {});
  useEffect(() => () => stop.current(), []);
  const shown = offset ?? (open ? REVEAL : 0);

  return (
    <div
      className="relative"
      style={{ touchAction: "pan-y" }}
      // 卡片自己的长按会拦住冒泡，所以在捕获阶段接
      onPointerDownCapture={(event) => {
        stop.current();
        const base = open ? REVEAL : 0;
        const at = (dx: number) => Math.max(0, Math.min(REVEAL, base - dx));
        stop.current = trackPan(event, {
          onLock: (axis) => axis === "x",
          onMove: (dx) => setOffset(at(dx)),
          onEnd: (dx, _dy, velocity) => {
            setOffset(null);
            onOpenChange(snapReveal(at(dx), velocity.x, REVEAL));
          },
          onCancel: () => setOffset(null),
        });
      }}
    >
      {shown > 0 && (
        <button
          type="button"
          aria-label={`删除：${label}`}
          onClick={onDelete}
          className="absolute right-2 top-1/2 flex size-12 -translate-y-1/2 items-center justify-center rounded-full border-0 bg-[#C64F3F] p-0 text-white shadow-[0_6px_14px_rgb(24_39_75/0.12),inset_0_1px_0_rgb(255_255_255/0.3)]"
          style={{ opacity: shown / REVEAL }}
        >
          <Trash size={22} />
        </button>
      )}
      <div
        className="relative"
        style={{
          marginRight: shown,
          transition: offset === null ? "margin-right 180ms ease-out" : undefined,
        }}
      >
        {children}
      </div>
    </div>
  );
}
