import { DEFAULT_EVENT_COLOR } from "../days/color";
import { currentTime } from "../model/clock";
import { localTime } from "../model/day";
import { dueAt, firstDay, hasDay, lastDay, NO_SCHEDULE, sortKey } from "../model/schedule";
import { diffDays } from "../sheet/dates";
import { remindMoments } from "../sheet/remind";
import { convertSchedule, kindOf } from "../sheet/schedule";
import type { DemoExtra } from "./demoCalendar";
import {
  checkColor, checkReminders, checkSchedule, eventStateOf, overdueOf, type Moment,
} from "./demoRules";
import type { TodoSource } from "./source";
import type {
  CreateTodoParams,
  DayAgenda,
  DayCounts,
  Schedule,
  Tag,
  Todo,
  TodoAttachment,
  TodoView,
} from "./types";

const levels = [
  "1020100", "1010002", "0024104", "0310002", "0221100",
  "0211210", "2202122", "1401201", "0222301", "2213411",
  "0224300", "2010002", "0113011", "3331103", "4001111",
  "1011242", "1220323", "3110200", "0212121", "113222",
].join("");

// 逻辑日按 UTC 零点计算，避免夏令时让相邻日期相差不足或超过一天。
const dayMs = 86_400_000;

function shift(day: string, offset: number): string {
  return new Date(Date.parse(day) + offset * dayMs).toISOString().slice(0, 10);
}

function localNoon(day: string): string {
  return new Date(`${day}T12:00:00`).toISOString();
}

function historyCounts(today: string) {
  const counts = new Map<string, number>();
  let bonuses = 4;
  for (let i = 0; i < levels.length; i++) {
    const level = Number(levels[i]);
    let count = [0, 1, 3, 5, 7][level];
    if (level === 4 && bonuses > 0) {
      count++;
      bonuses--;
    }
    const day = shift(today, i + 1 - levels.length);
    counts.set(day, day === today ? 4 : count);
  }
  return counts;
}

/** 属于哪几天（012 MODIFIED-1）：没有日期的，做完之后算在完成那天。 */
function placement(todo: Todo): Schedule {
  if (firstDay(todo.schedule) || !todo.completed_day) return todo.schedule;
  return dueAt(todo.completed_day);
}

const isEvent = (todo: Todo) => todo.kind === "event";
/** 日程没有完成记录；从待办改过来的留着原来的勾，只是不读 */
const isDone = (todo: Todo) => !isEvent(todo) && todo.status === "done";

/** 返回给界面的样子：待办没有颜色，日程没有完成状态（023 ADDED-6、ADDED-10）。 */
function rowOf(todo: Todo): Todo {
  const row = structuredClone(todo);
  if (!isEvent(todo)) return { ...row, color: null };
  return { ...row, color: row.color ?? DEFAULT_EVENT_COLOR, status: "open", completed_at: null, completed_day: null };
}

/**
 * extras 是总览、待办画板之外另加的条目，日历画板用。
 * today 之外的钟点从 clock 取，逾期和日程状态跟着它变。
 */
export function createDemoSource(
  today: string, extras: DemoExtra[] = [], clock: () => Date = currentTime,
): TodoSource {
  const moment = (): Moment => ({ day: today, time: localTime(clock()) });
  const counts = historyCounts(today);
  const now = localNoon(today);
  const todos: Todo[] = [];
  const attachments: TodoAttachment[] = [];
  const images = new Map<string, Uint8Array>();
  const tags: Tag[] = [
    ["study", "学习", "#4C97D8"], ["work", "工作", "#C7772B"],
    ["life", "生活", "#6A4FBE"], ["health", "健康", "#C4588F"],
  ].map(([id, name, color], index) => ({
    id: `tag-${id}`, name, color, sort_order: index,
    created_at: now, updated_at: now, deleted_at: null,
  }));

  function findTodo(id: string) {
    const todo = todos.find((item) => item.id === id);
    if (!todo) throw new Error("待办不存在");
    return todo;
  }

  function findAttachment(id: string) {
    const attachment = attachments.find((item) => item.id === id && !item.deleted_at);
    if (!attachment) throw new Error("附件不存在");
    return attachment;
  }

  function addAttachment(id: string, url: string | null, title?: string) {
    const index = attachments.length;
    const attachment: TodoAttachment = {
      id: `attachment-${index}`,
      todo_id: id,
      kind: url === null ? "image" : "link",
      url,
      title: title ?? null,
      blob_sha256: url === null ? index.toString(16).padStart(64, "0") : null,
      mime: url === null ? "image/png" : null,
      size_bytes: null,
      width: null,
      height: null,
      sort_order: index,
      created_at: now,
      deleted_at: null,
    };
    attachments.push(attachment);
    return { ...attachment };
  }

  function add(
    {
      title, notes, links, schedule: given = NO_SCHEDULE, repeat, repeatInterval, repeatWeekdays, location, tagId,
      parentId, children, ...params
    }: CreateTodoParams,
    options: { doneOn?: string; createdAt?: string } = {},
  ) {
    const family = Boolean(parentId || children?.length);
    const kind = params.kind ?? (family ? "todo" : kindOf(given));
    if (kind === "event" && family) throw new Error("日程没有子任务，也不能当子任务");
    if (parentId && isEvent(findTodo(parentId))) throw new Error("日程没有子任务");
    // 没说类型、起止都填又带着子任务的，按待办算，到期取结束
    const span = !params.kind && kind === "todo" && given.start && given.end;
    const schedule = checkSchedule(kind, span ? { ...given, start: null, all_day: false } : given, Boolean(parentId));
    // 没说提醒就不提醒；只说了要闹钟、又有日期的，按「准时」
    const reminders = checkReminders(params.reminders ?? (params.remindAlarm && firstDay(schedule) ? [0] : []));
    const todo: Todo = {
      id: `todo-${todos.length}`,
      kind,
      title,
      notes: notes ?? "",
      schedule,
      repeat: repeat ?? "none",
      repeat_interval: repeatInterval ?? 1,
      repeat_weekdays: repeatWeekdays ?? [],
      location: location ?? "",
      color: params.color === undefined ? null : checkColor(kind, params.color),
      reminders,
      remind_alarm: Boolean(params.remindAlarm) && reminders.length > 0,
      tag_id: tagId ?? null,
      parent_id: parentId ?? null,
      status: options.doneOn ? "done" : "open",
      completed_at: options.doneOn ? localNoon(options.doneOn) : null,
      completed_day: options.doneOn ?? null,
      sort_order: todos.length,
      created_at: options.createdAt ?? now,
      updated_at: now,
      deleted_at: null,
    };
    todos.push(todo);
    links?.forEach((url) => addAttachment(todo.id, url));
    children?.forEach((child) => add({ title: child.title, parentId: todo.id }));
    return rowOf(todo);
  }

  const earlier = shift(today, -2);
  const createdAt = localNoon(earlier);
  const url = "https://example.com/";
  const [study, work, life, health] = tags.map((tag) => tag.id);

  const mail = add(
    { title: "回复导师邮件，确认开题时间", schedule: dueAt(earlier), tagId: study, links: [url] },
    { createdAt },
  );
  add({ title: "发出邮件，等回复", parentId: mail.id }, { createdAt });
  for (const title of ["查导师这周的空档", "写好邮件草稿", "附上开题报告初稿"]) {
    add({ title, parentId: mail.id }, { createdAt, doneOn: today });
  }

  const cpa = add(
    {
      title: "CPA 财管：第 6 章习题 30 道",
      notes: "做完对一遍答案，错题抄到错题本，重点看资本成本那几道。",
      schedule: dueAt(today, "20:00"),
      tagId: study,
    },
    { createdAt },
  );
  addAttachment(cpa.id, url, "第 6 章 资本成本 · 习题讲解");
  addAttachment(cpa.id, null, "习题 第 42 页");
  addAttachment(cpa.id, null, "错题本 12月20日");
  add({ title: "把评测结果整理成一页结论", schedule: dueAt(today, "16:30"), tagId: work });
  const done = { doneOn: today };
  add({ title: "预约周五的体检", schedule: dueAt(today), tagId: health }, done);
  add({ title: "给妈妈回电话", schedule: dueAt(today), tagId: life }, done);
  add({ title: "晨跑 3 公里", schedule: dueAt(today, "07:00"), tagId: health }, done);
  add({ title: "提交报销单", schedule: dueAt(today), tagId: work, links: [url] }, done);

  add({ title: "改完开题报告", schedule: dueAt(shift(today, 1), "15:00"), tagId: study });
  add({ title: "去体检", schedule: dueAt(shift(today, 6)), tagId: health });
  add({ title: "整理书桌", tagId: life });
  add({ title: "整理错题本", tagId: study });
  const yesterday = shift(today, -1);
  add({ title: "背单词 Day 12", schedule: dueAt(yesterday), tagId: study }, { doneOn: yesterday });
  add({ title: "听完审计第 4 讲", schedule: dueAt(earlier), tagId: study }, { doneOn: earlier });

  for (const { params, doneOn } of extras) add(params, { createdAt, doneOn });

  /** 子任务没有自己的日期时跟着父任务，自己填了钟点的用自己的。 */
  function followParent(parent: Todo, { schedule }: Todo): Schedule {
    const { end } = parent.schedule;
    return end ? dueAt(end.day!, schedule.end?.time ?? end.time) : parent.schedule;
  }

  // 每次查询重建父子视图，避免组件改动或完成状态切换留下旧的延期标记。
  function view(todo: Todo): TodoView {
    const parent = todo.parent_id ? findTodo(todo.parent_id) : null;
    const inherited = parent !== null && !firstDay(todo.schedule);
    const effective = inherited ? followParent(parent, todo) : todo.schedule;
    const now = moment();
    const event_state = isEvent(todo) ? eventStateOf(effective, now) : null;
    const over = event_state === "ended" || isDone(todo) || todo.deleted_at !== null;
    const mine = attachments.filter((item) => item.todo_id === todo.id && !item.deleted_at);
    const result: TodoView = {
      ...rowOf(todo),
      effective: structuredClone(effective),
      effective_from: inherited ? "parent" : "self",
      event_state,
      remind_times: over ? [] : remindMoments(effective, todo.reminders),
      ...(isEvent(todo) || isDone(todo) ? { is_overdue: false, overdue_days: 0 } : overdueOf(effective, now)),
      carried_forward: false,
      link_count: mine.filter((item) => item.kind === "link").length,
      image_count: mine.filter((item) => item.kind === "image").length,
    };
    if (!todo.parent_id) {
      result.children = todos
        .filter((item) => item.parent_id === todo.id && !item.deleted_at)
        .sort((a, b) => a.sort_order - b.sort_order)
        .map(view);
    }
    return result;
  }

  function roots(): Todo[] {
    return todos
      .filter((item) => !item.parent_id && !item.deleted_at)
      .sort((a, b) =>
        Number(isDone(a)) - Number(isDone(b)) || a.sort_order - b.sort_order,
      );
  }

  function dayAgenda(day: string): DayAgenda {
    const agenda: DayAgenda = {
      day, planned: [], carried: [], completed_earlier: [], child_due: [], done_count: 0, total_count: 0,
    };
    for (const todo of roots()) {
      const place = placement(todo);
      const last = lastDay(place);
      if (last === null) continue;
      if (hasDay(place, day)) {
        const item = view(todo);
        item.carried_forward = day < today && item.overdue_days > 0;
        agenda.planned.push(item);
      } else if (isEvent(todo)) {
        continue;
      } else if (last < day && day === today && !isDone(todo)) {
        agenda.carried.push(view(todo));
      } else if (last < day && day <= today && todo.completed_day === day) {
        agenda.completed_earlier.push(view(todo));
      }
    }
    // 日程在前，待办保持原来的顺序
    agenda.planned.sort((a, b) =>
      Number(isEvent(b)) - Number(isEvent(a))
      || (isEvent(a) ? sortKey(a.schedule, day).localeCompare(sortKey(b.schedule, day)) : 0));
    agenda.carried.sort((a, b) => sortKey(a.schedule).localeCompare(sortKey(b.schedule)));
    const all = [...agenda.planned, ...agenda.carried, ...agenda.completed_earlier];
    agenda.total_count = all.length;
    agenda.done_count = all.filter((item) => item.status === "done" || item.event_state === "ended").length;
    return agenda;
  }

  return {
    dayAgenda: async (day) => dayAgenda(day),
    async calendar(from, to) {
      const days: DayAgenda[] = [];
      for (let day = from; day <= to; day = shift(day, 1)) days.push(dayAgenda(day));
      return days;
    },
    async range(from = "0001-01-01", to = "9999-12-31") {
      return roots()
        .filter((todo) => {
          const place = placement(todo);
          const first = firstDay(place);
          return first !== null && first <= to && lastDay(place)! >= from;
        })
        .sort((a, b) => sortKey(placement(a)).localeCompare(sortKey(placement(b))))
        .map(view);
    },
    async undated() {
      return roots()
        .filter((todo) => !isDone(todo) && !firstDay(todo.schedule))
        .map(view);
    },
    tags: async () => tags.map((tag) => ({ ...tag })),
    async createTag(name, color) {
      const tag: Tag = {
        id: `tag-${tags.length}`, name, color, sort_order: tags.length,
        created_at: now, updated_at: now, deleted_at: null,
      };
      tags.push(tag);
      return { ...tag };
    },
    async monthSummary(month) {
      const result: DayCounts[] = [];
      for (let day = `${month}-01`; day.startsWith(`${month}-`); day = shift(day, 1)) {
        // 待办的件数照画板写死，日程是真的数出来的
        const count = counts.get(day) ?? 0;
        const events = dayAgenda(day).planned.filter(isEvent);
        const ended = events.filter((event) => event.event_state === "ended").length;
        result.push({
          day,
          planned_count: count + events.length,
          done_count: count + ended,
          open_count: 0,
          carried_count: 0,
          event_count: events.length,
          ended_event_count: ended,
        });
      }
      return result;
    },
    async heatmap() {
      const now = moment();
      const ended = todos.filter((t) => isEvent(t) && !t.deleted_at && eventStateOf(t.schedule, now) === "ended");
      const days = [...counts].map(([day, count]) => {
        const event_count = ended.filter((event) => lastDay(event.schedule) === day).length;
        return { day, done_count: count + event_count, event_count };
      });
      // 今天还没做完不算断，往前遇到没做待办的一天才断
      let streak_days = 0;
      for (const [day, count] of [...counts].reverse()) {
        if (count > 0) streak_days++;
        else if (day !== today) break;
      }
      return {
        from: days[0].day,
        to: today,
        days,
        total_done: days.reduce((sum, d) => sum + d.done_count, 0),
        streak_days,
      };
    },
    async show(id) {
      return {
        ...view(findTodo(id)),
        attachments: attachments
          .filter((item) => item.todo_id === id && !item.deleted_at)
          .sort((a, b) => a.sort_order - b.sort_order)
          .map((item) => ({ ...item })),
      };
    },
    create: async (params) => add(params),
    createBatch: async (items) => items.map((params) => add(params)),
    async edit(id, patch) {
      const { title, notes, sortOrder, repeat, location, tagId } = patch;
      const todo = findTodo(id);
      const kind = patch.kind ?? todo.kind;
      const switched = kind !== todo.kind;
      // 先全部校验完再写
      if (switched && kind === "event" && (todo.parent_id || todos.some((t) => t.parent_id === id && !t.deleted_at))) {
        throw new Error("先处理子任务，才能改成日程");
      }
      const wanted = patch.schedule ?? (switched ? convertSchedule(todo.schedule, kind) : todo.schedule);
      if (!wanted) throw new Error("日程要填时间");
      const schedule = checkSchedule(kind, wanted, todo.parent_id !== null);
      const color = patch.color === undefined ? todo.color : checkColor(kind, patch.color);
      const reminders = checkReminders(patch.reminders ?? todo.reminders);
      Object.assign(todo, { kind, schedule, reminders, color: kind === "event" ? color ?? DEFAULT_EVENT_COLOR : color });
      if (title !== undefined) todo.title = title;
      if (notes !== undefined) todo.notes = notes;
      if (sortOrder !== undefined) todo.sort_order = sortOrder;
      if (repeat !== undefined) {
        todo.repeat = repeat;
        todo.repeat_interval = patch.repeatInterval ?? 1;
        todo.repeat_weekdays = patch.repeatWeekdays ?? [];
      }
      if (location !== undefined) todo.location = location;
      if (tagId !== undefined) todo.tag_id = tagId;
      todo.remind_alarm = Boolean(patch.remindAlarm ?? todo.remind_alarm) && reminders.length > 0;
      return rowOf(todo);
    },
    async setDone(id, done) {
      const todo = findTodo(id);
      if (isEvent(todo)) throw new Error("日程到点自动结束，不用打勾");
      todo.status = done ? "done" : "open";
      todo.completed_at = done ? now : null;
      todo.completed_day = done ? today : null;
      // 示例数据只存规则，不展开以后的每一次
      return { ...rowOf(todo), occurrence_day: null, next_day: null };
    },
    async move(id, day) {
      const todo = findTodo(id);
      const { start, end } = todo.schedule;
      if (start) {
        // 日程整体平移，长度不变（023 MODIFIED-4）
        const days = diffDays(start.day!, day);
        start.day = day;
        end!.day = shift(end!.day!, days);
      } else todo.schedule = dueAt(day, end?.time);
      return rowOf(todo);
    },
    async setDeleted(id, deleted) {
      const todo = findTodo(id);
      todo.deleted_at = deleted ? now : null;
      return rowOf(todo);
    },
    async setDeletedMany(ids, deleted) {
      const todos = ids.map(findTodo);
      for (const todo of todos) todo.deleted_at = deleted ? now : null;
      return todos.map(rowOf);
    },
    async attachLink(id, url, title) {
      return addAttachment(findTodo(id).id, url, title);
    },
    async detach(id) {
      const item = findAttachment(id);
      item.deleted_at = now;
      return { ...item };
    },
    async reorderAttachment(id, sortOrder) {
      const item = findAttachment(id);
      item.sort_order = sortOrder;
      return { ...item };
    },
    async attachImage(id, file) {
      const item = addAttachment(findTodo(id).id, null, file.name);
      images.set(item.blob_sha256!, new Uint8Array(await file.arrayBuffer()));
      return item;
    },
    async readImage(sha256) {
      const bytes = images.get(sha256);
      if (!bytes) throw new Error("示例数据里的图片只有名字");
      return bytes;
    },
  };
}
