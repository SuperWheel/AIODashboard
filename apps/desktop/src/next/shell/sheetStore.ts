import type { Tag } from "../api/types";
import type { DayKind, SpecialDay } from "../days/types";
import type { DayFormValue, TodoFormValue } from "../sheet";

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
  question: { title: string; answer(yes: boolean): void } | null;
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
  let state: Snapshot = { sheet: null, saving: false, tags: [], question: null };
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
      update({ sheet: { seq: ++seq, content }, saving: false });
    },
    close(which: number | undefined) {
      if (state.sheet && state.sheet.seq === which) update({ sheet: null, saving: false });
    },
    setSaving(which: number | undefined, saving: boolean) {
      if (state.sheet && state.sheet.seq === which && state.saving !== saving) update({ saving });
    },
    setTags(tags: Tag[]) {
      update({ tags });
    },
    confirm(title: string) {
      return new Promise<boolean>((resolve) => {
        update({
          question: {
            title,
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
