import { useEffect, useRef } from "react";

/**
 * 挂载时读一次，之后按间隔轮询，回到前台立刻补读。
 * 不用 src/hooks.ts 的 usePolling：它在页面不可见时会跳过首次读取，
 * 而且只听 focus，手机从后台切回来不一定触发。
 */
export function usePoll(
  load: (force: boolean) => void,
  intervalMs: number,
  enabled: boolean,
  deps: unknown[],
) {
  const latest = useRef(load);
  latest.current = load;

  useEffect(() => {
    if (!enabled) return;
    latest.current(true);
    const runIfVisible = () => {
      if (document.visibilityState === "visible") latest.current(false);
    };
    const timer = window.setInterval(runIfVisible, intervalMs);
    document.addEventListener("visibilitychange", runIfVisible);
    window.addEventListener("focus", runIfVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", runIfVisible);
      window.removeEventListener("focus", runIfVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled, intervalMs]);
}
