import type { TodoRepeat } from "../api/types";
import { NO_REPEAT, sameRepeat, type RepeatRule } from "../model/repeat";
import { EMPTY_SCHEDULE } from "./schedule";
import type { Schedule, SheetImage, TodoFormValue } from "./types";

export const LOCATION_MAX = 200;
export const TAG_NAME_MAX = 20;

export const EMPTY_TODO: TodoFormValue = {
  title: "",
  notes: "",
  schedule: EMPTY_SCHEDULE,
  repeat: NO_REPEAT,
  remind_minutes: null,
  location: "",
  tag_id: null,
  children: [],
  links: [],
  images: [],
};

/** 只收网页链接；没写协议的补 https://。认不出返回 null。 */
export function normalizeUrl(text: string): string | null {
  const raw = text.trim();
  if (!raw || /\s/.test(raw)) return null;
  // 「localhost:3000」「example.com:8080」里的冒号是端口，不是协议
  const hasScheme = /^[a-z][a-z\d+.-]*:(?!\d)/i.test(raw);
  try {
    const url = new URL(hasScheme ? raw : `https://${raw}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!hasScheme && !url.hostname.includes(".") && url.hostname !== "localhost") return null;
    return url.href;
  } catch {
    return null;
  }
}

/** 链接那一行显示的名字：有标题写标题，没有写域名。 */
export function linkText(url: string, title: string | null): string {
  if (title?.trim()) return title.trim();
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

interface RepeatParams {
  repeat?: TodoRepeat;
  repeatInterval?: number;
  repeatWeekdays?: number[];
}

/** 给了 repeat 后端就整个替换规则，默认的间隔和周几不用传。 */
function repeatParams({ unit, interval, weekdays }: RepeatRule): RepeatParams {
  return {
    repeat: unit,
    ...(interval > 1 && { repeatInterval: interval }),
    ...(weekdays.length > 0 && { repeatWeekdays: [...weekdays] }),
  };
}

/** 012 的 `todo_create` 参数（图片要等待办建好后再逐张上传）。 */
export interface TodoCreateParams extends RepeatParams {
  title: string;
  notes?: string;
  schedule?: Schedule;
  location?: string;
  remindMinutes?: number;
  tagId?: string;
  links?: string[];
  children?: { title: string }[];
}

export function toCreateParams(value: TodoFormValue): TodoCreateParams {
  const { schedule } = value;
  return {
    title: value.title,
    ...(value.notes && { notes: value.notes }),
    ...((schedule.start || schedule.end) && { schedule }),
    ...(value.repeat.unit !== "none" && repeatParams(value.repeat)),
    ...(value.location && { location: value.location }),
    ...(value.remind_minutes !== null && { remindMinutes: value.remind_minutes }),
    ...(value.tag_id && { tagId: value.tag_id }),
    ...(value.links.length > 0 && { links: value.links.map((l) => l.url) }),
    ...(value.children.length > 0 && { children: value.children.map(({ title }) => ({ title })) }),
  };
}

/** 012 的 `todo_edit` 的 patch：缺键 = 不改，null = 清除。 */
export interface TodoPatch extends RepeatParams {
  title?: string;
  notes?: string;
  schedule?: Schedule;
  location?: string;
  remindMinutes?: number | null;
  tagId?: string | null;
}

/** 编辑前后的差别。子任务和附件在后端是单独的命令，所以分开列。 */
export interface TodoChanges {
  patch: TodoPatch;
  children: { added: string[]; renamed: { id: string; title: string }[]; removed: string[] };
  attachments: { addedLinks: string[]; addedImages: SheetImage[]; removed: string[] };
}

const removedIds = (before: { id: string | null }[], after: { id: string | null }[]) =>
  before.flatMap((b) => (b.id && !after.some((a) => a.id === b.id) ? [b.id] : []));

export function todoChanges(before: TodoFormValue, after: TodoFormValue): TodoChanges {
  const patch: TodoPatch = {};
  if (after.title !== before.title) patch.title = after.title;
  if (after.notes !== before.notes) patch.notes = after.notes;
  if (JSON.stringify(plain(after.schedule)) !== JSON.stringify(plain(before.schedule)))
    patch.schedule = after.schedule;
  if (!sameRepeat(after.repeat, before.repeat)) Object.assign(patch, repeatParams(after.repeat));
  if (after.location !== before.location) patch.location = after.location;
  if (after.remind_minutes !== before.remind_minutes) patch.remindMinutes = after.remind_minutes;
  if (after.tag_id !== before.tag_id) patch.tagId = after.tag_id;
  return {
    patch,
    children: {
      added: after.children.filter((c) => !c.id).map((c) => c.title),
      renamed: after.children.flatMap(({ id, title }) =>
        id && before.children.some((b) => b.id === id && b.title !== title) ? [{ id, title }] : [],
      ),
      removed: removedIds(before.children, after.children),
    },
    attachments: {
      addedLinks: after.links.filter((l) => !l.id).map((l) => l.url),
      addedImages: after.images.filter((i) => !i.id),
      removed: removedIds([...before.links, ...before.images], [...after.links, ...after.images]),
    },
  };
}

/** 键的顺序和缺省值统一后再比 */
function plain({ start, end, all_day }: Schedule) {
  return [
    start && [start.day ?? null, start.time ?? null, start.period ?? null],
    end && [end.day ?? null, end.time ?? null],
    all_day,
  ];
}
