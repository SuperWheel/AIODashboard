import { useEffect, type RefObject } from "react";
import type { RowKey } from "../../settings/catalog";

/** 从搜索或提示跳过来：滚到那一行，亮一下再收掉。ready 之前行还没画出来，先等着。 */
export function useFlashRow(
  scroller: RefObject<HTMLElement>, flash: RowKey | null, ready: boolean, onFlashed: () => void,
) {
  useEffect(() => {
    if (!flash || !ready) return;
    const box = scroller.current;
    const row = box?.querySelector(`[data-setting="${flash}"]`);
    // 子页还在往里推，不能用 scrollIntoView，它会连外壳一起横着滚
    if (box && row) {
      const [outer, inner] = [box.getBoundingClientRect(), row.getBoundingClientRect()];
      box.scrollTop += inner.top - outer.top - (outer.height - inner.height) / 2;
    }
    const timer = window.setTimeout(onFlashed, 1400);
    return () => window.clearTimeout(timer);
  }, [scroller, flash, ready, onFlashed]);
}
