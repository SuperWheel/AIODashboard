import type { TodoFormValue } from "../sheet";
import { showNotice } from "../shell/Notice";
import { sameForm, savedText, toEventForm, toPanel, type PanelValue } from "./eventForm";
import type { EventDetail, EventForm, EventScope, ExportSource } from "./exportTypes";
import { defaultScope, deleteFailText, EDIT_STALE, editFailText, hasCode } from "./exportText";
import type { SystemEvent } from "./types";

export type EventAskKind = "convert" | "delete" | "edit";

/** 正开着的编辑面板 */
export interface EventEdit {
  /** 每打开一次加一，表单跟着重来 */
  session: number;
  scope: EventScope;
  /** 打开时填着的内容 */
  before: PanelValue;
  /** 在系统日历里又变过，存不进去了。关掉面板时详情也关上 */
  stale: boolean;
}

export interface EventActionsView {
  /** null 是还没读到 */
  detail: EventDetail | null;
  failed: boolean;
  ask: { kind: EventAskKind; scope: EventScope } | null;
  edit: EventEdit | null;
  /** 有其他参与人，等用户确认的内容 */
  guests: EventForm | null;
  busy: boolean;
}
export const NO_ACTIONS: EventActionsView = { detail: null, failed: false, ask: null, edit: null, guests: null, busy: false };

type Source = Pick<ExportSource, "eventDetail" | "convertEvent" | "deleteEvent" | "editEvent">;

const sameDetail = (a: EventDetail, b: EventDetail) =>
  JSON.stringify({ ...a, token: "" }) === JSON.stringify({ ...b, token: "" });

/** 一条系统日程的「编辑」「转成待办」「删除」。做成后调用 onDone，详情窗跟着关上。 */
export function createEventActions(
  source: Source,
  event: Pick<SystemEvent, "event_id" | "calendar_id" | "begin" | "color">,
  onDone: () => void,
  notice: (text: string) => void = showNotice,
) {
  let view = NO_ACTIONS;
  let session = 0;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<EventActionsView>) => {
    view = { ...view, ...patch };
    listeners.forEach((listener) => listener());
  };

  const openEdit = (scope: EventScope) => {
    if (view.detail) set({ ask: null, edit: { session: ++session, scope, before: toPanel(view.detail.form, scope, event), stale: false } });
  };

  /**
   * 保存的凭据只用一次，也会过期。没存成时换一张新的，填的内容不用重来。
   * 系统里的内容变过就不换，返回 false。
   */
  async function renew(): Promise<boolean> {
    const seen = view.detail;
    try {
      const detail = await source.eventDetail(event);
      if (!seen || !sameDetail(seen, detail)) return false;
      set({ detail });
      return true;
    } catch {
      return false;
    }
  }

  async function submit(form: EventForm, guestsConfirmed: boolean) {
    const { edit, busy } = view;
    if (!edit || !view.detail || busy) return;
    if (edit.stale) return notice(EDIT_STALE);
    set({ busy: true });
    const send = () => source.editEvent(view.detail!.token, edit.scope, form, guestsConfirmed);
    try {
      const result = await send().catch(async (error) => {
        if (!hasCode(error, "preview_changed") || !(await renew())) throw error;
        return send();
      });
      if (result.saved) {
        set({ edit: null, guests: null });
        notice(savedText(result.changed));
        onDone();
      } else if (result.reason === "calendar_guests" && !guestsConfirmed) set({ guests: form });
      else {
        set({ guests: null });
        notice(editFailText(result.reason));
        await renew();
      }
    } catch (error) {
      // 报错里可能带着标题，不写日志
      const stale = hasCode(error, "preview_changed");
      // 保存途中面板可能已经关掉了
      set({ guests: null, ...(view.edit === edit && { edit: { ...edit, stale } }) });
      notice(stale ? EDIT_STALE : editFailText(""));
      if (!stale) await renew();
    } finally {
      set({ busy: false });
    }
  }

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
    ask(kind: EventAskKind) {
      const { detail } = view;
      if (!detail || (kind === "delete" && !detail.can_delete) || (kind === "edit" && !detail.can_edit)) return;
      // 不重复的没有「哪一次」可选，直接进面板
      if (kind === "edit" && !detail.repeating) return openEdit("series");
      set({ ask: { kind, scope: defaultScope(detail) } });
    },
    setScope(scope: EventScope) {
      const { ask, detail } = view;
      // 规则 AIOlist 写不了的系列转不了、删不了，但是能改标题和地点
      if (ask && (scope === "once" || detail?.series || ask.kind === "edit")) set({ ask: { ...ask, scope } });
    },
    cancel: () => set({ ask: null }),
    async confirm() {
      const { ask, detail, busy } = view;
      if (!ask || !detail || busy) return;
      if (ask.kind === "edit") return openEdit(ask.scope);
      set({ busy: true });
      try {
        if (ask.kind === "convert") {
          await source.convertEvent(detail.token, ask.scope);
          notice("已转成待办");
          onDone();
        } else {
          // 有参与人时，确认框里已经写明了可能会通知他们
          const { deleted, reason } = await source.deleteEvent(detail.token, ask.scope, detail.has_guests);
          notice(deleted ? "已从系统日历里删掉" : deleteFailText(reason));
          if (deleted) onDone();
          else await renew();
        }
      } catch {
        // 报错里可能带着标题，不写日志
        notice(ask.kind === "convert" ? "没有转成，这条日程可能刚改过，请重新打开再试" : deleteFailText(null));
      } finally {
        set({ ask: null, busy: false });
      }
    },

    async save(value: TodoFormValue) {
      const { edit, detail } = view;
      if (!edit || !detail) return;
      const form = toEventForm(detail.form, edit.before, value);
      if (sameForm(form, detail.form)) return set({ edit: null });
      await submit(form, false);
    },
    async confirmGuests() {
      if (view.guests) await submit(view.guests, true);
    },
    cancelGuests: () => set({ guests: null }),
    closeEdit() {
      const stale = view.edit?.stale;
      set({ edit: null, guests: null });
      // 详情里还是旧内容，一起关上重读
      if (stale) onDone();
    },
  };
}

export type EventActions = ReturnType<typeof createEventActions>;
