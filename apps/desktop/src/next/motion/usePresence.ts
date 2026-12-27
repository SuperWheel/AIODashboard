import { useCallback, useLayoutEffect, useRef, useState } from "react";

export function usePresence<T>(open: boolean, children: T) {
  const last = useRef(children);
  const visible = useRef(open);
  const [retained, setRetained] = useState(open);
  useLayoutEffect(() => {
    visible.current = open;
    if (open || !retained) last.current = children;
    if (open && !retained) setRetained(true);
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
