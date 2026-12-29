import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createSystemController } from "./controller";
import { exportingOf } from "./exporting";
import type { SystemSource } from "./types";

/** 设置页那一行和子页共用这一份。去系统设置改完权限回来会重新读。 */
export function useSystem(source: SystemSource) {
  const controller = useMemo(() => createSystemController(source), [source]);
  const exporting = exportingOf(source);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      void controller.load();
      void exporting.load();
    };
    onVisible();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [controller, exporting]);
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const exportView = useSyncExternalStore(exporting.subscribe, exporting.getSnapshot, exporting.getSnapshot);
  return { controller, view, exporting, exportView };
}
