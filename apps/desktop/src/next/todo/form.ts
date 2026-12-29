import type { TodoSource } from "../api/source";
import type { TodoDetail } from "../api/types";
import { repeatOf } from "../model/repeat";
import type { TodoFormValue } from "../sheet/types";
import { toCreateParams, todoChanges } from "../sheet/value";

/** previews：图片附件 id → 预览地址，没读出来的不在里面。 */
export function toTodoForm(todo: TodoDetail, previews: ReadonlyMap<string, string>): TodoFormValue {
  const attachments = todo.attachments
    .filter((a) => !a.deleted_at)
    .sort((a, b) => a.sort_order - b.sort_order);
  return {
    kind: todo.kind,
    title: todo.title,
    notes: todo.notes,
    // 编辑的是自己填的时间，不是跟随父任务之后生效的
    schedule: todo.schedule,
    repeat: repeatOf(todo),
    color: todo.color,
    reminders: todo.reminders,
    remind_alarm: todo.remind_alarm ?? false,
    location: todo.location,
    tag_id: todo.tag_id,
    children: (todo.children ?? []).map(({ id, title }) => ({ id, title })),
    links: attachments.flatMap((a) =>
      a.kind === "link" && a.url ? [{ id: a.id, url: a.url, title: a.title }] : [],
    ),
    images: attachments.flatMap((a) =>
      a.kind === "image"
        ? [{ id: a.id, title: a.title ?? "图片", file: null, preview: previews.get(a.id) ?? null }]
        : [],
    ),
  };
}

/** 逐个执行，返回失败了几个。前一个没成功不影响后面的。 */
async function countFailures(jobs: (() => Promise<unknown>)[]): Promise<number> {
  let failed = 0;
  for (const job of jobs) {
    try {
      await job();
    } catch (e) {
      console.error("[next] 待办的子任务或附件没有存上", e);
      failed += 1;
    }
  }
  return failed;
}

/** 待办本身没建成就抛错；建成后图片逐张上传，返回没传上的张数。 */
export async function createTodo(source: TodoSource, value: TodoFormValue): Promise<number> {
  const todo = await source.create(toCreateParams(value));
  return countFailures(
    value.images.flatMap(({ file }) => (file ? [() => source.attachImage(todo.id, file)] : [])),
  );
}

/** 待办本身没改成就抛错；子任务和附件在后端各是一条命令，返回没存上的条数。 */
export async function saveTodo(
  source: TodoSource,
  id: string,
  before: TodoFormValue,
  after: TodoFormValue,
  /** 重复待办：面板打开时看到的是哪一次 */
  occurrence?: string,
): Promise<number> {
  const { patch, children, attachments } = todoChanges(before, after);
  if (Object.keys(patch).length > 0) await source.edit(id, patch, occurrence);
  return countFailures([
    ...children.added.map((title) => () => source.create({ title, parentId: id })),
    ...children.renamed.map((c) => () => source.edit(c.id, { title: c.title })),
    ...children.removed.map((child) => () => source.setDeleted(child, true)),
    ...attachments.addedLinks.map((url) => () => source.attachLink(id, url)),
    ...attachments.addedImages.flatMap(({ file }) =>
      file ? [() => source.attachImage(id, file)] : [],
    ),
    ...attachments.removed.map((attachment) => () => source.detach(attachment)),
  ]);
}
