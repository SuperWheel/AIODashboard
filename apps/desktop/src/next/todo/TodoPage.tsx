import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TodoSource } from "../api/source";
import { CountBadge, GroupPresence, ProgressBadge } from "../home/GroupCard";
import { Plus, TrashIcon } from "../home/icons";
import TaskCard from "../home/TaskCard";
import { LoadFailed } from "../home/TodayCard";
import { useClock } from "../home/useClock";
import { useExpanded } from "../home/useExpanded";
import { useTaskPositions } from "../home/useTaskPositions";
import { localDay } from "../model/day";
import { deleteQuestion } from "../model/deletion";
import { groupTodos, searchTasks, tagFilters, tagGroups } from "../model/groups";
import { summarize } from "../model/tasks";
import type { DayLabel, TaskItem } from "../model/types";
import { Collapse, EnterStagger, FlipList, PinHeader, PinPart, Presence, SwapView } from "../motion";
import { useBack } from "../shell/back";
import { PIN_BLEED, PinTitle, ROUND_SCALE, ROW_LIFT } from "../shell/PinTitle";
import { NewTagFields, useNewTag } from "../sheet";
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

/** 标签胶囊的行中心：--nx-top + 82 → + 62 */
const TAG_LIFT = -20;

function TodoTitleRow({ picking, empty, onSelect, onCancel, onNewTodo }: {
  picking: boolean;
  empty: boolean;
  onSelect: () => void;
  onCancel: () => void;
  onNewTodo?: () => void;
}) {
  return (
    <div className="flex min-h-[46px] flex-none items-center gap-[10px]">
      <PinTitle>
        <SwapView swapKey={picking ? "pick" : "todo"} axis="x" direction={0}>
          {picking ? "选择待办" : "待办"}
        </SwapView>
      </PinTitle>
      <PinPart
        origin="right center"
        to={{ y: ROW_LIFT, scale: ROUND_SCALE }}
        className="relative flex flex-none items-center gap-[10px]"
      >
        <Presence
          open={picking} preset="scale" as="button" type="button" data-press="button"
          onClick={onCancel}
          className={`nx-glass h-[46px] flex-none rounded-[23px] px-[18px] text-[15px] leading-none font-semibold ${picking ? "" : "absolute right-0"}`}
        >
          取消
        </Presence>
        <Presence
          open={!picking} preset="scale" as="button" type="button" data-press="icon"
          aria-label="删除待办"
          disabled={empty}
          onClick={onSelect}
          className={`${roundButton} ${picking ? "absolute right-[56px]" : ""}`}
        >
          <TrashIcon size={22} />
        </Presence>
        <Presence
          open={!picking} preset="scale" as="button" type="button" data-press="icon"
          aria-label="添加待办"
          aria-disabled={!onNewTodo}
          onClick={onNewTodo}
          className={`${roundButton} ${picking ? "absolute right-0" : ""}`}
        >
          <Plus size={22} />
        </Presence>
      </PinPart>
    </div>
  );
}

export default function TodoPage({
  source,
  active,
  refreshKey,
  focus,
  onNewTodo,
  onEditTodo,
  onPicking,
}: {
  source: TodoSource;
  active: boolean;
  refreshKey: number;
  /** 从别处跳过来时要找什么。每次跳转传新的对象 */
  focus?: { q?: string } | null;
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
  // 要找的字，点任何一个标签（包括「全部」）就结束
  const [query, setQuery] = useState(focus?.q ?? "");
  const selectTag = useCallback((id: string | null) => {
    setSelectedId(id);
    setQuery("");
  }, []);
  useEffect(() => {
    if (!focus) return;
    setSelectedId(null);
    setQuery(focus.q ?? "");
  }, [focus]);
  // 标签可能刚在别处被删掉，那就回到「全部」
  const selected = filters.tags.find((f) => f.tag.id === selectedId)?.tag ?? null;

  // 一个标签都没有时，标签栏给一个「添加标签」，在下面展开填名字、选颜色
  const [addingTag, setAddingTag] = useState(false);
  const toggleAddTag = useCallback(() => setAddingTag((open) => !open), []);
  const noTags = tasks !== null && filters.tags.length === 0;
  const newTag = useNewTag(tags, ({ name, color }) => source.createTag(name, color), () => {
    setAddingTag(false);
    list.reload();
  });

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
  useBack(picking, stopPicking);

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
    if (query) {
      const { open, done } = searchTasks(tasks, query, today);
      return [
        { key: "tag", title: `搜索「${query}」`, badge: <CountBadge count={open.length} />, tasks: open, dayLabel: "full" },
        { key: "done", title: "已完成", badge: <CountBadge count={done.length} />, tasks: done, dayLabel: "completed" },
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
  }, [tasks, selected, query, today]);
  const groupedTasks = useMemo(() => sections.map(section => section.tasks), [sections]);
  const groups = useTaskPositions(groupedTasks);
  const empty = groups.every(rows => !rows.length);
  const loaded = useRef(false);
  useEffect(() => {
    if (tasks) loaded.current = true;
  }, [tasks]);

  return (
    <>
      <main className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-y-auto overscroll-contain px-[22px] scroll-pt-[calc(var(--nx-top)+92px)] pb-[calc(var(--nx-nav-h)+24px)]">
        <PinHeader rows={picking ? 1 : 2} className={`${PIN_BLEED} gap-[18px]`}>
          <TodoTitleRow
            picking={picking}
            empty={empty}
            onSelect={() => setPicked(new Set())}
            onCancel={stopPicking}
            onNewTodo={onNewTodo}
          />
          <PinPart to={{ y: TAG_LIFT }} className="-mx-[22px] -mb-[18px] flex-none">
            <Collapse open={!picking} innerClassName="flow-root px-[22px] pb-[18px]">
              <TagFilterBar
                all={tasks && filters.all}
                tags={filters.tags}
                selected={selected?.id ?? null}
                onSelect={selectTag}
                canAdd={noTags}
                adding={addingTag}
                onAdd={toggleAddTag}
              />
            </Collapse>
          </PinPart>
        </PinHeader>
        <Collapse open={!picking && noTags && addingTag}
          className="-mx-[22px] -mb-[18px] flex-none" innerClassName="flow-root px-[22px] pb-[18px]">
          <section aria-label="添加标签" className="nx-glass rounded-[24px]">
            <NewTagFields tag={newTag} />
          </section>
        </Collapse>
        <EnterStagger id="todo" ready={active && tasks !== null} className="contents" selector=":scope > .nx-glass">
          {sections.map((section, index) => (
            <GroupPresence
              key={section.key}
              open={groups[index].length > 0}
              appear={loaded.current}
              title={section.title}
              badge={section.badge}
            >
              <FlipList gap={8} className="pt-2">
                {groups[index].map((task) => (
                  <PickRow
                    key={task.id}
                    task={task}
                    today={today}
                    dayLabel={section.dayLabel}
                    hideTag={selected !== null}
                    picking={picking}
                    picked={picked?.has(task.id) ?? false}
                    onToggle={togglePick}
                  >
                    <TaskCard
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
                  </PickRow>
                ))}
              </FlipList>
            </GroupPresence>
          ))}
        </EnterStagger>
        <Presence open={!!tasks && empty} as="p"
          className="m-0 px-1 text-[15px] leading-[1.6] text-[var(--nx-ink-3)]">
          {query ? `没有找到「${query}」。点「全部」看所有待办。` : selected ? `「${selected.name}」下面还没有待办。` : "还没有待办。"}
        </Presence>
        <Presence open={!tasks && list.failed}>
          <LoadFailed onRetry={list.reload}>没有读到待办。</LoadFailed>
        </Presence>
      </main>
      <Presence open={pickedTasks.length > 0} preset="rise"
        className="absolute bottom-[calc(var(--nx-nav-h)+18px)] left-1/2 z-10 -translate-x-1/2">
        <button
          type="button"
          data-press="button"
          aria-label={`删除选中的 ${pickedTasks.length} 项`}
          onClick={() => setConfirming(true)}
          className="flex h-[52px] items-center gap-[8px] rounded-[26px] pr-[24px] pl-[20px] text-[16px] leading-none font-semibold whitespace-nowrap"
          style={DANGER}
        >
          <TrashIcon size={22} />
          删除 <span className="nx-num font-extrabold">{pickedTasks.length}</span> 项
        </button>
      </Presence>
      {layer}
      <ConfirmDialog
        open={confirming && pickedTasks.length > 0}
        title={pickedTasks.length ? deleteQuestion(pickedTasks) : ""}
        onConfirm={() => {
          list.remove(pickedTasks.map((t) => t.id));
          stopPicking();
        }}
        onCancel={stopConfirm}
      />
    </>
  );
}
