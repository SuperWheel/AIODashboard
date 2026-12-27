import type { ReactNode } from "react";

function line(shape: ReactNode, strokeWidth: number) {
  return function Icon({ size }: { size: number }) {
    return (
      <svg aria-hidden="true" className="flex-none" width={size} height={size} viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
        {shape}
      </svg>
    );
  };
}

function solid(shape: ReactNode) {
  return function Icon({ size }: { size: number }) {
    return (
      <svg aria-hidden="true" className="flex-none" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
        {shape}
      </svg>
    );
  };
}

export const Plus = line(<path d="M12 5v14M5 12h14" />, 2.2);
export const PlusSmall = line(<path d="M12 5.500v13M5.500 12h13" />, 2.2);
export const Tick = line(<path d="M5 12.500l4.500 4.500L19 7.500" />, 3.4);
export const Search = line(<><circle cx="11" cy="11" r="6.500" /><path d="M16 16l4 4" /></>, 2);
export const CalendarJump = line(
  <>
    <rect x="3.500" y="5" width="17" height="15" rx="3.500" />
    <path d="M8 3v4M16 3v4M3.500 10h17M9.500 15h5M12.500 13l2 2-2 2" />
  </>,
  1.9,
);
export const CalendarCompute = line(
  <>
    <rect x="3.500" y="5" width="17" height="15" rx="3.500" />
    <path d="M8 3v4M16 3v4M3.500 10h17M7.500 15h3M9 13.500v3M13.500 15h3" />
  </>,
  1.9,
);
export const More = solid(
  <>
    <circle cx="5.500" cy="12" r="1.700" />
    <circle cx="12" cy="12" r="1.700" />
    <circle cx="18.500" cy="12" r="1.700" />
  </>,
);
