import type { CSSProperties, ReactNode } from "react";
import { SwipeRow } from "../motion";

export interface SwipeToDeleteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRequestDelete: () => void;
  frame: { className?: string; style?: CSSProperties };
  backdrop?: ReactNode;
  children: ReactNode;
}

export default function SwipeToDelete({
  open, onOpenChange, onRequestDelete, frame, backdrop, children,
}: SwipeToDeleteProps) {
  return (
    <SwipeRow
      open={open}
      data-swipe-open={open || undefined}
      onOpenChange={onOpenChange}
      onDelete={onRequestDelete}
      plateClassName={frame.className}
      plateStyle={frame.style}
      behind={backdrop}
    >
      {children}
    </SwipeRow>
  );
}
