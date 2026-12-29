import { useCallback, useMemo, useRef, useState } from "react";
import type { TodoSource } from "../api/source";
import TaskDetailDialog from "../home/TaskDetailDialog";
import { currentTime } from "../model/clock";
import { localTime } from "../model/day";
import { todoRef } from "../model/repeat";
import { applyDone, toTaskItem } from "../model/tasks";
import type { TaskItem } from "../model/types";
import { showNotice } from "../shell/Notice";
import type { TodoFormValue } from "../sheet";
import { presetSchedule } from "../sheet/schedule";
import type { PageKey } from "../shell/pages";
import type { useSheets } from "../shell/useSheets";
import { pageOf, parseLink, type LinkTarget } from "./parse";

/** 打开页面时要停在哪里。每次跳转都是新的对象，页面靠它认出「又跳了一次」 */
export type Focus = LinkTarget;

interface Shell {
  today: string;
  /** 换页，并收起盖在上面的子页面 */
  navigate(page: PageKey): void;
  openAllDays(): void;
  /** 打开某个特殊日的贺卡；找不到返回 false */
  openDay(id: string): boolean;
  sheets: Pick<ReturnType<typeof useSheets>, "fillTodo" | "newDay" | "editTodo">;
  onSaved(): void;
}

/**
 * 应用内地址的跳转。地址只打开界面：新建面板预填好之后，仍要用户自己点保存。
 * layer 是「某条待办」的详情弹窗，放在页面之上。
 */
export function useLinks(source: TodoSource, shell: Shell) {
  const { today, navigate, openAllDays, openDay, sheets, onSaved } = shell;
  const { fillTodo, newDay, editTodo } = sheets;
  const [focus, setFocus] = useState<Focus | null>(null);
  const [detail, setDetail] = useState<TaskItem | null>(null);
  // 去了别处之后，还没读完的详情不能再弹出来
  const turn = useRef(0);
  const clearFocus = useCallback(() => {
    turn.current++;
    setFocus(null);
  }, []);
  const closeDetail = useCallback(() => setDetail(null), []);

  const readTask = useCallback(async (id: string) => {
    const [todo, tags] = await Promise.all([source.show(id), source.tags()]);
    if (todo.deleted_at) throw new Error("已删除");
    return toTaskItem(todo, tags);
  }, [source]);

  /** 返回 false 是认不出来的地址。内容已经不在的，去到那一页并提示。 */
  const open = useCallback((url: string): boolean => {
    const target = parseLink(url);
    if (!target) return false;
    const mine = ++turn.current;
    const page = pageOf(target);
    if (page) navigate(page);
    setFocus(target);
    setDetail(null);
    switch (target.to) {
      case "todo_detail":
        readTask(target.id).then(
          (task) => mine === turn.current && setDetail(task),
          () => mine === turn.current && showNotice("没找到这条待办，可能已经删了"),
        );
        break;
      case "days":
        openAllDays();
        break;
      case "special_day":
        if (!openDay(target.id)) showNotice("没找到这个特殊日，可能已经删了");
        break;
      case "new_todo":
      case "new_event": {
        const { title, repeat, tag, reminders, location, notes, links } = target;
        const isEvent = target.to === "new_event";
        // 日程一定有时间，地址里没写就先填今天下一个整点起一小时
        const schedule = target.schedule ?? (isEvent ? presetSchedule(today, localTime(currentTime())) : null);
        const initial: Partial<TodoFormValue> = {
          kind: isEvent ? "event" : "todo",
          title,
          ...(schedule && { schedule }),
          ...(isEvent && target.color && { color: target.color }),
          ...(repeat && { repeat }),
          ...(reminders && { reminders }),
          ...(location && { location }),
          ...(notes && { notes }),
          ...(links && { links: links.map((url) => ({ id: null, url, title: null })) }),
          ...(!isEvent && target.children && { children: target.children.map((child) => ({ id: null, title: child })) }),
        };
        if (!tag) {
          fillTodo(initial);
          break;
        }
        // 卡片放了一会儿，标签可能已经删了，带着它会存不进去
        source.tags().then((tags) => tags.some((t) => t.id === tag), () => false)
          .then((known) => mine === turn.current && fillTodo({ ...initial, ...(known && { tag_id: tag }) }));
        break;
      }
      case "new_day":
        newDay(target.kind, {
          title: target.name,
          ...(target.day && { date: target.day }),
          ...(target.repeat && { repeat: target.repeat }),
          ...(target.remind !== undefined && { remind: target.remind }),
          ...(target.color && { color: target.color }),
          ...(target.notes && { notes: target.notes }),
        });
    }
    return true;
  }, [source, today, navigate, openAllDays, openDay, fillTodo, newDay, readTask]);

  const loadDetail = useCallback((key: string) => source.show(todoRef(key).id), [source]);
  const loadImage = useCallback((sha256: string) => source.readImage(sha256), [source]);
  const layer = useMemo(() => (
    <TaskDetailDialog
      task={detail}
      today={today}
      loadDetail={loadDetail}
      loadImage={loadImage}
      onToggleDone={(key, done) => {
        const root = detail?.id;
        const { id, occurrence } = todoRef(key);
        source.setDone(id, done, occurrence).then(
          async () => {
            onSaved();
            // 等待期间可能已经关掉，或换成了另一条
            const next = root ? await readTask(todoRef(root).id) : null;
            // 做完一次后读到的是下一次，弹窗仍停在刚才那次
            setDetail((now) => {
              if (!now || now.id !== root) return now;
              return next && next.id !== root ? applyDone([now], key, done)[0] : next;
            });
          },
          () => showNotice("没能保存，请再试一次"),
        ).catch(() => {});
      }}
      onEdit={(id) => {
        closeDetail();
        void editTodo(id);
      }}
      onClose={closeDetail}
    />
  ), [detail, today, loadDetail, loadImage, source, onSaved, readTask, closeDetail, editTodo]);

  return { open, focus, clearFocus, layer };
}
