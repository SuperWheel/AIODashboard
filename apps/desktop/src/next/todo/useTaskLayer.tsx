import { useCallback, useEffect, useState } from "react";
import type { TodoSource } from "../api/source";
import TaskDetailDialog from "../home/TaskDetailDialog";
import type { TaskList } from "../home/useTaskList";
import { deleteQuestion } from "../model/deletion";
import { todoRef } from "../model/repeat";
import { findTask } from "../model/tasks";
import type { TaskItem } from "../model/types";
import { useOriginalCheck } from "../system/originals";
import ConfirmDialog from "./ConfirmDialog";
import { useSwipeDelete } from "./useSwipeDelete";

/**
 * 有任务卡片的页面共用的两样弹层：长按看详情、左滑删除前的确认。左滑的「编辑」直接走 onEditTodo。
 */
export function useTaskLayer({
  source,
  today,
  list: { tasks, toggleDone, remove },
  onEditTodo,
}: {
  source: TodoSource;
  today: string;
  list: Pick<TaskList, "tasks" | "toggleDone" | "remove">;
  onEditTodo?: (id: string) => void;
}) {
  // 只记 id：弹窗里勾选之后，标题旁的状态要跟着列表一起变
  const [detailId, setDetailId] = useState<string | null>(null);
  const detail = tasks && detailId ? findTask(tasks, detailId) : null;
  // 任务被移走后要忘掉它，否则移回来时弹窗会自己再打开
  const lost = detailId !== null && !detail;
  useEffect(() => {
    if (lost) setDetailId(null);
  }, [lost]);
  const openDetail = useCallback((task: TaskItem) => setDetailId(task.id), []);
  const closeDetail = useCallback(() => setDetailId(null), []);
  const loadDetail = useCallback((key: string) => source.show(todoRef(key).id), [source]);
  const loadImage = useCallback((sha256: string) => source.readImage(sha256), [source]);

  const swipe = useSwipeDelete(useCallback((id: string, after?: () => void) => remove([id], after), [remove]), onEditTodo);
  const target = tasks && swipe.targetId ? findTask(tasks, swipe.targetId) : null;
  const original = useOriginalCheck(target ? [target.id] : null);

  const layer = (
    <>
      <TaskDetailDialog
        task={detail ?? null}
        today={today}
        loadDetail={loadDetail}
        loadImage={loadImage}
        onToggleDone={toggleDone}
        onEdit={onEditTodo && ((id) => {
          closeDetail();
          onEditTodo(id);
        })}
        onClose={closeDetail}
      />
      <ConfirmDialog
        open={!!target && !!original}
        title={target ? deleteQuestion([target]) : ""}
        onConfirm={() => swipe.confirm(() => void original?.after())}
        onCancel={swipe.cancel}
      >
        {original?.detail}
      </ConfirmDialog>
    </>
  );

  return { openDetail, swipe: swipe.rows, swipeOpenId: swipe.openId, closeSwipe: swipe.close, layer };
}
