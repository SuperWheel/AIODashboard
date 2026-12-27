import type { ReactNode } from "react";
import type { DayKind } from "./types";

/** path 与画板一致。 */
function line(shape: ReactNode, strokeWidth: number) {
  return function Icon({ size }: { size: number }) {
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

export const CloseIcon = line(<path d="M6 6l12 12M18 6L6 18" />, 2.2);
export const SaveIcon = line(<path d="M5 12.5l4.5 4.5L19 7.5" />, 2.8);
export const ClearIcon = line(<path d="M7 7l10 10M17 7L7 17" />, 2.2);
export const PlusIcon = line(<path d="M12 5v14M5 12h14" />, 2.2);
export const PrevIcon = line(<path d="M15 6l-6 6 6 6" />, 2.2);
export const NextIcon = line(<path d="M9 6l6 6-6 6" />, 2.2);
export const DownIcon = line(<path d="M7 10l5 5 5-5" />, 2.4);

export function TrashIcon({ size }: { size: number }) {
  return (
    <svg aria-hidden="true" className="flex-none" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d="M10.5 2.75h3a1.5 1.5 0 0 1 1.5 1.5V5h3.75a1.25 1.25 0 0 1 0 2.5H5.25a1.25 1.25 0 0 1 0-2.5H9v-.75a1.5 1.5 0 0 1 1.5-1.5z" />
      <path
        fillRule="evenodd"
        d="M6 9h12l-.82 10.2a2.25 2.25 0 0 1-2.24 2.05H9.06a2.25 2.25 0 0 1-2.24-2.05L6 9zm4 2.75a.8.8 0 0 0-.8.8v5.2a.8.8 0 0 0 1.6 0v-5.2a.8.8 0 0 0-.8-.8zm4 0a.8.8 0 0 0-.8.8v5.2a.8.8 0 0 0 1.6 0v-5.2a.8.8 0 0 0-.8-.8z"
      />
    </svg>
  );
}

const DAY_GLYPHS: Record<DayKind, ReactNode> = {
  birthday: (
    <>
      <path d="M12 2.2c1.1 1.2 1.7 2.1 1.7 2.8a1.7 1.7 0 0 1-3.4 0c0-.7.6-1.6 1.7-2.8z" />
      <rect x="10.9" y="7.4" width="2.2" height="4" rx="1.1" />
      <path
        fillRule="evenodd"
        d="M6.400 10.400h11.200a3 3 0 0 1 3 3v4.800a2.600 2.600 0 0 1-2.600 2.600H6a2.600 2.600 0 0 1-2.600-2.600v-4.800a3 3 0 0 1 3-3zM5.60 14.32L5.92 14.65L6.24 14.93L6.56 15.11L6.88 15.17L7.20 15.11L7.52 14.93L7.84 14.65L8.16 14.32L8.48 14.00L8.80 13.72L9.12 13.54L9.44 13.47L9.76 13.54L10.08 13.72L10.40 14.00L10.72 14.32L11.04 14.65L11.36 14.93L11.68 15.11L12.00 15.17L12.32 15.11L12.64 14.93L12.96 14.65L13.28 14.32L13.60 14.00L13.92 13.72L14.24 13.54L14.56 13.47L14.88 13.54L15.20 13.72L15.52 14.00L15.84 14.32L16.16 14.65L16.48 14.93L16.80 15.11L17.12 15.17L17.44 15.11L17.76 14.93L18.08 14.65L18.40 14.32L18.40 15.68L18.08 16.00L17.76 16.28L17.44 16.46L17.12 16.52L16.80 16.46L16.48 16.28L16.16 16.00L15.84 15.67L15.52 15.35L15.20 15.07L14.88 14.89L14.56 14.83L14.24 14.89L13.92 15.07L13.60 15.35L13.28 15.68L12.96 16.00L12.64 16.28L12.32 16.46L12.00 16.52L11.68 16.46L11.36 16.28L11.04 16.00L10.72 15.67L10.40 15.35L10.08 15.07L9.76 14.89L9.44 14.83L9.12 14.89L8.80 15.07L8.48 15.35L8.16 15.67L7.84 16.00L7.52 16.28L7.20 16.46L6.88 16.52L6.56 16.46L6.24 16.28L5.92 16.00L5.60 15.68z"
      />
    </>
  ),
  anniversary: (
    <path d="M12 20.8c-.3 0-.6-.1-.9-.3C8.5 18.9 3.4 14.9 3.4 9.8A4.9 4.9 0 0 1 12 6.6a4.9 4.9 0 0 1 8.6 3.2c0 5.1-5.1 9.1-7.7 10.7-.3.2-.6.3-.9.3z" />
  ),
  countdown: (
    <>
      <rect x="5.6" y="2.8" width="12.8" height="2.4" rx="1.2" />
      <rect x="5.6" y="18.8" width="12.8" height="2.4" rx="1.2" />
      <path
        fillRule="evenodd"
        d="M7.2 5.2h9.6v1.6c0 2.2-1.4 3.6-3.2 5.2 1.8 1.6 3.2 3 3.2 5.2v1.6H7.2v-1.6c0-2.2 1.4-3.6 3.2-5.2-1.8-1.6-3.2-3-3.2-5.2zM9.3 7.2h5.4c-.3 1.4-1.3 2.4-2.7 3.6-1.4-1.2-2.4-2.2-2.7-3.6z"
      />
    </>
  ),
};

/** 蛋糕、心、沙漏，和底栏图标同一种实心画法；颜色用 currentColor。 */
export function DayKindIcon({ kind, size = 24 }: { kind: DayKind; size?: number }) {
  return (
    <svg aria-hidden="true" className="flex-none" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      {DAY_GLYPHS[kind]}
    </svg>
  );
}
