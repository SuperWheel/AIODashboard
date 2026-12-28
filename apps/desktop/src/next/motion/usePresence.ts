import { useCallback, useLayoutEffect, useRef, useState } from "react";

export function usePresence<T>(open: boolean, children: T) {
  const last = useRef(children);
  const visible = useRef(open);
  const [retained, setRetained] = useState(open);
  // 在本次渲染里记住进场，避免布局阶段再同步提交一次。
  if (open && !retained) setRetained(true);
  useLayoutEffect(() => {
    visible.current = open;
    if (open || !retained) last.current = children;
  }, [open, children, retained]);
  const onExitComplete = useCallback(() => {
    if (!visible.current) setRetained(false);
  }, []);
  return {
    mounted: open || retained,
    children: open || !retained ? children : last.current,
    onExitComplete,
  };
}
