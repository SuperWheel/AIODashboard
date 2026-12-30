import { showNotice } from "../shell/Notice";
import { feedOf } from "./feed";
import { noteRefused } from "./permission";
import {
  SYSTEM_CALENDAR, type ConnectorDetail, type ConnectorPatch,
  type ReminderStatus, type SettingsKind, type SystemCalendar, type SystemSource,
} from "./types";

/** 正在等用户决定的那一步 */
export type Step =
  | { kind: "calendars"; list: SystemCalendar[]; picked: string[] }
  | { kind: "assistant" };

export interface SystemView {
  calendar: ConnectorDetail | null;
  reminder: ReminderStatus | null;
  /** 系统日历或提醒从没读出来过 */
  failed: boolean;
  step: Step | null;
  busy: boolean;
}

const START: SystemView = {
  calendar: null, reminder: null, failed: false, step: null, busy: false,
};

/** 系统日历的开关和提醒权限的全部状态和流程。不依赖 React，方便测。 */
export function createSystemController(source: SystemSource, notice = showNotice) {
  let view = START;
  let reads = 0;
  let writes = 0;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<SystemView>) => {
    view = { ...view, ...patch };
    listeners.forEach((listener) => listener());
  };

  /** 同一时间只做一件事，连点两下只算一次 */
  async function busy(sorry: string, run: () => Promise<void>) {
    if (view.busy) return;
    set({ busy: true });
    try {
      await run();
    } catch {
      notice(sorry);
    } finally {
      set({ busy: false });
    }
  }

  async function load(): Promise<void> {
    const mine = ++reads;
    const seen = writes;
    const [calendar, reminder] = await Promise.allSettled([
      source.connector(SYSTEM_CALENDAR), source.reminderStatus(),
    ]);
    if (mine !== reads) return;
    // 读的途中改过开关，读到的可能是旧的
    if (seen !== writes) return load();
    const next = {
      calendar: calendar.status === "fulfilled" ? calendar.value : view.calendar,
      reminder: reminder.status === "fulfilled" ? reminder.value : view.reminder,
    };
    set({ ...next, failed: Object.values(next).some((part) => part === null) });
  }

  async function write(patch: ConnectorPatch) {
    const calendar = await source.setConnector(SYSTEM_CALENDAR, patch);
    writes++;
    if (patch.calendars || patch.show === false) feedOf(source).clear();
    set({ calendar });
  }

  /** 权限在页面开着的时候被收回了 */
  async function lost() {
    notice("没有日历权限，先把「读取日历」打开");
    await load();
  }

  async function choose() {
    const { access, calendars, suggested } = await source.calendars();
    if (access !== "granted") return lost();
    const settings = view.calendar?.settings;
    const known = calendars.map(({ id }) => id);
    const saved = settings?.needs_reselect ? [] : (settings?.calendars ?? []).filter((id) => known.includes(id));
    set({ step: { kind: "calendars", list: calendars, picked: saved.length > 0 ? saved : suggested } });
  }

  async function openSettings(kind: SettingsKind) {
    await source.openSettings(kind).catch(() => notice("系统设置没有打开"));
  }

  const LIST_FAILED = "日历没有读出来，再试一次";

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => view,
    load,
    cancel: () => set({ step: null }),

    /** 选过日历的直接打开，没选过的先选，点「完成」才算打开。用途在连接前的抽屉里已经说过 */
    setShow(on: boolean) {
      // 再打开时不能悄悄又把日程发给模型
      if (!on) return busy("没有改成功，再试一次", () => write({ show: false, assistant: false }));
      const settings = view.calendar?.settings;
      if (!settings || settings.needs_reselect || settings.calendars.length === 0) return busy(LIST_FAILED, choose);
      return busy("没有改成功，再试一次", async () => {
        const { access } = await source.calendars();
        if (access !== "granted") return lost();
        await write({ show: true });
      });
    },

    chooseCalendars: () => busy(LIST_FAILED, choose),
    toggleCalendar(id: string) {
      const { step } = view;
      if (step?.kind !== "calendars") return;
      const picked = step.picked.includes(id) ? step.picked.filter((p) => p !== id) : [...step.picked, id];
      set({ step: { ...step, picked } });
    },
    finishCalendars() {
      const { step } = view;
      if (step?.kind !== "calendars" || step.picked.length === 0) return Promise.resolve();
      return busy("没有存上，再试一次", async () => {
        await write({ show: true, calendars: step.picked });
        set({ step: null });
      });
    },

    setAssistant(on: boolean) {
      if (on) return set({ step: { kind: "assistant" } });
      return busy("没有改成功，再试一次", () => write({ assistant: false }));
    },
    acceptAssistant() {
      set({ step: null });
      return busy("没有改成功，再试一次", () => write({ assistant: true }));
    },

    allowReminder() {
      if (view.reminder?.access === "blocked") return openSettings("notification");
      return busy("没能请求权限，再试一次", async () => {
        const reminder = await source.requestReminder();
        set({ reminder });
        if (reminder.access === "granted") return;
        // 刚在这里拒绝过，存待办时就别再问了
        noteRefused();
        notice("通知没有打开，现在不会提醒");
      });
    },
    openSettings,
  };
}

export type SystemController = ReturnType<typeof createSystemController>;
