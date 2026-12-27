import type { ReactNode } from "react";
import type { DayKind } from "./types";

/** 类型图标：和底部导航栏同一种实心画法，路径取自画板。 */
const KIND_SHAPES: Record<DayKind, ReactNode> = {
  birthday: (
    <>
      <path d="M12 2.200c1.100 1.200 1.700 2.100 1.700 2.800a1.700 1.700 0 0 1-3.400 0c0-.700.600-1.600 1.700-2.800z" />
      <rect x="10.900" y="7.400" width="2.200" height="4" rx="1.100" />
      <path
        fillRule="evenodd"
        d="M6.400 10.400h11.200a3 3 0 0 1 3 3v4.800a2.600 2.600 0 0 1-2.600 2.600H6a2.600 2.600 0 0 1-2.600-2.600v-4.800a3 3 0 0 1 3-3zM5.60 14.32L5.92 14.65L6.24 14.93L6.56 15.11L6.88 15.17L7.20 15.11L7.52 14.93L7.84 14.65L8.16 14.32L8.48 14.00L8.80 13.72L9.12 13.54L9.44 13.47L9.76 13.54L10.08 13.72L10.40 14.00L10.72 14.32L11.04 14.65L11.36 14.93L11.68 15.11L12.00 15.17L12.32 15.11L12.64 14.93L12.96 14.65L13.28 14.32L13.60 14.00L13.92 13.72L14.24 13.54L14.56 13.47L14.88 13.54L15.20 13.72L15.52 14.00L15.84 14.32L16.16 14.65L16.48 14.93L16.80 15.11L17.12 15.17L17.44 15.11L17.76 14.93L18.08 14.65L18.40 14.32L18.40 15.68L18.08 16.00L17.76 16.28L17.44 16.46L17.12 16.52L16.80 16.46L16.48 16.28L16.16 16.00L15.84 15.67L15.52 15.35L15.20 15.07L14.88 14.89L14.56 14.83L14.24 14.89L13.92 15.07L13.60 15.35L13.28 15.68L12.96 16.00L12.64 16.28L12.32 16.46L12.00 16.52L11.68 16.46L11.36 16.28L11.04 16.00L10.72 15.67L10.40 15.35L10.08 15.07L9.76 14.89L9.44 14.83L9.12 14.89L8.80 15.07L8.48 15.35L8.16 15.67L7.84 16.00L7.52 16.28L7.20 16.46L6.88 16.52L6.56 16.46L6.24 16.28L5.92 16.00L5.60 15.68z"
      />
    </>
  ),
  anniversary: (
    <path d="M12 20.800c-.300 0-.600-.100-.900-.300C8.500 18.900 3.400 14.900 3.400 9.800A4.900 4.900 0 0 1 12 6.600a4.900 4.900 0 0 1 8.600 3.200c0 5.100-5.100 9.100-7.700 10.700-.300.200-.600.300-.900.300z" />
  ),
  countdown: (
    <>
      <rect x="5.600" y="2.800" width="12.800" height="2.400" rx="1.200" />
      <rect x="5.600" y="18.800" width="12.800" height="2.400" rx="1.200" />
      <path
        fillRule="evenodd"
        d="M7.200 5.200h9.600v1.600c0 2.200-1.400 3.600-3.200 5.200 1.800 1.600 3.200 3 3.200 5.200v1.600H7.200v-1.600c0-2.200 1.400-3.600 3.200-5.200-1.800-1.600-3.200-3-3.200-5.200zM9.300 7.200h5.400c-.300 1.400-1.300 2.400-2.700 3.600-1.400-1.200-2.400-2.200-2.700-3.600z"
      />
    </>
  ),
};

export function KindIcon({ kind, size }: { kind: DayKind; size: number }) {
  return (
    <svg aria-hidden="true" className="flex-none" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      {KIND_SHAPES[kind]}
    </svg>
  );
}

function solid(shape: ReactNode) {
  return ({ size }: { size: number }) => (
    <svg aria-hidden="true" className="flex-none" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      {shape}
    </svg>
  );
}

function line(shape: ReactNode, weight: number) {
  return ({ size }: { size: number }) => (
    <svg
      aria-hidden="true"
      className="flex-none"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={weight}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shape}
    </svg>
  );
}

export const Trash = solid(
  <>
    <path d="M10.500 2.750h3a1.500 1.500 0 0 1 1.500 1.500V5h3.750a1.250 1.250 0 0 1 0 2.500H5.250a1.250 1.250 0 0 1 0-2.500H9v-.750a1.500 1.500 0 0 1 1.500-1.500z" />
    <path
      fillRule="evenodd"
      d="M6 9h12l-.820 10.200a2.250 2.250 0 0 1-2.240 2.050H9.060a2.250 2.250 0 0 1-2.240-2.050L6 9zm4 2.750a.800.800 0 0 0-.800.800v5.200a.800.800 0 0 0 1.600 0v-5.200a.800.800 0 0 0-.800-.800zm4 0a.800.800 0 0 0-.800.800v5.200a.800.800 0 0 0 1.600 0v-5.200a.800.800 0 0 0-.800-.800z"
    />
  </>,
);
export const HomeMark = solid(
  <path d="M3.600 10.900 12 3.800l8.400 7.100v7.700a2 2 0 0 1-2 2H5.600a2 2 0 0 1-2-2z" />,
);
export const Back = line(<path d="M14.500 5.500L8 12l6.500 6.500" />, 2.4);
export const Plus = line(<path d="M12 5v14M5 12h14" />, 2.2);
export const HomeCheck = line(
  <>
    <path d="M4.500 10.800L12 4.500l7.500 6.300V18a1.500 1.500 0 0 1-1.500 1.500H6A1.500 1.500 0 0 1 4.500 18z" />
    <path d="M9.500 14.500l1.800 1.800 3.400-3.800" />
  </>,
  2,
);
export const Check = line(<path d="M5 12.500l4.500 4.500L19 7.500" />, 3);
export const Arrow = line(<path d="M5.500 12h13M13 6.500l5.500 5.500-5.500 5.500" />, 2.3);
export const Close = line(<path d="M6.500 6.500l11 11M17.500 6.500l-11 11" />, 2.4);
export const Pencil = line(
  <>
    <path d="M4.500 19.500l1-4L16.200 4.800a2 2 0 0 1 2.800 0l.200.200a2 2 0 0 1 0 2.800L8.500 18.500z" />
    <path d="M14.500 6.500l3 3" />
  </>,
  2.2,
);
