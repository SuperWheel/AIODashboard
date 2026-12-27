import { useCallback, useMemo, useState } from "react";

/** 传给每张卡片的回调，引用固定，不会让 memo 过的卡片重画。 */
export interface SwipeRows {
  onOpenChange: (id: string, open: boolean) => void;
  onRequestDelete: (id: string) => void;
}

/** 一页里的左滑删除：同时只有一张露着删除钮，删除前先确认。 */
export function useSwipeDelete(onDelete: (id: string) => void) {
  const [openId, setOpenId] = useState<string | null>(null);
  /** 等着确认的那条 */
  const [targetId, setTargetId] = useState<string | null>(null);

  const onOpenChange = useCallback((id: string, open: boolean) => {
    // 新打开的一张先到、旧的那张后合上时，不能把新的也关掉
    setOpenId((current) => (open ? id : current === id ? null : current));
  }, []);
  const rows = useMemo<SwipeRows>(() => ({ onOpenChange, onRequestDelete: setTargetId }), [onOpenChange]);
  const close = useCallback(() => setOpenId(null), []);
  const cancel = useCallback(() => {
    setTargetId(null);
    setOpenId(null);
  }, []);
  const confirm = useCallback(() => {
    if (targetId !== null) onDelete(targetId);
    cancel();
  }, [targetId, onDelete, cancel]);

  return { openId, targetId, rows, close, cancel, confirm };
}
