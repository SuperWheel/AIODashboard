import type { CSSProperties, ReactNode } from "react";
import { SwipeRow } from "../motion";

export interface SwipeToDeleteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRequestDelete: () => void;
  /** 不传就只有删除钮 */
  onRequestEdit?: () => void;
  frame: { className?: string; style?: CSSProperties };
  backdrop?: ReactNode;
  children: ReactNode;
}

export default function SwipeToDelete({
  open, onOpenChange, onRequestDelete, onRequestEdit, frame, backdrop, children,
}: SwipeToDeleteProps) {
  return (
    <SwipeRow
      open={open}
      data-swipe-open={open || undefined}
      onOpenChange={onOpenChange}
      onDelete={onRequestDelete}
      onEdit={onRequestEdit}
      plateClassName={frame.className}
      plateStyle={frame.style}
      behind={backdrop}
    >
      {children}
    </SwipeRow>
  );
}
