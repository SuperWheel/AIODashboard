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
export const ChevronUp = glyph(<path d="M6 15l6-6 6 6" />, 2.4);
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

/** 垃圾桶和底栏图标同一种画法：实心、圆角、细节镂空。 */
export function Trash({ size }: { size: number }) {
  return (
    <svg
      aria-hidden="true"
      className="flex-none"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
    >
      <path d="M10.500 2.750h3a1.500 1.500 0 0 1 1.500 1.500V5h3.750a1.250 1.250 0 0 1 0 2.500H5.250a1.250 1.250 0 0 1 0-2.500H9v-.750a1.500 1.500 0 0 1 1.500-1.500z" />
      <path
        fillRule="evenodd"
        d="M6 9h12l-.820 10.200a2.250 2.250 0 0 1-2.240 2.050H9.060a2.250 2.250 0 0 1-2.240-2.050L6 9zm4 2.750a.800.800 0 0 0-.800.800v5.200a.800.800 0 0 0 1.600 0v-5.200a.800.800 0 0 0-.800-.800zm4 0a.800.800 0 0 0-.800.800v5.200a.800.800 0 0 0 1.600 0v-5.200a.800.800 0 0 0-.800-.800z"
      />
    </svg>
  );
}
