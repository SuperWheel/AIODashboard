import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { holdBytes } from "../api/fileBytes";
import type { TodoKind } from "../api/types";
import { DEFAULT_EVENT_COLOR } from "../days/color";
import { CalendarIcon } from "../home/icons";
import { localDay, localTime } from "../model/day";
import { sameRepeat } from "../model/repeat";
import { firstDay } from "../model/schedule";
import { FlipList, Presence } from "../motion";
import { showNotice } from "../shell/Notice";
import type { AlarmInfo, AlarmNeed } from "../system/alarm";
import { ColorDots, ColorPalette } from "./ColorPicker";
import { nextHour } from "./dates";
import { DAY_COLORS } from "./days";
import { eventBlocked, formValue, pickReminders, pickRule, setTime, startDraft, switchType, type TodoDraft } from "./draft";
import { PlusIcon, TrashIcon } from "./icons";
import { NewTagFields, useNewTag } from "./NewTag";
import { DatePanel, TimeWheels } from "./pickers";
import { remindMoments } from "./remind";
import { RemindRow } from "./RemindDrawer";
import * as repeats from "./repeat";
import { RepeatRow } from "./RepeatDrawer";
import * as when from "./schedule";
import type {
  DayKind, SheetCarry, SheetChild, SheetImage, SheetTag, SystemLimits, TodoFormValue, TodoSheetMode,
} from "./types";
import {
  AddPill, Card, ClearButton, Divider, GrowingText, KindSwitch, LineField, LockNote, Pill, Reveal, Row, RowNote,
  Sheet, SheetContent, Switch, TypeTabs, useAccordion, useSheetValue, ValueRow,
} from "./ui";
import { linkText, LOCATION_MAX, normalizeUrl } from "./value";

export interface TodoSheetProps {
  mode: TodoSheetMode;
  /** 默认 true；改成 false 时放完收起过渡再卸下，表单内容随之清空 */
  open?: boolean;
  /** 同类面板退场途中再次打开时，重置表单。 */
  session?: number;
  /** 编辑时是原来的内容；新建时可以带一部分预填，kind 是打开时先选中哪一种 */
  initial?: Partial<TodoFormValue>;
  /** 新建时预填的那一天：待办是到期日期，日程从这天的下一个整点起一小时 */
  presetDate?: string;
  tags: SheetTag[];
  /** 不传就没有「+ 新标签」 */
  onCreateTag?(input: { name: string; color: string }): Promise<SheetTag>;
  onSave(value: TodoFormValue): void;
  onClose(): void;
  /** 只在 edit 里出现；确认窗由调用方弹 */
  onDelete?(): void;
  /** 传了就在标题下面显示五个页签，顶栏写标题；不传时顶栏是「待办｜日程」 */
  onSwitchType?(kind: DayKind, carry: SheetCarry): void;
  hideRemind?: boolean;
  /** 手机支不支持闹钟提醒、现在由谁提醒。不传就没有「闹钟提醒」 */
  alarm?: AlarmInfo;
  /** 点「现在不会提醒」后面的「开启」 */
  onEnableRemind?(need: AlarmNeed): void;
  /** 编辑的是子任务：没有自己的子任务，允许只填时间（日期跟随父任务），也不能改成日程 */
  subtask?: boolean;
  /** 编辑的是系统日历里的日程：只有标题、时间、重复、提醒、地点，别的系统日历存不下，不显示 */
  system?: SystemLimits;
  /** 正在保存时保存按钮不可用 */
  saving?: boolean;
  /** 演示和测试用；默认当前时间 */
  now?: Date;
  /** 演示用：打开时就展开哪一处 */
  initialPanel?: TodoPanel;
}

export type TodoPanel =
  | "dueDay" | "dueTime" | "startDay" | "startTime" | "endDay" | "endTime"
  | "color" | "repeat" | "remind" | "location" | "tag" | "link" | "image";

type TimePanel = Extract<TodoPanel, `${string}Time`>;

const KIND_TEXT: Record<TodoKind, string> = { todo: "待办", event: "日程" };

export function TodoSheet(props: TodoSheetProps) {
  const what = props.subtask ? "子任务" : KIND_TEXT[props.initial?.kind ?? "todo"];
  return (
    <Sheet open={props.open} title={`${props.mode === "edit" ? "编辑" : "新建"}${what}`} onClose={props.onClose}>
      <TodoForm key={props.session} {...props} />
    </Sheet>
  );
}

export function TodoForm(props: TodoSheetProps) {
  const { mode, initial, onSwitchType, subtask, system } = props;
  const [now] = useState(() => props.now ?? new Date());
  const today = localDay(now);
  const nowTime = localTime(now);
  const ctx: when.ScheduleContext = { today, nowTime, child: subtask };

  const [draft, setDraft] = useSheetValue(() =>
    startDraft({ mode, initial, presetDate: props.presetDate, subtask, today, nowTime }));
  const [newChild, setNewChild] = useState("");
  const [newLink, setNewLink] = useState("");
  const [linkError, setLinkError] = useState(false);
  const { current: panel, toggle, set: setPanel } = useAccordion<TodoPanel>(props.initialPanel);

  const { fields, time } = draft;
  const event = time.kind === "event";
  const what = subtask ? "子任务" : KIND_TEXT[time.kind];
  const color = fields.color ?? DEFAULT_EVENT_COLOR;
  const [preset, setPreset] = useState(() => DAY_COLORS.find((c) => c.value === color)?.value ?? DEFAULT_EVENT_COLOR);

  const patch = (part: Partial<TodoDraft["fields"]>) => setDraft((d) => ({ ...d, fields: { ...d.fields, ...part } }));
  const change = (next: (time: when.ScheduleDraft) => when.ScheduleDraft) => setDraft((d) => setTime(d, next(d.time)));
  const usePreset = (value: string) => {
    setPreset(value);
    patch({ color: value });
    if (panel === "color") setPanel(null);
  };
  const switchTo = (kind: TodoKind) => {
    setDraft((d) => switchType(d, kind, today, nowTime));
    setPanel(null);
  };

  const blocked = eventBlocked(mode, initial?.children ?? [], draft, newChild);
  const schedule = when.toSchedule(time);
  const problem = when.scheduleProblem(time);
  const tooLong = repeats.repeatProblem(time, fields.repeat);
  // 编辑重复待办时改的是以后每一次
  const { repeat: oldRepeat, schedule: oldSchedule } = initial ?? {};
  const movesAll = mode === "edit" && !subtask && fields.repeat.unit !== "none"
    && !!oldRepeat && sameRepeat(fields.repeat, oldRepeat) && !!oldSchedule && firstDay(oldSchedule) !== firstDay(schedule);
  const note = [
    movesAll && (system ? "整个系列会跟着一起移" : "以后每一次都会改"),
    // 系统里的系列早就开始了，打开的这一次不是第一次
    !(system && oldRepeat && oldRepeat.unit !== "none") && repeats.movedText(fields.repeat, repeats.repeatDay(time), today),
  ].filter(Boolean).join("，");

  const addLink = (): TodoFormValue["links"] | null => {
    if (!newLink.trim()) return fields.links;
    const url = normalizeUrl(newLink);
    if (!url) {
      setLinkError(true);
      return null;
    }
    const links = fields.links.some((l) => l.url === url)
      ? fields.links
      : [...fields.links, { id: null, url, title: null }];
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
    const value = formValue(draft);
    props.onSave({
      ...value,
      title: value.title.trim(),
      notes: value.notes.trim(),
      location: value.location.trim(),
      links,
      children: event ? [] : [...value.children, { id: null, title: newChild }]
        .map((c) => ({ ...c, title: c.title.trim() }))
        .filter((c) => c.title),
    });
  };

  const openTime = (side: TimePanel) => {
    // 滚轮总停在某个时间上，所以空着的时间一展开就先填一个
    if (panel !== side) {
      const hour = nextHour(nowTime);
      if (side === "dueTime" && !time.endTime) change((t) => when.setDueTime(t, hour, ctx));
      if (side === "startTime" && !time.startTime) change((t) => when.setStartTime(t, hour, ctx));
      if (side === "endTime" && !time.endTime) change((t) => when.setEndTime(t, hour, ctx));
    }
    toggle(side);
  };

  /** 一行时间和它下面展开的日历、滚轮。 */
  const timeRow = (label: string, side: "due" | "start" | "end", last: boolean) => {
    const [day, clock] = side === "start" ? [time.startDay, time.startTime] : [time.endDay, time.endTime];
    const setDay = { due: when.setDueDay, start: when.setStartDay, end: when.setEndDay }[side];
    const setClock = { due: when.setDueTime, start: when.setStartTime, end: when.setEndTime }[side];
    return (
      <>
        <WhenRow
          label={label}
          day={day}
          time={clock}
          today={today}
          allDay={time.allDay}
          disabled={!!system?.timeLocked}
          open={panel === `${side}Day` ? "day" : panel === `${side}Time` ? "time" : null}
          onDay={() => toggle(`${side}Day`)}
          onTime={() => openTime(`${side}Time`)}
          onClear={side === "due" ? () => {
            change(when.clearDue);
            if (panel === "dueDay" || panel === "dueTime") setPanel(null);
          } : undefined}
        />
        {side === "end" && problem && <RowNote alert>{problem}</RowNote>}
        <Reveal open={panel === `${side}Day`} last={last}>
          <DatePanel
            value={day}
            fallback={time.startDay ?? time.endDay ?? today}
            today={today}
            onChange={(value) => change((t) => setDay(t, value))}
          />
        </Reveal>
        <Reveal open={panel === `${side}Time`} last={last}>
          <TimeWheels value={clock} fallback={nextHour(nowTime)} onChange={(value) => change((t) => setClock(t, value, ctx))} />
        </Reveal>
      </>
    );
  };

  const details = (
    <>
      {system?.timeLocked && <ValueRow label="重复" value="系统日历里的规则" open={false} disabled onClick={() => {}} />}
      {!subtask && !system?.hideRepeat && !system?.timeLocked && (
        <>
          <RepeatRow
            value={fields.repeat}
            schedule={time}
            today={today}
            autoOpen={props.initialPanel === "repeat"}
            onChange={(rule) => setDraft((d) => pickRule(d, rule, today))}
          />
          {tooLong ? <RowNote alert>{tooLong}</RowNote> : note && <RowNote>{note}</RowNote>}
        </>
      )}
      {system?.remindLocked && (
        <>
          <ValueRow label="提醒" value="系统日历里的提醒" open={false} disabled onClick={() => {}} />
          <RowNote>{system.remindLocked}</RowNote>
        </>
      )}
      {!props.hideRemind && !system?.remindLocked && (
        <RemindRow
          value={fields.reminders}
          schedule={schedule}
          disabled={!when.canRemind(schedule)}
          autoOpen={props.initialPanel === "remind"}
          alarm={props.alarm && { on: fields.remind_alarm, saved: initial?.remind_alarm ?? false, info: { ...props.alarm, kind: time.kind }, onEnable: props.onEnableRemind }}
          coming={remindMoments(oldSchedule ?? schedule, initial?.reminders ?? []).some((at) => at > `${today}T${nowTime}`)}
          onEnable={props.onEnableRemind && (() => props.onEnableRemind?.("notification"))}
          onChange={(reminders, alarm) => setDraft((d) => pickReminders(d, reminders, alarm))}
        />
      )}
      <ValueRow
        label="地点"
        value={fields.location.trim() || "添加"}
        filled={fields.location.trim() !== ""}
        open={panel === "location"}
        onClick={() => toggle("location")}
      />
      <Reveal open={panel === "location"} last>
        <div className="px-[14px] py-[12px]">
          <LineField
            label="地点"
            placeholder="在哪里"
            value={fields.location}
            maxLength={LOCATION_MAX}
            autoFocus
            onChange={(location) => patch({ location })}
            onSubmit={() => setPanel(null)}
          />
        </div>
      </Reveal>
    </>
  );

  return (
    <SheetContent
      title={`${mode === "edit" ? "编辑" : "新建"}${what}`}
      switcher={!onSwitchType && !subtask && !system && (
        <KindSwitch
          value={time.kind}
          blocked={blocked}
          onChange={switchTo}
          onBlocked={showNotice}
        />
      )}
      canSave={Boolean(fields.title.trim()) && !problem && !tooLong}
      saving={props.saving}
      onSave={save}
      onClose={props.onClose}
    >
      {onSwitchType && (
        <TypeTabs
          value={time.kind}
          blocked={blocked}
          onBlocked={showNotice}
          onChange={(kind) =>
            kind === "todo" || kind === "event"
              ? switchTo(kind)
              : onSwitchType(kind, { title: fields.title, notes: fields.notes, day: time.startDay ?? time.endDay })
          }
        />
      )}

      <Card>
        <div className="flex min-h-[56px] items-center gap-[12px] px-[18px]">
          {event ? (
            <span className="flex flex-none" style={{ color }}><CalendarIcon size={22} /></span>
          ) : (
            <span aria-hidden="true" className="box-border size-[22px] flex-none rounded-[7px] border-2 border-[var(--nx-box)] bg-white" />
          )}
          <input
            aria-label="标题"
            value={fields.title}
            placeholder={event ? "有什么安排" : "准备做什么"}
            enterKeyHint="done"
            onChange={(e) => patch({ title: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.currentTarget.blur()}
            className="h-[56px] min-w-0 flex-1 bg-transparent text-[18px] leading-[1.3] font-semibold text-ellipsis"
          />
        </div>
        {!system && <Divider />}
        {event && !system && (
          <>
            <div className="flex min-h-[56px] items-center pr-[8px] pl-[18px]">
              <span className="flex-1 text-[16px] leading-[1.3] font-semibold">颜色</span>
              <ColorDots value={color} picking={panel === "color"} onPick={usePreset} onTogglePalette={() => toggle("color")} />
            </div>
            <Reveal open={panel === "color"} last>
              <ColorPalette value={color} onChange={(value) => patch({ color: value })} onUsePreset={() => usePreset(preset)} />
            </Reveal>
            <Divider />
          </>
        )}
        {!system && (
          <GrowingText
            label="备注"
            placeholder="备注"
            value={fields.notes}
            onChange={(notes) => patch({ notes })}
            className="min-h-[52px] px-[18px] pt-[14px] pb-[15px] text-[15px] leading-[1.5] text-[#2E3542]"
          />
        )}
      </Card>

      {system?.timeLocked && <LockNote>{system.timeLocked}</LockNote>}
      {event && (
        <Card>
          <Row label="全天">
            <Switch
              label="全天"
              checked={time.allDay}
              disabled={!!system?.timeLocked}
              onChange={(on) => {
                change((t) => when.setAllDay(t, on, ctx));
                if (panel === "startTime" || panel === "endTime") setPanel(null);
              }}
            />
          </Row>
          {timeRow("开始", "start", false)}
          {timeRow("结束", "end", true)}
        </Card>
      )}

      <Card>
        {!event && timeRow("到期", "due", false)}
        {details}
      </Card>

      {!event && !subtask && (
        <Subtasks
          items={fields.children}
          onChange={(children) => patch({ children })}
          pending={newChild}
          onPending={setNewChild}
        />
      )}

      {!system && <Card>
        <TagRow
          tags={props.tags}
          value={fields.tag_id}
          onChange={(tag_id) => patch({ tag_id })}
          creating={panel === "tag"}
          onToggleCreate={() => toggle("tag")}
          onCreateTag={props.onCreateTag}
        />
        <AttachmentRows
          value={fields}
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
      </Card>}

      {mode === "edit" && props.onDelete && (
        <button
          type="button"
          data-press="row"
          onClick={props.onDelete}
          className="box-border flex h-[52px] w-full flex-none items-center justify-center gap-[8px] rounded-[22px] border border-transparent bg-[#C64F3F] text-[16px] leading-none font-semibold text-white shadow-[0_6px_14px_rgb(24_39_75/0.12),inset_0_1px_0_rgb(255_255_255/0.3)]"
        >
          <TrashIcon size={20} />
          {`删除${what}`}
        </button>
      )}
    </SheetContent>
  );
}

function WhenRow({
  label, day, time, today, allDay, disabled, open, onDay, onTime, onClear,
}: {
  label: string;
  day: string | null;
  time: string | null;
  today: string;
  allDay: boolean;
  disabled?: boolean;
  open: "day" | "time" | null;
  onDay(): void;
  onTime(): void;
  /** 不传就没有清空按钮 */
  onClear?(): void;
}) {
  return (
    <Row label={label}>
      <Pill
        placeholder={!day}
        disabled={disabled}
        open={open === "day"}
        label={`${label}日期：${day ? when.dayPillText(day, today) : "没填"}`}
        onClick={onDay}
      >
        {day ? when.dayPillText(day, today) : "日期"}
      </Pill>
      <Presence as="span" open={!allDay} preset="scale" className="flex flex-none">
        <Pill placeholder={!time} disabled={disabled} open={open === "time"} label={`${label}时间：${time ?? "没填"}`} onClick={onTime}>
          {time ?? "时间"}
        </Pill>
      </Presence>
      {onClear && (
        <span className="w-[26px] flex-none empty:hidden">
          <Presence as="span" open={Boolean(day || time)} preset="scale" className="flex">
            <ClearButton label={`清空${label}`} onClick={onClear} />
          </Presence>
        </span>
      )}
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
  const draft = useNewTag(tags, onCreateTag, (tag) => {
    setCreated((list) => (known.some((t) => t.id === tag.id) ? list : [...list, tag]));
    onChange(tag.id);
    onToggleCreate();
  });

  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // 选中的标签在屏幕外时滚到看得见的地方
    const el = strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!strip.current || !el) return;
    const right = el.offsetLeft + el.offsetWidth - strip.current.offsetLeft;
    if (right > strip.current.clientWidth * 0.82) strip.current.scrollLeft = right - strip.current.clientWidth * 0.75;
  }, [value, created]);

  return (
    <>
      <div className="flex min-h-[52px] flex-none items-center gap-[12px] pl-[18px]">
        <span className="flex-none text-[16px] leading-[1.3] font-semibold">标签</span>
        <div
          ref={strip}
          role="group"
          aria-label="选一个标签"
          className="nx-scroll flex min-w-0 flex-1 items-center gap-[7px] overflow-x-auto py-[4px] pr-[14px] pl-[2px] [&>button]:outline-offset-0!"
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
        <NewTagFields tag={draft} />
      </Reveal>
    </>
  );
}

function AttachmentRows({
  value, panel, toggle, openImages, patch, newLink, linkError, onNewLink, onAddLink,
}: {
  value: Pick<TodoFormValue, "links" | "images">;
  panel: TodoPanel | null;
  toggle(panel: TodoPanel): void;
  openImages(): void;
  patch(part: Partial<Pick<TodoFormValue, "links" | "images">>): void;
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
            picked.forEach(holdBytes);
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
