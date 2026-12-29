import { showNotice } from "../shell/Notice";
import type { EventDetail, EventScope, ExportSource } from "./exportTypes";
import { defaultScope, deleteBlocked, deleteFailText } from "./exportText";
import type { SystemEvent } from "./types";

export interface EventActionsView {
  /** null 是还没读到 */
  detail: EventDetail | null;
  failed: boolean;
  ask: { kind: "convert" | "delete"; scope: EventScope } | null;
  busy: boolean;
}

type Source = Pick<ExportSource, "eventDetail" | "convertEvent" | "deleteEvent">;

/** 一条系统日程的「转成待办」和「删除」。做成后调用 onDone，详情窗跟着关上。 */
export function createEventActions(
  source: Source,
  event: Pick<SystemEvent, "event_id" | "calendar_id" | "begin">,
  onDone: () => void,
  notice: (text: string) => void = showNotice,
) {
  let view: EventActionsView = { detail: null, failed: false, ask: null, busy: false };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<EventActionsView>) => {
    view = { ...view, ...patch };
    listeners.forEach((listener) => listener());
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => view,
    async load() {
      try {
        set({ detail: await source.eventDetail(event), failed: false });
      } catch {
        set({ failed: true });
      }
    },
    ask(kind: "convert" | "delete") {
      const { detail } = view;
      if (!detail || (kind === "delete" && deleteBlocked(detail))) return;
      set({ ask: { kind, scope: defaultScope(detail) } });
    },
    setScope(scope: EventScope) {
      if (view.ask && (scope === "once" || view.detail?.series)) set({ ask: { ...view.ask, scope } });
    },
    cancel: () => set({ ask: null }),
    async confirm() {
      const { ask, detail, busy } = view;
      if (!ask || !detail || busy) return;
      set({ busy: true });
      try {
        if (ask.kind === "convert") {
          await source.convertEvent(detail.token, ask.scope);
          notice("已转成待办");
          onDone();
        } else {
          const { deleted, reason } = await source.deleteEvent(detail.token, ask.scope);
          notice(deleted ? "已从系统日历里删掉" : deleteFailText(reason));
          if (deleted) onDone();
        }
      } catch {
        // 报错里可能带着标题，不写日志
        notice(ask.kind === "convert" ? "没有转成，这条日程可能刚改过，请重新打开再试" : deleteFailText(null));
      } finally {
        set({ ask: null, busy: false });
      }
    },
  };
}

export type EventActions = ReturnType<typeof createEventActions>;
