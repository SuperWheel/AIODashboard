import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppSources } from "../api/sources";
import type { Tag, TodoAttachment } from "../api/types";
import { dayChanges, toDayForm, toDayInput } from "../days/form";
import type { DayKind, SpecialDay } from "../days/types";
import { currentTime } from "../model/clock";
import { deleteQuestion } from "../model/deletion";
import { toTaskItem } from "../model/tasks";
import { CreateSheet, DaySheet, TodoSheet } from "../sheet";
import type { DayFormValue, TodoFormValue } from "../sheet";
import ConfirmDialog from "../todo/ConfirmDialog";
import { createTodo, saveTodo, toTodoForm } from "../todo/form";
import { showNotice } from "./Notice";

type Content =
  | { kind: "newTodo" }
  | { kind: "create"; date: string }
  | { kind: "editTodo"; id: string; before: TodoFormValue; subtask: boolean; question: string }
  | { kind: "newDay"; day: DayKind }
  | { kind: "editDay"; day: SpecialDay };

const partly = (failed: number) => showNotice(`已保存，但有 ${failed} 项子任务或附件没存上`);

export function dayDeleteQuestion(count: number): string {
  return count === 1 ? "删除这个特殊日？" : `删除 ${count} 个特殊日？`;
}

/**
 * 全应用的新建、编辑面板和删除确认。哪一页都从这里打开，写完调用 onSaved 让各页重读。
 * layer 放在外壳最上面，盖住底栏和子页面。
 */
export function useSheets(
  { todo, days }: Pick<AppSources, "todo" | "days">,
  onSaved: () => void,
) {
  // 关闭有收起过渡，内容要留到放完，所以「开着的是哪一次」和内容分开存
  const [sheet, setSheet] = useState<{ seq: number; content: Content } | null>(null);
  const [openSeq, setOpenSeq] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);
  const show = useCallback((content: Content) => {
    seq.current += 1;
    setSheet({ seq: seq.current, content });
    setOpenSeq(seq.current);
    setSaving(false);
  }, []);

  const [tags, setTags] = useState<Tag[]>([]);
  const loadTags = useCallback(async () => {
    const list = await todo.tags();
    setTags(list);
    return list;
  }, [todo]);
  const loadTagsQuietly = useCallback(() => {
    loadTags().catch((e) => console.error("[next] 读取标签失败", e));
  }, [loadTags]);
  const onCreateTag = useCallback(async ({ name, color }: { name: string; color: string }) => {
    const tag = await todo.createTag(name, color);
    setTags((list) => [...list, tag]);
    return tag;
  }, [todo]);

  const [question, setQuestion] = useState<{ title: string; answer(yes: boolean): void } | null>(null);
  const confirm = useCallback(
    (title: string) => new Promise<boolean>((resolve) => {
      setQuestion({
        title,
        answer: (yes) => {
          setQuestion(null);
          resolve(yes);
        },
      });
    }),
    [],
  );

  const newTodo = useCallback(() => {
    loadTagsQuietly();
    show({ kind: "newTodo" });
  }, [loadTagsQuietly, show]);
  const newEvent = useCallback((date: string) => {
    loadTagsQuietly();
    show({ kind: "create", date });
  }, [loadTagsQuietly, show]);
  const newDay = useCallback((day: DayKind) => show({ kind: "newDay", day }), [show]);
  const editDay = useCallback((day: SpecialDay) => show({ kind: "editDay", day }), [show]);

  const previews = useRef<string[]>([]);
  const dropPreviews = useCallback(() => {
    previews.current.forEach((url) => URL.revokeObjectURL(url));
    previews.current = [];
  }, []);
  useEffect(() => dropPreviews, [dropPreviews]);

  const editTodo = useCallback(async (id: string) => {
    const started = seq.current;
    try {
      const [detail, allTags] = await Promise.all([todo.show(id), loadTags()]);
      const images = await readPreviews(detail.attachments, (hash) => todo.readImage(hash));
      // 读取途中又打开了别的面板，就不要再盖上去
      if (seq.current !== started) {
        images.forEach((url) => URL.revokeObjectURL(url));
        return;
      }
      dropPreviews();
      previews.current = [...images.values()];
      show({
        kind: "editTodo",
        id,
        before: toTodoForm(detail, images),
        subtask: Boolean(detail.parent_id),
        question: deleteQuestion([toTaskItem(detail, allTags)]),
      });
    } catch (e) {
      console.error("[next] 打开编辑面板失败", e);
      showNotice("没能打开这条待办");
    }
  }, [todo, loadTags, dropPreviews, show]);

  const layer = useMemo(() => {
    const close = (which: number) => setOpenSeq((now) => (now === which ? null : now));
    /** 写入失败时面板留着，填的内容不丢 */
    const write = async (which: number, run: () => Promise<number | void>, sorry: string) => {
      setSaving(true);
      try {
        const failed = await run();
        if (failed) partly(failed);
        close(which);
        onSaved();
      } catch (e) {
        console.error("[next] 保存失败", e);
        showNotice(sorry);
      } finally {
        if (seq.current === which) setSaving(false);
      }
    };

    const form = () => {
      if (!sheet) return null;
      const { seq: which, content } = sheet;
      const save = (run: () => Promise<number | void>) => void write(which, run, "没能保存，请再试一次");
      const shared = {
        open: openSeq === which,
        saving,
        now: currentTime(),
        onClose: () => close(which),
      };
      const todoProps = { ...shared, tags, onCreateTag, hideRepeat: true };
      const saveNew = (value: TodoFormValue) => save(() => createTodo(todo, value));
      const saveNewDay = (value: DayFormValue) => save(() => days.create(toDayInput(value)));
      const askDelete = async (title: string, run: () => Promise<unknown>) => {
        if (await confirm(title)) {
          void write(which, async () => void (await run()), "没能删除，请再试一次");
        }
      };

      switch (content.kind) {
        case "newTodo":
          return <TodoSheet key={which} {...todoProps} mode="new" onSave={saveNew} />;
        case "create":
          return (
            <CreateSheet
              key={which}
              {...todoProps}
              presetDate={content.date}
              onSaveTodo={saveNew}
              onSaveDay={saveNewDay}
            />
          );
        case "editTodo": {
          const { id, before, subtask } = content;
          return (
            <TodoSheet
              key={which}
              {...todoProps}
              mode="edit"
              initial={before}
              subtask={subtask}
              onSave={(value) => save(() => saveTodo(todo, id, before, value))}
              onDelete={() => void askDelete(content.question, () => todo.setDeleted(id, true))}
            />
          );
        }
        case "newDay":
          return <DaySheet key={which} {...shared} kind={content.day} onSave={saveNewDay} />;
        case "editDay": {
          const { day } = content;
          return (
            <DaySheet
              key={which}
              {...shared}
              kind={day.kind}
              mode="edit"
              initial={toDayForm(day)}
              onSave={(value) => save(async () => {
                const patch = dayChanges(day, value);
                if (Object.keys(patch).length > 0) await days.edit(day.id, patch);
              })}
              onDelete={() => void askDelete(dayDeleteQuestion(1), () => days.remove([day.id]))}
            />
          );
        }
      }
    };

    return (
      <>
        {form()}
        {question && (
          <ConfirmDialog
            title={question.title}
            onConfirm={() => question.answer(true)}
            onCancel={() => question.answer(false)}
          />
        )}
      </>
    );
  }, [sheet, openSeq, saving, tags, question, todo, days, onCreateTag, confirm, onSaved]);

  return { open: openSeq !== null, newTodo, newEvent, editTodo, newDay, editDay, confirm, layer };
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
