import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createSystemController } from "./controller";
import type { SystemSource } from "./types";

/** 设置页那一行和子页共用这一份。去系统设置改完权限回来会重新读。 */
export function useSystem(source: SystemSource) {
  const controller = useMemo(() => createSystemController(source), [source]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void controller.load();
    };
    void controller.load();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [controller]);
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  return { controller, view };
}
