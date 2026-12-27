import type { ReactNode } from "react";

/** 「展示更多」「收起」的白玻璃胶囊：看得见的高 34，点得到的高 44。 */
export default function FoldButton({
  label,
  expanded,
  onClick,
  className,
  children,
}: {
  label: string;
  expanded: boolean;
  onClick: () => void;
  className: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-label={label}
      onClick={onClick}
      className={`flex h-[44px] items-center ${className}`}
    >
      <span className="flex h-[34px] items-center gap-[5px] rounded-[17px] border border-white/95 bg-white/[0.78] pr-[10px] pl-[14px] text-[13px] leading-none font-semibold text-[#2e3542] shadow-[0_4px_14px_rgb(24_39_75/0.1),0_1px_2px_rgb(24_39_75/0.05)] backdrop-blur-[14px] backdrop-saturate-[1.4]">
        {children}
      </span>
    </button>
  );
}
