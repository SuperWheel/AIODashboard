import { useEffect, useRef } from "react";

/** 搜索日程、日期跳转、日期推算的界面还没有设计稿，先各留一个只有标题的面板。 */
export default function PlaceholderPanel({ title, onClose }: { title: string; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus(), []);
  return (
    <div
      className="nx-scrim absolute inset-0 z-40 flex items-center justify-center px-[22px]"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="nx-soft-glass flex w-full flex-col gap-3 rounded-[28px] p-5"
      >
        <h2 className="m-0 text-[19px] font-bold leading-[1.2]">{title}</h2>
        <p className="m-0 text-[15px] leading-[1.6] text-[var(--nx-ink-3)]">这个界面还在设计。</p>
        <button
          ref={close}
          type="button"
          onClick={onClose}
          className="nx-btn-quiet h-11 self-end rounded-[22px] px-5 text-[15px] font-semibold"
        >
          关闭
        </button>
      </section>
    </div>
  );
}
