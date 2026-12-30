import {
  useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from "react";
import type { AppSources } from "../api/sources";
import type { TodoAttachment } from "../api/types";
import { dayChanges, toDayForm, toDayInput } from "../days/form";
import type { DayKind, SpecialDay } from "../days/types";
import { currentTime } from "../model/clock";
import { deleteQuestion } from "../model/deletion";
import { todoRef } from "../model/repeat";
import { toTaskItem } from "../model/tasks";
import { CreateSheet, DaySheet, TodoSheet } from "../sheet";
import type { DayFormValue, TodoFormValue } from "../sheet";
import { enableAlarm, readAlarm, type AlarmNeed } from "../system/alarm";
import type { Originals } from "../system/originals";
import ConfirmDialog from "../todo/ConfirmDialog";
import { createTodo, saveTodo, toTodoForm } from "../todo/form";
import { showNotice } from "./Notice";
import { afterSave, partlyText } from "./saved";
import { createSheetStore } from "./sheetStore";

export function dayDeleteQuestion(count: number): string {
  return count === 1 ? "删除这个特殊日？" : `删除 ${count} 个特殊日？`;
}

/**
 * 全应用的新建、编辑面板和删除确认。哪一页都从这里打开，写完调用 onSaved 让各页重读。
 * layer 放在外壳最上面，盖住底栏和子页面。
 */
export function useSheets(
  { todo, days, system }: Pick<AppSources, "todo" | "days" | "system">,
  originals: Originals,
  onSaved: () => void,
) {
  const [store] = useState(createSheetStore);
  const { show, confirm, open } = store;
  const latest = useRef({ todo, days, system, originals, onSaved });
  useLayoutEffect(() => {
    latest.current = { todo, days, system, originals, onSaved };
  }, [todo, days, system, originals, onSaved]);

  const loadTags = useCallback(async () => {
    const source = latest.current.todo;
    const list = await source.tags();
    if (source === latest.current.todo) store.setTags(list);
    return list;
  }, [store]);
  const loadTagsQuietly = useCallback(() => {
    loadTags().catch((e) => console.error("[next] 读取标签失败", e));
  }, [loadTags]);

  /** 不等它，读到了再补进面板 */
  const loadAlarm = useCallback((id?: string) => {
    const which = store.seq;
    void readAlarm(latest.current.system, id).then((alarm) => store.setAlarm(which, alarm));
  }, [store]);

  /** 权限可能变了，给现在打开的面板重读一次。只换说明，填了的都不动 */
  const reloadAlarm = useCallback(() => {
    const content = store.getSnapshot().sheet?.content;
    if (content?.kind === "editTodo") loadAlarm(content.id);
    else if (content?.kind === "newTodo" || content?.kind === "create") loadAlarm();
  }, [store, loadAlarm]);

  // 去系统设置打开权限再回来，缺权限的说明要跟着消失
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") reloadAlarm();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [reloadAlarm]);

  /** 打开新建面板并预填，仍要用户自己点保存。initial.kind 是 event 时打开的是「新建日程」 */
  const fillTodo = useCallback((initial?: Partial<TodoFormValue>) => {
    loadTagsQuietly();
    show({ kind: "newTodo", initial });
    loadAlarm();
  }, [loadTagsQuietly, show, loadAlarm]);
  const newTodo = useCallback(() => fillTodo(), [fillTodo]);
  /** 日历的加号：五个页签，先停在日程，从选中的那天开始 */
  const newEvent = useCallback((date: string) => {
    loadTagsQuietly();
    show({ kind: "create", date });
    loadAlarm();
  }, [loadTagsQuietly, show, loadAlarm]);
  const newDay = useCallback(
    (day: DayKind, initial?: Partial<DayFormValue>) => show({ kind: "newDay", day, initial }),
    [show],
  );
  const editDay = useCallback((day: SpecialDay) => show({ kind: "editDay", day }), [show]);

  const previews = useRef<string[]>([]);
  const dropPreviews = useCallback(() => {
    previews.current.forEach((url) => URL.revokeObjectURL(url));
    previews.current = [];
  }, []);
  const generation = useRef(0);
  useLayoutEffect(() => () => {
    generation.current++;
    dropPreviews();
  }, [dropPreviews]);

  /** 收 TaskItem.id。重复待办改的是以后每一次，所以不论从哪一次点进来，读到的都是现在该做的那次 */
  const editTodo = useCallback(async (key: string) => {
    const { id } = todoRef(key);
    const started = store.seq;
    const mounted = generation.current;
    const { todo } = latest.current;
    const stale = () => store.seq !== started || mounted !== generation.current || todo !== latest.current.todo;
    try {
      const [detail, allTags] = await Promise.all([todo.show(id), loadTags()]);
      if (stale()) return;
      const images = await readPreviews(detail.attachments, (hash) => todo.readImage(hash));
      // 读取途中又打开了别的面板，就不要再盖上去
      if (stale()) {
        images.forEach((url) => URL.revokeObjectURL(url));
        return;
      }
      dropPreviews();
      previews.current = [...images.values()];
      show({
        kind: "editTodo",
        id,
        occurrence: detail.occurrence?.day,
        before: toTodoForm(detail, images),
        subtask: Boolean(detail.parent_id),
        question: deleteQuestion([toTaskItem(detail, allTags)]),
      });
      loadAlarm(id);
    } catch (e) {
      if (stale()) return;
      console.error("[next] 打开编辑面板失败", e);
      // 没读到内容，不知道是待办还是日程
      showNotice("没能打开，请再试一次");
    }
  }, [store, loadTags, dropPreviews, show, loadAlarm]);

  const layer = useMemo(() => <SheetLayer store={store} latest={latest} reloadAlarm={reloadAlarm} />, [store, reloadAlarm]);
  return { open, newTodo, fillTodo, newEvent, editTodo, newDay, editDay, confirm, layer };
}

type Latest = Pick<AppSources, "todo" | "days" | "system"> & { originals: Originals; onSaved(): void };

function SheetLayer({ store, latest, reloadAlarm }: {
  store: ReturnType<typeof createSheetStore>;
  latest: { current: Latest };
  reloadAlarm(): void;
}) {
  const { sheet, saving, tags: loaded, alarm, question } = useSyncExternalStore(
    store.subscribe, store.getSnapshot, store.getSnapshot,
  );
  // 新建时标签晚到不阻塞进场，编辑时首屏要能定位已选标签。
  const deferred = useDeferredValue(loaded);
  const tags = sheet?.content.kind === "editTodo" ? loaded : deferred;
  const onCreateTag = useCallback(async ({ name, color }: { name: string; color: string }) => {
    const { todo } = latest.current;
    const tag = await todo.createTag(name, color);
    if (todo === latest.current.todo) store.setTags([...store.getSnapshot().tags, tag]);
    return tag;
  }, [store, latest]);

  return useMemo(() => {
    const which = sheet?.seq;
    const content = sheet?.content;
    const close = () => store.close(which);
    /** 写入失败时面板留着，填的内容不丢 */
    const write = async (run: () => Promise<number | void>, sorry: string, done: (failed: number) => void = () => {}) => {
      store.setSaving(which, true);
      try {
        const failed = await run();
        close();
        latest.current.onSaved();
        done(failed || 0);
      } catch (e) {
        console.error("[next] 保存失败", e);
        showNotice(sorry);
      } finally {
        store.setSaving(which, false);
      }
    };

    const save = (run: () => Promise<number | void>, value: TodoFormValue | DayFormValue) =>
      void write(run, "没能保存，请再试一次", (failed) =>
        void afterSave(latest.current.system, value, partlyText(failed, value.kind === "todo" ? "子任务或附件" : "附件")));
    const askDelete = async (title: string, run: () => Promise<unknown>, detail?: string, done?: () => void) => {
      if (await store.confirm(title, detail)) {
        void write(async () => void (await run()), "没能删除，请再试一次", done);
      }
    };
    /** 由系统日程转来的，删之前写明原来的日程也会删 */
    const deleteTodo = async (id: string, title: string) => {
      const { todo, originals } = latest.current;
      const { detail, after } = await originals.check([id]);
      await askDelete(title, () => todo.setDeleted(id, true), detail, () => void after());
    };
    const deleteDay = async (day: SpecialDay) => {
      const { days, originals } = latest.current;
      const { detail, after } = await originals.checkDays([day]);
      await askDelete(dayDeleteQuestion(1), () => days.remove([day.id]), detail, () => void after());
    };
    const shared = { session: which, saving, now: currentTime(), onClose: close };
    const onEnableRemind = (need: AlarmNeed) => void enableAlarm(latest.current.system, need, reloadAlarm);
    const todoProps = { ...shared, tags, onCreateTag, alarm, onEnableRemind };
    const saveNew = (value: TodoFormValue) => save(() => createTodo(latest.current.todo, value), value);
    const saveNewDay = (value: DayFormValue) => save(() => latest.current.days.create(toDayInput(value)), value);
    const edit = content?.kind === "editTodo" ? content : null;
    const day = content?.kind === "editDay" ? content.day : null;
    const dayKind = content?.kind === "newDay" ? content.day : day?.kind;

    return (
      <>
        <TodoSheet
          {...todoProps}
          open={content?.kind === "newTodo" || !!edit}
          mode={edit ? "edit" : "new"}
          initial={edit?.before ?? (content?.kind === "newTodo" ? content.initial : undefined)}
          subtask={edit?.subtask}
          onSave={edit ? (value) => save(() => saveTodo(latest.current.todo, edit.id, edit.before, value, edit.occurrence), value) : saveNew}
          onDelete={edit ? () => void deleteTodo(edit.id, edit.question) : undefined}
        />
        <CreateSheet
          {...todoProps}
          open={content?.kind === "create"}
          presetDate={content?.kind === "create" ? content.date : undefined}
          onSaveTodo={saveNew}
          onSaveDay={saveNewDay}
        />
        <DaySheet
          {...shared}
          open={!!dayKind}
          kind={dayKind ?? "birthday"}
          mode={day ? "edit" : "new"}
          initial={day ? toDayForm(day) : content?.kind === "newDay" ? content.initial : undefined}
          onSave={day ? (value) => save(async () => {
            const patch = dayChanges(day, value);
            if (Object.keys(patch).length > 0) await latest.current.days.edit(day.id, patch);
          }, value) : saveNewDay}
          origin={day?.source === "system" ? { readonly: day.source_readonly } : undefined}
          onDelete={day ? () => void deleteDay(day) : undefined}
        />
        <ConfirmDialog
          open={!!question}
          title={question?.title ?? ""}
          onConfirm={() => question?.answer(true)}
          onCancel={() => question?.answer(false)}
        >
          {question?.detail}
        </ConfirmDialog>
      </>
    );
  }, [sheet, saving, tags, alarm, question, store, latest, reloadAlarm, onCreateTag]);
}

/** 没读出来的图片不挡着打开面板，只是没有预览。 */
async function readPreviews(
  attachments: TodoAttachment[],
  read: (sha256: string) => Promise<Uint8Array>,
): Promise<Map<string, string>> {
  const found = await Promise.all(
    attachments.map(async ({ id, blob_sha256, mime, deleted_at }) => {
      if (!blob_sha256 || deleted_at) return null;
      try {
        const bytes = await read(blob_sha256);
        const blob = new Blob([new Uint8Array(bytes)], { type: mime ?? "image/png" });
        return [id, URL.createObjectURL(blob)] as const;
      } catch {
        return null;
      }
    }),
  );
  return new Map(found.filter((entry) => entry !== null));
}
