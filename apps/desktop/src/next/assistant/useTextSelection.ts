import { useLayoutEffect, useRef, type RefObject } from "react";
import { swallowClick } from "./usePress";

/**
 * active 时把 node 里的文字全部选中，之后的调整交给系统。
 * 选区没了，或点了别处，就退出；那一下点按只用来取消选中，不触发下面的按钮。
 */
export function useTextSelection(active: boolean, node: RefObject<HTMLElement>, onEnd: () => void) {
  const end = useRef(onEnd);
  useLayoutEffect(() => {
    end.current = onEnd;
  });
  useLayoutEffect(() => {
    const el = node.current;
    const selection = window.getSelection();
    if (!active || !el || !selection) return;
    selection.selectAllChildren(el);

    const finish = () => {
      swallowClick();
      end.current();
    };
    const onChange = () => {
      if (selection.isCollapsed || !selection.anchorNode || !el.contains(selection.anchorNode)) finish();
    };
    const onClick = (e: MouseEvent) => {
      if (e.target instanceof Node && el.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      selection.removeAllRanges();
      end.current();
    };
    document.addEventListener("selectionchange", onChange);
    window.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("selectionchange", onChange);
      window.removeEventListener("click", onClick, true);
    };
  }, [active, node]);
}
