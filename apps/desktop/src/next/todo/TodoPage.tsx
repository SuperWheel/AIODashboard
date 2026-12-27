import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { TodoSource } from "../api/source";
import GroupCard, { CountBadge, ProgressBadge } from "../home/GroupCard";
import { Plus, Trash } from "../home/icons";
import TaskCard from "../home/TaskCard";
import { LoadFailed } from "../home/TodayCard";
import { useClock } from "../home/useClock";
import { useExpanded } from "../home/useExpanded";
import { localDay } from "../model/day";
import { deleteQuestion } from "../model/deletion";
import { groupTodos, tagFilters, tagGroups } from "../model/groups";
import { summarize } from "../model/tasks";
import type { DayLabel, TaskItem } from "../model/types";
import ConfirmDialog from "./ConfirmDialog";
import { DANGER } from "./danger";
import PickRow from "./PickRow";
import TagFilterBar from "./TagFilterBar";
import { useTaskLayer } from "./useTaskLayer";
import { useTodoData } from "./useTodoData";

interface Section {
  key: string;
  title: ReactNode;
  badge: ReactNode;
  tasks: TaskItem[];
  dayLabel: DayLabel;
}

const roundButton = "nx-glass flex size-[46px] flex-none items-center justify-center rounded-full";

export default function TodoPage({
  source,
  active,
  refreshKey,
  onNewTodo,
  onEditTodo,
  onPicking,
}: {
  source: TodoSource;
  active: boolean;
  refreshKey: number;
  /** 点「+」。不传时按钮不可用 */
  onNewTodo?: () => void;
  /** 详情里点「编辑」。不传时按钮不可用 */
  onEditTodo?: (id: string) => void;
  /** 进出批量选择时通知，外壳要收起助手小球 */
  onPicking?: (picking: boolean) => void;
}) {
  const today = localDay(useClock());
  const list = useTodoData(source, today, active, refreshKey);
  const { tasks, tags } = list;
  const { openDetail, swipe, swipeOpenId, layer } = useTaskLayer({ source, today, list, onEditTodo });
  const [expanded, onToggleExpand] = useExpanded();

  const filters = useMemo(() => tagFilters(tasks ?? [], tags), [tasks, tags]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // 标签可能刚在别处被删掉，那就回到「全部」
  const selected = filters.tags.find((f) => f.tag.id === selectedId)?.tag ?? null;

  // null = 不在批量选择里
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [confirming, setConfirming] = useState(false);
  const picking = picked !== null;
  useEffect(() => onPicking?.(picking), [onPicking, picking]);
  const togglePick = useCallback((id: string) => {
    setPicked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  // 选中之后可能被别处删掉，只算还在的
  const pickedTasks = picked ? (tasks ?? []).filter((t) => picked.has(t.id)) : [];
  const stopConfirm = useCallback(() => setConfirming(false), []);
  const stopPicking = () => {
    setPicked(null);
    setConfirming(false);
  };

  const sections = useMemo<Section[]>(() => {
    if (!tasks) return [];
    if (selected) {
      const { open, done } = tagGroups(tasks, selected.id, today);
      return [
        {
          key: "tag",
          title: (
            <span className="inline-flex items-center gap-[8px]">
              <span
                aria-hidden="true"
                className="size-[10px] rounded-full"
                style={{ background: selected.color }}
              />
              {selected.name}
            </span>
          ),
          badge: <CountBadge count={open.length} />,
          tasks: open,
          dayLabel: "full",
        },
        {
          key: "done",
          title: "已完成",
          badge: <CountBadge count={done.length} />,
          tasks: done,
          dayLabel: "completed",
        },
      ];
    }
    const groups = groupTodos(tasks, today);
    const { done, total } = summarize(groups.today);
    const open = (items: TaskItem[]) => <CountBadge count={items.filter((t) => !t.done).length} />;
    return [
      { key: "late", title: "延期", badge: <CountBadge count={groups.late.length} late />, tasks: groups.late, dayLabel: "today" },
      { key: "today", title: "今天", badge: <ProgressBadge done={done} total={total} />, tasks: groups.today, dayLabel: "today" },
      { key: "next", title: "接下来", badge: open(groups.next), tasks: groups.next, dayLabel: "full" },
      { key: "undated", title: "没有日期", badge: open(groups.undated), tasks: groups.undated, dayLabel: "full" },
    ];
  }, [tasks, selected, today]);
  const visible = sections.filter((s) => s.tasks.length > 0);

  return (
    <>
      <main className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-y-auto overscroll-contain px-[22px] pt-[var(--nx-top)] pb-[calc(var(--nx-nav-h)+24px)]">
        <header className="flex min-h-[46px] flex-none items-center gap-[10px]">
          <h1 className="m-0 min-w-0 flex-1 text-[32px] leading-[1.1] font-bold tracking-[-0.3px]">
            {picked ? "选择待办" : "待办"}
          </h1>
          {picked ? (
            <button
              type="button"
              onClick={stopPicking}
              className="nx-glass h-[46px] flex-none rounded-[23px] px-[18px] text-[15px] leading-none font-semibold"
            >
              取消
            </button>
          ) : (
            <>
              <button
                type="button"
                aria-label="删除待办"
                disabled={visible.length === 0}
                onClick={() => setPicked(new Set())}
                className={roundButton}
              >
                <Trash size={22} />
              </button>
              <button
                type="button"
                aria-label="添加待办"
                aria-disabled={!onNewTodo}
                onClick={onNewTodo}
                className={roundButton}
              >
                <Plus size={22} />
              </button>
            </>
          )}
        </header>
        {!picked && filters.tags.length > 0 && (
          <TagFilterBar
            all={filters.all}
            tags={filters.tags}
            selected={selected?.id ?? null}
            onSelect={setSelectedId}
          />
        )}
        {visible.map((section) => (
          <GroupCard key={section.key} title={section.title} badge={section.badge}>
            <div className="flex flex-col gap-2 pt-2">
              {section.tasks.map((task) =>
                picked ? (
                  <PickRow
                    key={task.id}
                    task={task}
                    today={today}
                    dayLabel={section.dayLabel}
                    hideTag={selected !== null}
                    picked={picked.has(task.id)}
                    onToggle={togglePick}
                  />
                ) : (
                  <TaskCard
                    key={task.id}
                    task={task}
                    today={today}
                    dayLabel={section.dayLabel}
                    hideTag={selected !== null}
                    expanded={expanded.has(task.id)}
                    onToggleExpand={onToggleExpand}
                    onToggleDone={list.toggleDone}
                    onOpenDetail={openDetail}
                    swipe={swipe}
                    swipeOpen={swipeOpenId === task.id}
                  />
                ),
              )}
            </div>
          </GroupCard>
        ))}
        {tasks && visible.length === 0 && (
          <p className="m-0 px-1 text-[15px] leading-[1.6] text-[var(--nx-ink-3)]">
            {selected ? `「${selected.name}」下面还没有待办。` : "还没有待办。"}
          </p>
        )}
        {!tasks && list.failed && <LoadFailed onRetry={list.reload}>没有读到待办。</LoadFailed>}
      </main>
      {pickedTasks.length > 0 && (
        <button
          type="button"
          aria-label={`删除选中的 ${pickedTasks.length} 项`}
          onClick={() => setConfirming(true)}
          className="absolute bottom-[calc(var(--nx-nav-h)+18px)] left-1/2 z-10 flex h-[52px] -translate-x-1/2 items-center gap-[8px] rounded-[26px] pr-[24px] pl-[20px] text-[16px] leading-none font-semibold whitespace-nowrap"
          style={DANGER}
        >
          <Trash size={22} />
          删除 <span className="nx-num font-extrabold">{pickedTasks.length}</span> 项
        </button>
      )}
      {layer}
      {confirming && pickedTasks.length > 0 && (
        <ConfirmDialog
          title={deleteQuestion(pickedTasks)}
          onConfirm={() => {
            list.remove(pickedTasks.map((t) => t.id));
            stopPicking();
          }}
          onCancel={stopConfirm}
        />
      )}
    </>
  );
}
