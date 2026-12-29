import { useCallback, useEffect, useMemo, useState } from "react";

/** 传给每张卡片的回调，引用固定，不会让 memo 过的卡片重画。 */
export interface SwipeRows {
  onOpenChange: (id: string, open: boolean) => void;
  onRequestDelete: (id: string) => void;
  /** 点「编辑」。没有时只露出删除钮 */
  onRequestEdit?: (id: string) => void;
}

/** 一页里的左滑：同时只有一张露着按钮，点编辑先合上再打开面板，删除前先确认。 */
export function useSwipeDelete(onDelete: (id: string, after?: () => void) => void, onEdit?: (id: string) => void) {
  const [openId, setOpenId] = useState<string | null>(null);
  /** 等着确认的那条 */
  const [targetId, setTargetId] = useState<string | null>(null);

  const onOpenChange = useCallback((id: string, open: boolean) => {
    // 新打开的一张先到、旧的那张后合上时，不能把新的也关掉
    setOpenId((current) => (open ? id : current === id ? null : current));
  }, []);
  const rows = useMemo<SwipeRows>(() => ({
    onOpenChange,
    onRequestDelete(id) {
      setOpenId(id);
      setTargetId(id);
    },
    onRequestEdit: onEdit && ((id) => {
      setOpenId(null);
      onEdit(id);
    }),
  }), [onOpenChange, onEdit]);
  const close = useCallback(() => setOpenId(null), []);
  useEffect(() => {
    if (openId === null || targetId !== null) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest("[data-swipe-open]")) close();
    };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [openId, targetId, close]);
  const cancel = useCallback(() => {
    setTargetId(null);
    setOpenId(null);
  }, []);
  const confirm = useCallback((after?: () => void) => {
    if (targetId !== null) onDelete(targetId, after);
    cancel();
  }, [targetId, onDelete, cancel]);

  return { openId, targetId, rows, close, cancel, confirm };
}
