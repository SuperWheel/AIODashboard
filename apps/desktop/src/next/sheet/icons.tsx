import type { ReactNode } from "react";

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
