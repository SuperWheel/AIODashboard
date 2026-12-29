import type { ReactNode } from "react";
import { NOTE, TEXT_BUTTON } from "../settings/SubPage";

/** 一句说明，下面可以跟一个文字按钮。 */
export function Remark({ children, action, onAction }: {
  children: ReactNode;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col px-[10px] pt-[2px] pb-[6px]">
      <p aria-live="polite" className={NOTE}>{children}</p>
      {action && (
        <button type="button" onClick={onAction} className={`${TEXT_BUTTON} -ml-[10px]`}>
          {action}
        </button>
      )}
    </div>
  );
}
