import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createSystemController } from "./controller";
import { exportingOf } from "./exporting";
import { preloadIcons } from "./hub/AppIcon";
import { createHubController } from "./hub/controller";
import type { SystemSource } from "./types";

/** 设置页和它的子页共用这一份。去系统设置改完权限回来会重新读。 */
export function useSystem(source: SystemSource) {
  const controller = useMemo(() => createSystemController(source), [source]);
  const exporting = exportingOf(source);
  const hub = useMemo(() => createHubController(source, { system: controller, exporting }), [source, controller, exporting]);
  useEffect(preloadIcons, []);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      void controller.load();
      void exporting.load();
      void hub.load();
    };
    onVisible();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [controller, exporting, hub]);
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const exportView = useSyncExternalStore(exporting.subscribe, exporting.getSnapshot, exporting.getSnapshot);
  const hubView = useSyncExternalStore(hub.subscribe, hub.getSnapshot, hub.getSnapshot);
  return { controller, view, exporting, exportView, hub, hubView };
}
