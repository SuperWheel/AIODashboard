import type { ReactNode } from "react";

export { TrashIcon } from "../home/icons";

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
export const TickIcon = line(<path d="M5 12.5l4.5 4.5L19 7.5" />, 2.6);
export const BackIcon = line(<path d="M15 6l-6 6 6 6" />, 2.4);
export const MinusIcon = line(<path d="M6 12h12" />, 2.4);
export const MoreIcon = line(<path d="M12 6v12M6 12h12" />, 2.4);
export const DownIcon = line(<path d="M7 10l5 5 5-5" />, 2.4);
