import type { Tag } from "../api/types";
import type { DayKind, SpecialDay } from "../days/types";
import type { DayFormValue, TodoFormValue } from "../sheet";
import { NO_ALARM, type AlarmInfo } from "../system/alarm";

type Content =
  | { kind: "newTodo"; initial?: Partial<TodoFormValue> }
  | { kind: "create"; date: string }
  | { kind: "editTodo"; id: string; occurrence?: string; before: TodoFormValue; subtask: boolean; question: string }
  | { kind: "newDay"; day: DayKind; initial?: Partial<DayFormValue> }
  | { kind: "editDay"; day: SpecialDay };

interface Snapshot {
  sheet: { seq: number; content: Content } | null;
  saving: boolean;
  tags: Tag[];
  /** 打开的这个面板要用的 */
  alarm: AlarmInfo;
  question: { title: string; detail?: string; answer(yes: boolean): void } | null;
}

function listeners() {
  const callbacks = new Set<() => void>();
  return {
    subscribe(callback: () => void) {
      callbacks.add(callback);
      return () => callbacks.delete(callback);
    },
    notify: () => callbacks.forEach((callback) => callback()),
  };
}

export function createSheetStore() {
  const layer = listeners();
  const orb = listeners();
  let seq = 0;
  let state: Snapshot = { sheet: null, saving: false, tags: [], alarm: NO_ALARM, question: null };
  const isOpen = () => state.sheet !== null;

  function update(patch: Partial<Snapshot>) {
    const wasOpen = isOpen();
    state = { ...state, ...patch };
    layer.notify();
    if (wasOpen !== isOpen()) orb.notify();
  }

  return {
    subscribe: layer.subscribe,
    getSnapshot: () => state,
    open: { subscribe: orb.subscribe, getSnapshot: isOpen },
    get seq() { return seq; },
    show(content: Content) {
      update({ sheet: { seq: ++seq, content }, saving: false, alarm: NO_ALARM });
    },
    close(which: number | undefined) {
      if (state.sheet && state.sheet.seq === which) update({ sheet: null, saving: false });
    },
    setSaving(which: number | undefined, saving: boolean) {
      if (state.sheet && state.sheet.seq === which && state.saving !== saving) update({ saving });
    },
    /** 读到时面板可能已经换了 */
    setAlarm(which: number, alarm: AlarmInfo) {
      if (state.sheet?.seq === which) update({ alarm });
    },
    setTags(tags: Tag[]) {
      update({ tags });
    },
    confirm(title: string, detail?: string) {
      return new Promise<boolean>((resolve) => {
        update({
          question: {
            title,
            detail,
            answer(yes) {
              update({ question: null });
              resolve(yes);
            },
          },
        });
      });
    },
  };
}
