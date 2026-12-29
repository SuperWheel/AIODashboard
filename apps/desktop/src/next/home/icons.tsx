import type { ReactNode } from "react";

interface IconProps {
  size: number;
  strokeWidth?: number;
}

function glyph(shape: ReactNode, weight = 2.2) {
  return function Icon({ size, strokeWidth = weight }: IconProps) {
    return (
      <svg
        aria-hidden="true"
        className="flex-none"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {shape}
      </svg>
    );
  };
}

export const Check = glyph(<path d="M5 12.5l4.5 4.5L19 7.5" />, 3.2);
export const ChevronDown = glyph(<path d="M6 9l6 6 6-6" />, 2.4);
export const ChevronRight = glyph(<path d="M9 6l6 6-6 6" />);
export const Pencil = glyph(
  <>
    <path d="M4.500 19.500l1-4L16.200 4.800a2 2 0 0 1 2.800 0l.200.200a2 2 0 0 1 0 2.800L8.500 18.500z" />
    <path d="M14.500 6.500l3 3" />
  </>,
);
export const Close = glyph(<path d="M6.500 6.500l11 11M17.500 6.500l-11 11" />, 2.4);
export const Clock = glyph(
  <>
    <circle cx="12" cy="12" r="8.500" />
    <path d="M12 7.500V12l3 2" />
  </>,
);
export const Link = glyph(
  <>
    <path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1" />
    <path d="M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1" />
  </>,
);
export const ImageIcon = glyph(
  <>
    <rect x="3.500" y="5" width="17" height="14" rx="3" />
    <circle cx="9" cy="10" r="1.500" />
    <path d="M5 17l4.500-4.500 3.500 3.500 2.500-2.500L20 17" />
  </>,
  1.8,
);
export const Plus = glyph(<path d="M12 5v14M5 12h14" />);

/** 删除：全应用共用这一个，线条画法，路径取自画板 GlassTodoSwipe。 */
export const TrashIcon = glyph(
  <>
    <path d="M4 6.500h16" />
    <path d="M9.500 6.500V5a1.500 1.500 0 0 1 1.500-1.500h2a1.500 1.500 0 0 1 1.500 1.500v1.500" />
    <path d="M6 6.500l.800 11.600a2.500 2.500 0 0 0 2.500 2.400h5.400a2.500 2.500 0 0 0 2.500-2.400L18 6.500" />
    <path d="M10 11v5.500M14 11v5.500" />
  </>,
  2,
);

/** 左滑里的编辑：右上角开口的圆角方框，一支笔从开口斜穿出去。 */
export const EditIcon = glyph(
  <>
    <path d="M11.500 4.500H7.500a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3v-4" />
    <path
      d="M18.800 3.800a1 1 0 0 1 1.410 1.410l-8.400 8.400-2.260.850.850-2.260z"
      fill="currentColor"
      strokeWidth={1.2}
    />
  </>,
  2,
);

/** 日历的实心字形，path 与画板一致。底栏自己套 svg，别处用 CalendarIcon。 */
export function CalendarShape() {
  return (
    <>
      <rect x="7.1" y="2.6" width="2.2" height="4.6" rx="1.1" />
      <rect x="14.7" y="2.6" width="2.2" height="4.6" rx="1.1" />
      <path
        fillRule="evenodd"
        d="M6.6 4.9h10.8A3.4 3.4 0 0 1 20.8 8.3v9.3a3.4 3.4 0 0 1-3.4 3.4H6.6a3.4 3.4 0 0 1-3.4-3.4V8.3a3.4 3.4 0 0 1 3.4-3.4zM6 10.2a.8.8 0 0 0 0 1.6h12a.8.8 0 0 0 0-1.6z"
      />
    </>
  );
}

/** 日程的标记，和底栏是同一枚；颜色取 currentColor。 */
export function CalendarIcon({ size }: { size: number }) {
  return (
    <svg aria-hidden="true" className="flex-none" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <CalendarShape />
    </svg>
  );
}
