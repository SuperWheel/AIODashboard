import type { ReactNode } from "react";
import { TrashIcon } from "../../home/icons";
import { useReducedMotion } from "../../motion";

function Stroke({ size, weight, children }: { size: number; weight: number; children: ReactNode }) {
  return (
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
      {children}
    </svg>
  );
}

export const Back = () => (
  <Stroke size={22} weight={2.4}>
    <path d="M14.500 5.500L8 12l6.500 6.500" />
  </Stroke>
);

export const Edit = () => (
  <Stroke size={19} weight={2}>
    <path d="M5 19h3.200l9.600-9.600a2.260 2.260 0 0 0-3.200-3.200L5 15.800z" />
    <path d="M13.300 7.500l3.200 3.200" />
  </Stroke>
);

export const Plus = () => (
  <Stroke size={18} weight={2.4}>
    <path d="M12 5v14M5 12h14" />
  </Stroke>
);

export const Trash = () => <TrashIcon size={20} />;

export function Refresh({ spinning = false }: { spinning?: boolean }) {
  const reduced = useReducedMotion();
  return (
    <span className={`flex ${spinning && !reduced ? "animate-spin" : ""}`}>
      <Stroke size={15} weight={2.4}>
        <path d="M19.500 12a7.500 7.500 0 1 1-2.200-5.300" />
        <path d="M19.500 4.500v4h-4" />
      </Stroke>
    </span>
  );
}
