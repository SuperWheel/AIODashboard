import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { localDay, localTime } from "../model/day";
import { FlipList, Presence } from "../motion";
import { nextHour } from "./dates";
import { PlusIcon, TrashIcon } from "./icons";
import { DatePanel, TimeWheels } from "./pickers";
import * as when from "./schedule";
import type {
  SheetCarry, SheetChild, SheetImage, SheetKind, SheetTag, TodoFormValue, TodoSheetMode,
} from "./types";
import {
  AddPill, Card, Choices, ChoicePill, ClearButton, Divider, GrowingText, LineField, Pill, Reveal, Row,
  Sheet, SheetContent, Switch, TypeTabs, useAccordion, useSheetValue, ValueRow,
} from "./ui";
import { EMPTY_TODO, linkText, LOCATION_MAX, normalizeUrl, TAG_NAME_MAX } from "./value";

export interface TodoSheetProps {
  mode: TodoSheetMode;
  /** 默认 true；改成 false 时放完收起过渡再卸下，表单内容随之清空 */
  open?: boolean;
  /** 同类面板退场途中再次打开时，重置表单。 */
  session?: number;
  /** 编辑时是原来的内容；新建时可以带一部分预填 */
  initial?: Partial<TodoFormValue>;
  /** event：开始预填成这一天的下一个整点、一小时；new：只预填开始日期 */
  presetDate?: string;
  tags: SheetTag[];
  /** 不传就没有「+ 新标签」 */
  onCreateTag?(input: { name: string; color: string }): Promise<SheetTag>;
  onSave(value: TodoFormValue): void;
  onClose(): void;
  /** 只在 edit 里出现；确认窗由调用方弹 */
  onDelete?(): void;
  /** 只在 event 里出现那排类型；不传就不显示 */
  onSwitchType?(kind: SheetKind, carry: SheetCarry): void;
  /** 后端这一轮不做重复，可以先藏起来 */
  hideRepeat?: boolean;
  hideRemind?: boolean;
  /** 编辑的是子任务：没有自己的子任务，允许只填时间（日期跟随父任务） */
  subtask?: boolean;
  /** 正在保存时保存按钮不可用 */
  saving?: boolean;
  /** 演示和测试用；默认当前时间 */
  now?: Date;
  /** 演示用：打开时就展开哪一处 */
  initialPanel?: TodoPanel;
}

export type TodoPanel =
  | "startDay" | "startTime" | "endDay" | "endTime"
  | "repeat" | "remind" | "location" | "tag" | "link" | "image";

const TITLES: Record<TodoSheetMode, string> = { new: "新建待办", edit: "编辑待办", event: "新建日程" };

export function TodoSheet(props: TodoSheetProps) {
  const title = props.mode === "edit" && props.subtask ? "编辑子任务" : TITLES[props.mode];
  return (
    <Sheet open={props.open} title={title} onClose={props.onClose}>
      <TodoForm key={props.session} {...props} title={title} />
    </Sheet>
  );
}

function initialValue({ mode, initial, presetDate }: TodoSheetProps, now: Date): TodoFormValue {
  const value = { ...EMPTY_TODO, ...initial };
  if (initial?.schedule || mode === "edit") return value;
  if (mode === "event") {
    return {
      ...value,
      schedule: when.presetSchedule(presetDate ?? localDay(now), localTime(now)),
      remind_minutes: initial?.remind_minutes === undefined ? 0 : initial.remind_minutes,
    };
  }
  if (!presetDate) return value;
  return { ...value, schedule: { start: { day: presetDate, time: null, period: null }, end: null, all_day: false } };
}

export function TodoForm(props: TodoSheetProps & { title: string }) {
  const { mode, onSwitchType, subtask } = props;
  const [now] = useState(() => props.now ?? new Date());
  const today = localDay(now);
  const ctx: when.ScheduleContext = { today, child: subtask };

  const [value, setValue] = useSheetValue(() => initialValue(props, now));
  const [draft, setDraft] = useSheetValue(() => when.draftOf(value.schedule));
  const [newChild, setNewChild] = useState("");
  const [newLink, setNewLink] = useState("");
  const [linkError, setLinkError] = useState(false);
  const { current: panel, toggle, set: setPanel } = useAccordion<TodoPanel>(props.initialPanel);

  const patch = (part: Partial<TodoFormValue>) => setValue((v) => ({ ...v, ...part }));
  const schedule = when.toSchedule(draft);
  const problem = when.scheduleProblem(draft);

  const addLink = (): TodoFormValue["links"] | null => {
    if (!newLink.trim()) return value.links;
    const url = normalizeUrl(newLink);
    if (!url) {
      setLinkError(true);
      return null;
    }
    const links = value.links.some((l) => l.url === url)
      ? value.links
      : [...value.links, { id: null, url, title: null }];
    patch({ links });
    setNewLink("");
    return links;
  };

  const save = () => {
    // 写了一半没按回车的子任务和链接也算数
    const links = addLink();
    if (!links) {
      setPanel("link");
      return;
    }
    props.onSave({
      ...value,
      title: value.title.trim(),
      notes: value.notes.trim(),
      location: value.location.trim(),
      schedule,
      links,
      children: [...value.children, { id: null, title: newChild }]
        .map((c) => ({ ...c, title: c.title.trim() }))
        .filter((c) => c.title),
    });
  };

  const openTime = (side: "startTime" | "endTime") => {
    // 滚轮总停在某个时间上，所以空着的时间一展开就先填一个
    if (panel !== side) {
      if (side === "startTime" && !draft.startTime && !draft.startPeriod)
        setDraft(when.setStartTime(draft, nextHour(localTime(now)), ctx));
      if (side === "endTime" && !draft.endTime) {
        const guess = draft.startTime ? when.setEndDay(draft, draft.endDay ?? draft.startDay ?? today) : null;
        setDraft(guess?.endTime ? guess : when.setEndTime(draft, nextHour(localTime(now)), ctx));
      }
    }
    toggle(side);
  };

  const clear = (side: "start" | "end") => {
    setDraft(side === "start" ? when.clearStart(draft) : when.clearEnd(draft));
    if (panel?.startsWith(side)) setPanel(null);
  };

  return (
    <SheetContent
      title={props.title}
      canSave={Boolean(value.title.trim()) && !problem}
      saving={props.saving}
      onSave={save}
      onClose={props.onClose}
    >
      {mode === "event" && onSwitchType && (
        <TypeTabs
          value="event"
          onChange={(kind) =>
            onSwitchType(kind, { title: value.title, notes: value.notes, day: draft.startDay ?? draft.endDay })
          }
        />
      )}

      <Card>
        <div className="flex min-h-[56px] items-center gap-[12px] px-[18px]">
          <span aria-hidden="true" className="box-border size-[22px] flex-none rounded-[7px] border-2 border-[var(--nx-box)] bg-white" />
          <input
            aria-label="标题"
            value={value.title}
            placeholder="准备做什么"
            enterKeyHint="done"
            onChange={(e) => patch({ title: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.currentTarget.blur()}
            className="h-[56px] min-w-0 flex-1 bg-transparent text-[18px] leading-[1.3] font-semibold text-ellipsis"
          />
        </div>
        <Divider />
        <GrowingText
          label="备注"
          placeholder="备注"
          value={value.notes}
          onChange={(notes) => patch({ notes })}
          className="min-h-[52px] px-[18px] pt-[14px] pb-[15px] text-[15px] leading-[1.5] text-[#2E3542]"
        />
      </Card>

      <Card>
        <Row label="全天">
          <Switch
            label="全天"
            checked={draft.allDay}
            onChange={(on) => {
              setDraft(when.setAllDay(draft, on, ctx));
              if (panel === "startTime" || panel === "endTime") setPanel(null);
            }}
          />
        </Row>

        <WhenRow
          label="开始"
          day={draft.startDay}
          time={draft.startPeriod ? when.periodText(draft.startPeriod) : draft.startTime}
          today={today}
          allDay={draft.allDay}
          open={panel === "startDay" ? "day" : panel === "startTime" ? "time" : null}
          filled={when.hasStart(draft)}
          spacer={when.hasEnd(draft)}
          onDay={() => toggle("startDay")}
          onTime={() => openTime("startTime")}
          onClear={() => clear("start")}
        />
        <Reveal open={panel === "startDay"}>
          <DatePanel
            value={draft.startDay}
            fallback={draft.endDay ?? today}
            today={today}
            onChange={(day) => setDraft((d) => when.setStartDay(d, day))}
          />
        </Reveal>
        <Reveal open={panel === "startTime"}>
          <div role="group" aria-label="只定个大概的时间" className="flex items-center gap-[8px] pt-[12px] pr-[14px] pb-[2px] pl-[18px]">
            <span className="flex-1 text-[13px] leading-[1.3] text-[var(--nx-ink-3)]">只定个大概</span>
            {when.PERIODS.map((p) => (
              <ChoicePill
                key={p.value}
                on={draft.startPeriod === p.value}
                onClick={() => setDraft(when.setStartPeriod(draft, p.value, ctx))}
              >
                {p.label}
              </ChoicePill>
            ))}
          </div>
          <TimeWheels
            value={draft.startTime}
            fallback={draft.startPeriod ? when.PERIOD_ANCHOR[draft.startPeriod] : nextHour(localTime(now))}
            onChange={(time) => setDraft((d) => when.setStartTime(d, time, ctx))}
          />
        </Reveal>

        {draft.startPeriod ? (
          <Row label="结束">
            <span className="text-[14px] text-[#757C89]">定了大概时段，不填结束</span>
          </Row>
        ) : (
          <WhenRow
            label="结束"
            day={draft.endDay}
            time={draft.endTime}
            today={today}
            allDay={draft.allDay}
            open={panel === "endDay" ? "day" : panel === "endTime" ? "time" : null}
            filled={when.hasEnd(draft)}
            spacer={when.hasStart(draft)}
            onDay={() => toggle("endDay")}
            onTime={() => openTime("endTime")}
            onClear={() => clear("end")}
          />
        )}
        {problem && (
          <p role="alert" className="m-0 px-[18px] pb-[12px] text-right text-[13px] leading-[1.3] text-[var(--nx-late)]">
            {problem}
          </p>
        )}
        <Reveal open={panel === "endDay"} last>
          <DatePanel
            value={draft.endDay}
            fallback={draft.startDay ?? today}
            today={today}
            onChange={(day) => setDraft((d) => when.setEndDay(d, day))}
          />
        </Reveal>
        <Reveal open={panel === "endTime"} last>
          <TimeWheels
            value={draft.endTime}
            fallback={nextHour(localTime(now))}
            onChange={(time) => setDraft((d) => when.setEndTime(d, time, ctx))}
          />
        </Reveal>
      </Card>

      <Card>
        {!props.hideRepeat && (
          <>
            <ValueRow label="重复" value={when.repeatText(value.repeat)} open={panel === "repeat"} onClick={() => toggle("repeat")} />
            <Reveal open={panel === "repeat"}>
              <Choices
                label="重复"
                options={when.REPEATS.map((r) => ({ value: r.value, text: r.label }))}
                isOn={(v) => v === value.repeat}
                onPick={(repeat) => patch({ repeat })}
              />
            </Reveal>
          </>
        )}
        {!props.hideRemind && (
          <>
            <ValueRow
              label="提醒"
              value={when.remindText(value.remind_minutes, schedule)}
              open={panel === "remind"}
              onClick={() => toggle("remind")}
            />
            <Reveal open={panel === "remind"}>
              <Choices
                label="提醒"
                options={[...new Set([...when.REMIND_CHOICES, value.remind_minutes])].map((v) => ({
                  value: v,
                  text: when.remindText(v, schedule),
                }))}
                isOn={(v) => v === value.remind_minutes}
                onPick={(remind_minutes) => patch({ remind_minutes })}
              />
              {value.remind_minutes !== null && !when.canRemind(schedule) && (
                <p className="m-0 px-[18px] pb-[12px] text-[13px] leading-[1.3] text-[var(--nx-ink-3)]">填了具体时间才会提醒</p>
              )}
            </Reveal>
          </>
        )}
        <ValueRow label="地点" value={value.location.trim() || "添加"} open={panel === "location"} onClick={() => toggle("location")} />
        <Reveal open={panel === "location"} last>
          <div className="px-[14px] py-[12px]">
            <LineField
              label="地点"
              placeholder="在哪里"
              value={value.location}
              maxLength={LOCATION_MAX}
              autoFocus
              onChange={(location) => patch({ location })}
              onSubmit={() => setPanel(null)}
            />
          </div>
        </Reveal>
      </Card>

      {!subtask && (
        <Subtasks
          items={value.children}
          onChange={(children) => patch({ children })}
          pending={newChild}
          onPending={setNewChild}
        />
      )}

      <Card>
        <TagRow
          tags={props.tags}
          value={value.tag_id}
          onChange={(tag_id) => patch({ tag_id })}
          creating={panel === "tag"}
          onToggleCreate={() => toggle("tag")}
          onCreateTag={props.onCreateTag}
        />
        <AttachmentRows
          value={value}
          panel={panel}
          toggle={toggle}
          openImages={() => setPanel("image")}
          patch={patch}
          newLink={newLink}
          linkError={linkError}
          onNewLink={(text) => {
            setNewLink(text);
            setLinkError(false);
          }}
          onAddLink={addLink}
        />
      </Card>

      {mode === "edit" && props.onDelete && (
        <button
          type="button"
          data-press="row"
          onClick={props.onDelete}
          className="box-border flex h-[52px] w-full flex-none items-center justify-center gap-[8px] rounded-[22px] border border-transparent bg-[#C64F3F] text-[16px] leading-none font-semibold text-white shadow-[0_6px_14px_rgb(24_39_75/0.12),inset_0_1px_0_rgb(255_255_255/0.3)]"
        >
          <TrashIcon size={20} />
          {subtask ? "删除子任务" : "删除待办"}
        </button>
      )}
    </SheetContent>
  );
}

function WhenRow({
  label, day, time, today, allDay, open, filled, spacer, onDay, onTime, onClear,
}: {
  label: string;
  day: string | null;
  time: string | null;
  today: string;
  allDay: boolean;
  open: "day" | "time" | null;
  filled: boolean;
  /** 另一行有「×」时，这一行留出同样的位置，胶囊右边对齐 */
  spacer: boolean;
  onDay(): void;
  onTime(): void;
  onClear(): void;
}) {
  return (
    <Row label={label}>
      <Pill
        placeholder={!day}
        open={open === "day"}
        label={`${label}日期：${day ? when.dayPillText(day, today) : "没填"}`}
        onClick={onDay}
      >
        {day ? when.dayPillText(day, today) : "日期"}
      </Pill>
      <Presence as="span" open={!allDay} preset="scale" className="flex flex-none">
        <Pill placeholder={!time} open={open === "time"} label={`${label}时间：${time ?? "没填"}`} onClick={onTime}>
          {time ?? "时间"}
        </Pill>
      </Presence>
      <span className={`w-[26px] flex-none ${spacer ? "" : "empty:hidden"}`}>
        <Presence as="span" open={filled} preset="scale" className="flex">
          <ClearButton label={`清空${label}`} onClick={onClear} />
        </Presence>
      </span>
    </Row>
  );
}

// 新增项保存前没有 id。改名时把原来的标识交给新对象，输入框不丢焦点。
function useDraftKey() {
  const keys = useRef(new WeakMap<object, number>());
  const next = useRef(0);
  return (item: SheetChild | SheetImage, renamed?: SheetChild) => {
    if (item.id) return item.id;
    const key = keys.current.get(item) ?? ++next.current;
    keys.current.set(item, key);
    if (renamed) keys.current.set(renamed, key);
    return `draft-${key}`;
  };
}

function Subtasks({
  items, onChange, pending, onPending,
}: {
  items: SheetChild[];
  onChange(items: SheetChild[]): void;
  pending: string;
  onPending(text: string): void;
}) {
  const keyFor = useDraftKey();
  const add = () => {
    const title = pending.trim();
    if (title) onChange([...items, { id: null, title }]);
    onPending("");
  };
  return (
    <Card>
      <FlipList>
        {items.map((item, i) => (
          <div key={keyFor(item)} className="flex min-h-[46px] items-center gap-[12px] pr-[14px] pl-[20px]">
            <span aria-hidden="true" className="box-border size-[18px] flex-none rounded-[6px] border-2 border-[var(--nx-box)] bg-white" />
            <input
              aria-label={`子任务 ${i + 1}`}
              value={item.title}
              enterKeyHint="done"
              onChange={(e) => {
                const renamed = { ...item, title: e.target.value };
                keyFor(item, renamed);
                onChange(items.map((it, j) => (j === i ? renamed : it)));
              }}
              onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.currentTarget.blur()}
              className="h-[46px] min-w-0 flex-1 bg-transparent text-[15px] leading-[1.35] text-ellipsis"
            />
            <ClearButton label={`删除子任务：${item.title}`} onClick={() => onChange(items.filter((_, j) => j !== i))} />
          </div>
        ))}
      </FlipList>
      {items.length > 0 && <Divider />}
      <label className="flex min-h-[52px] items-center gap-[12px] pr-[18px] pl-[20px]">
        <span aria-hidden="true" className="flex flex-none text-[var(--nx-ink-3)]">
          <PlusIcon size={18} />
        </span>
        <input
          aria-label="添加子任务"
          value={pending}
          placeholder="添加子任务"
          enterKeyHint="next"
          // 失焦时不插入：插一行会让下面的内容下移，正在点的那一下就落空了。没按回车的内容保存时一并收
          onChange={(e) => onPending(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            add();
          }}
          className="h-[52px] min-w-0 flex-1 bg-transparent text-[16px] leading-[1.3]"
        />
      </label>
    </Card>
  );
}

/** 新标签可选的颜色，取设计稿里六个示例标签的配色。 */
export const TAG_COLORS = ["#4C97D8", "#C7772B", "#6A4FBE", "#C4588F", "#A3912C", "#109E94"];

function TagRow({
  tags: known, value, onChange, creating, onToggleCreate, onCreateTag,
}: {
  tags: SheetTag[];
  value: string | null;
  onChange(id: string | null): void;
  creating: boolean;
  onToggleCreate(): void;
  onCreateTag?: TodoSheetProps["onCreateTag"];
}) {
  // 刚建好的标签先自己留着，等外面的列表带上它
  const [created, setCreated] = useState<SheetTag[]>([]);
  const tags = [...known, ...created.filter((t) => !known.some((k) => k.id === t.id))];
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const color = picked ?? TAG_COLORS.find((c) => !tags.some((t) => t.color === c)) ?? TAG_COLORS[0];

  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // 选中的标签在屏幕外时滚到看得见的地方
    const el = strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!strip.current || !el) return;
    const right = el.offsetLeft + el.offsetWidth - strip.current.offsetLeft;
    if (right > strip.current.clientWidth * 0.82) strip.current.scrollLeft = right - strip.current.clientWidth * 0.75;
  }, [value, created]);

  const create = async () => {
    const text = name.trim();
    if (!text || state === "busy") return;
    const same = tags.find((t) => t.name === text);
    if (same) {
      onChange(same.id);
    } else {
      setState("busy");
      try {
        const tag = await onCreateTag!({ name: text, color });
        setCreated((list) => [...list, tag]);
        onChange(tag.id);
      } catch {
        setState("failed");
        return;
      }
    }
    setState("idle");
    setName("");
    setPicked(null);
    onToggleCreate();
  };

  return (
    <>
      <div className="flex min-h-[52px] flex-none items-center gap-[12px] pl-[18px]">
        <span className="flex-none text-[16px] leading-[1.3] font-semibold">标签</span>
        <div
          ref={strip}
          role="group"
          aria-label="选一个标签"
          className="nx-scroll flex min-w-0 flex-1 items-center gap-[7px] overflow-x-auto py-[4px] pr-[14px] pl-[2px]"
          style={{
            WebkitMaskImage: "linear-gradient(90deg, #000 82%, transparent 100%)",
            maskImage: "linear-gradient(90deg, #000 82%, transparent 100%)",
          }}
        >
          {tags.map((tag) => {
            const on = tag.id === value;
            return (
              <button
                key={tag.id}
                type="button"
                aria-pressed={on}
                onClick={() => onChange(on ? null : tag.id)}
                className={`flex h-[34px] flex-none items-center gap-[6px] rounded-[17px] pr-[12px] pl-[10px] text-[14px] leading-none font-semibold whitespace-nowrap ${on ? "text-[#1F2530]" : "bg-[#EEF1F4] text-[var(--nx-ink-2)]"}`}
                style={
                  on
                    ? {
                        background: `color-mix(in srgb, ${tag.color} 14%, #fff)`,
                        boxShadow: `inset 0 0 0 1.5px color-mix(in srgb, ${tag.color} 62%, #fff)`,
                      }
                    : undefined
                }
              >
                <span aria-hidden="true" className="size-[7px] rounded-full" style={{ background: tag.color }} />
                {tag.name}
              </button>
            );
          })}
          {onCreateTag && (
            <AddPill small open={creating} onClick={onToggleCreate}>
              + 新标签
            </AddPill>
          )}
          {/* 给右边的渐隐留出距离，滚到底时最后一枚是清楚的 */}
          <span aria-hidden="true" className="w-[36px] flex-none" />
        </div>
      </div>
      <Reveal open={creating}>
        <div className="flex flex-col gap-[10px] px-[14px] py-[12px]">
          <LineField
            label="新标签的名字"
            placeholder="新标签叫什么"
            value={name}
            maxLength={TAG_NAME_MAX}
            autoFocus
            onChange={(text) => {
              setName(text);
              setState("idle");
            }}
            onSubmit={() => void create()}
            action="添加"
            disabled={!name.trim() || state === "busy"}
          />
          <div role="group" aria-label="新标签的颜色" className="flex pl-[1px]">
            {TAG_COLORS.map((c, i) => (
              <button
                key={c}
                type="button"
                data-press="icon"
                aria-label={`颜色 ${i + 1}`}
                aria-pressed={c === color}
                onClick={() => setPicked(c)}
                className="flex h-[36px] w-[36px] items-center justify-center"
              >
                <span
                  className="size-[20px] rounded-full"
                  style={{ background: c, boxShadow: c === color ? `0 0 0 2px #fff, 0 0 0 4px ${c}` : undefined }}
                />
              </button>
            ))}
          </div>
          {state === "failed" && (
            <p role="alert" className="m-0 pl-[4px] text-[13px] text-[var(--nx-late)]">没建成，再试一次</p>
          )}
        </div>
      </Reveal>
    </>
  );
}

function AttachmentRows({
  value, panel, toggle, openImages, patch, newLink, linkError, onNewLink, onAddLink,
}: {
  value: TodoFormValue;
  panel: TodoPanel | null;
  toggle(panel: TodoPanel): void;
  openImages(): void;
  patch(part: Partial<TodoFormValue>): void;
  newLink: string;
  linkError: boolean;
  onNewLink(text: string): void;
  onAddLink(): void;
}) {
  const files = useRef<HTMLInputElement>(null);
  const keyFor = useDraftKey();
  const { links, images } = value;
  const pickImages = () => files.current?.click();
  return (
    <>
      <Row label="附件">
        {links.length ? (
          <Pill open={panel === "link"} onClick={() => toggle("link")}>链接 {links.length}</Pill>
        ) : (
          <AddPill open={panel === "link"} onClick={() => toggle("link")}>+ 链接</AddPill>
        )}
        {images.length ? (
          <Pill open={panel === "image"} onClick={() => toggle("image")}>图片 {images.length}</Pill>
        ) : (
          <AddPill onClick={pickImages}>+ 图片</AddPill>
        )}
        <input
          ref={files}
          type="file"
          accept="image/*"
          multiple
          hidden
          aria-label="选择图片"
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])];
            // 清空后再选同一张也会触发
            e.target.value = "";
            if (!picked.length) return;
            patch({
              images: [...images, ...picked.map((file) => ({ id: null, title: file.name, file, preview: null }))],
            });
            openImages();
          }}
        />
      </Row>
      <Reveal open={panel === "link"} last>
        <FlipList gap={4} className="px-[14px] py-[12px]">
          {links.map((link, i) => (
            <div key={link.id ?? link.url} className="flex h-[36px] items-center gap-[8px] pl-[4px]">
              <span className="min-w-0 flex-1 truncate text-[15px]" title={link.url}>{linkText(link.url, link.title)}</span>
              <ClearButton label={`删除链接：${linkText(link.url, link.title)}`} onClick={() => patch({ links: links.filter((_, j) => j !== i) })} />
            </div>
          ))}
          <LineField
            key="link-input"
            label="链接地址"
            placeholder="粘贴链接"
            inputMode="url"
            value={newLink}
            autoFocus
            onChange={onNewLink}
            onSubmit={onAddLink}
            action="添加"
            disabled={!newLink.trim()}
          />
          {linkError && (
            <p key="link-error" role="alert" className="m-0 pt-[4px] pl-[4px] text-[13px] text-[var(--nx-late)]">这不像一个网页链接</p>
          )}
        </FlipList>
      </Reveal>
      <Reveal open={panel === "image" && images.length > 0} last>
        <FlipList gap={10} className="flex-wrap px-[18px] py-[14px]" style={{ flexDirection: "row" }}>
          {images.map((image, i) => (
            <Thumb key={keyFor(image)} image={image} onRemove={() => patch({ images: images.filter((_, j) => j !== i) })} />
          ))}
          <button
            type="button"
            key="image-picker"
            data-press="icon"
            aria-label="再加图片"
            onClick={pickImages}
            className="box-border flex size-[68px] items-center justify-center rounded-[14px] border-[1.5px] border-dashed border-[#C3C9D2] text-[var(--nx-ink-3)]"
          >
            <PlusIcon size={20} />
          </button>
        </FlipList>
      </Reveal>
    </>
  );
}

function Thumb({ image, onRemove }: { image: SheetImage; onRemove(): void }) {
  const [url, setUrl] = useState(image.preview);
  useEffect(() => {
    if (!image.file) {
      setUrl(image.preview);
      return;
    }
    const made = URL.createObjectURL(image.file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [image.file, image.preview]);
  return (
    <span className="relative block size-[68px]">
      {url ? (
        <img src={url} alt={image.title} className="size-full rounded-[14px] object-cover" />
      ) : (
        <span className="flex size-full items-center justify-center rounded-[14px] bg-[#EEF1F4] px-[4px] text-center text-[11px] break-all text-[var(--nx-ink-3)]">
          {image.title.slice(0, 16)}
        </span>
      )}
      <button
        type="button"
        data-press="icon"
        aria-label={`删除图片：${image.title}`}
        onClick={onRemove}
        className="absolute -top-[14px] -right-[14px] flex size-[36px] items-center justify-center"
      >
        <span className="flex size-[20px] items-center justify-center rounded-full bg-[#4A5262] text-[13px] leading-none text-white shadow-[0_0_0_2px_#fff]">
          ×
        </span>
      </button>
    </span>
  );
}
