import type {
  AssistantClient, AssistantEvent, AssistantPage, Draft, DraftItem, SendRequest,
  StoredMessage, TodoWhen,
} from "../client";
import { itemTags, offsetDay, sampleSessions, sampleTitle, type Conversation } from "./samples";

const pages: Record<AssistantPage, string> = {
  overview: "总览", todo: "待办", calendar: "日历", stats: "统计", settings: "设置",
};
const periods = { 上午: "morning", 下午: "afternoon", 晚上: "evening" } as const;
const prompts = new Map([
  ["整理成待办", "好，把要做的事一口气说给我听，我来分。"],
  ["建一个日程", "好，什么时候、和谁、做什么？"],
]);

const pad = (n: number) => String(n).padStart(2, "0");

function localDay(now: Date, token = "今天") {
  let days = ["今天", "明天", "后天"].indexOf(token);
  if (token.startsWith("周")) {
    const weekday = "日一二三四五六天".indexOf(token[1]);
    days = (weekday - now.getDay() + 7) % 7 || 7;
  }
  const date = offsetDay(now, days);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function readHour(token: string) {
  if (/^\d+$/.test(token)) return Number(token);
  const digit = (s: string) => "零一二三四五六七八九".indexOf(s.replace("两", "二"));
  const [tens, ones] = token.split("十");
  if (ones === undefined) return digit(tens);
  return (tens ? digit(tens) : 1) * 10 + (ones ? digit(ones) : 0);
}

function parseTime(text: string, now: Date, defaultDay?: string) {
  const date = text.match(/今天|明天|后天|周[一二三四五六日天]/)?.[0];
  const period = text.match(/上午|下午|晚上/)?.[0] as keyof typeof periods | undefined;
  const clock = text.match(/(\d{1,2}|[零一二两三四五六七八九十]+)点/);
  let when: TodoWhen | null = null;
  if (date || period || clock) {
    when = { day: date ? localDay(now, date) : defaultDay ?? localDay(now) };
    if (clock) {
      let hour = readHour(clock[1]);
      if ((period === "下午" || period === "晚上") && hour < 12) hour += 12;
      when.time = pad(hour) + ":00";
    } else if (period) {
      when.period = periods[period];
    }
  }
  const title = text.replace(date ?? "", "").replace(period ?? "", "").replace(clock?.[0] ?? "", "").trim();
  return { title, when };
}

function meetingItems(now: Date, id: () => string): DraftItem[] {
  const day = localDay(now, "明天");
  return [
    { op: "create", kind: "todo", item_id: id(), title: "改完开题报告", when: { day, time: "15:00", relation: "before" } },
    { op: "create", kind: "todo", item_id: id(), title: "去体检", when: { day: localDay(now, "周五"), period: "morning" } },
    { op: "create", kind: "event", item_id: id(), title: "和导师开会", start: day + "T15:00", end: day + "T16:00" },
  ];
}

function parts(text: string) {
  return text.split(/[，。；、\n,;]/).map(s => s.trim().replace(/^(另外|还有|然后)\s*/, "")).filter(Boolean);
}

function todos(clauses: string[], now: Date, id: () => string) {
  const items: DraftItem[] = [];
  for (const clause of clauses) {
    const { title, when } = parseTime(clause, now);
    if (title) items.push({ op: "create", kind: "todo", item_id: id(), title, when });
  }
  return items;
}

function reschedule(item: DraftItem, when: TodoWhen): DraftItem {
  if (item.kind === "todo") {
    if (item.when?.relation && when.time) when = { ...when, relation: item.when.relation };
    return { ...item, when };
  }
  const hours = { morning: "09:00", afternoon: "15:00", evening: "19:00" };
  const time = when.time ?? (when.period ? hours[when.period] : item.start.slice(11));
  const start = when.day + "T" + time;
  const end = new Date(start);
  end.setHours(end.getHours() + 1);
  return { ...item, start, end: localDay(end) + "T" + pad(end.getHours()) + ":00" };
}

function revise(text: string, base: DraftItem[], pending: boolean, now: Date, id: () => string) {
  const clauses = parts(text);
  const change = clauses.find(s => s.includes("改到"))?.match(/^把?(.+?)改到(.+?)(?=顺便提醒我|再加|$)/);
  const name = change?.[1].trim();
  const target = name && base.find(i => i.title.includes(name) || name.includes(i.title));
  const items = pending ? [...base] : [];
  let when: TodoWhen | null = null;
  if (target && change) {
    const day = target.kind === "todo" ? target.when?.day : target.start.slice(0, 10);
    when = parseTime(change[2], now, day).when;
    if (when) {
      const moved = reschedule(target, when);
      if (pending) items[base.indexOf(target)] = moved;
      else items.push({ ...moved, op: "update", target_id: target.item_id, item_id: id() });
    }
  }
  if (!pending && !when) return;
  for (const clause of clauses) {
    const title = clause.match(/(?:顺便提醒我|再加)\s*(.+)/)?.[1].trim();
    if (title) items.push({ kind: "todo", op: "create", item_id: id(), title, when });
  }
  if (pending && !change && items.length === base.length) items.push(...todos(clauses, now, id));
  return items;
}

type Reply = { text: string; draft?: Draft; title?: string };

function replyTo(
  req: SendRequest, written: DraftItem[], retry: boolean, now: Date, id: () => string
): Reply {
  const text = req.text.trim();
  const draft_id = id();
  if (!retry) {
    if (/打开|去|带我|跳到/.test(text)) {
      const page = (Object.keys(pages) as AssistantPage[]).find(p =>
        text.includes(p === "todo" ? "待办页" : pages[p])
      );
      if (page) return {
        text: `这就带你去${pages[page]}页，点一下打开。`,
        draft: { draft_id, kind: "navigate", page },
      };
    }
    const prompt = prompts.get(text);
    if (prompt) return { text: prompt };
    const pending = req.revises?.kind === "items" ? req.revises.items : undefined;
    if (pending || written.length) {
      const items = revise(text, pending ?? written, !!pending, now, id);
      if (items) return { text: "改好了，再看一眼。", draft: { draft_id, kind: "items", items } };
    }
  }

  const reply = "帮你梳理好了，看看对不对。";
  if (text.includes("导师") && text.includes("开题")) {
    return {
      text: reply, title: sampleTitle,
      draft: { draft_id, kind: "items", items: meetingItems(now, id) },
    };
  }
  const items = todos(parts(text), now, id);
  return { text: reply, draft: { draft_id, kind: "items", items } };
}

function refresh(session: Conversation, now: Date) {
  session.updated_at = now.toISOString();
  const latest = [...session.messages].reverse().find(m => m.draft);
  const draft = latest?.draft;
  if (!draft) return;
  const items = draft.kind === "items" ? draft.items : [];
  const todos = items.filter(i => i.kind === "todo").length;
  session.tags = itemTags(todos, items.length - todos);
  if (!latest.commit) session.tags.push({ tone: "status", label: "等你确认" });
  else if (draft.kind === "navigate") session.tags.push({ tone: "status", label: "打开了" + pages[draft.page] });
}

type Confirmation = {
  session: Conversation;
  message: StoredMessage;
  items: DraftItem[];
  page?: AssistantPage;
};

export function createFakeClient(options: {
  now?: () => Date;
  delay?: (ms: number) => Promise<void>;
} = {}): AssistantClient & { written(): DraftItem[]; visited(): AssistantPage[] } {
  const now = options.now ?? (() => new Date());
  let serial = 0;
  const id = () => "fake-" + ++serial;
  const sessions = new Map(sampleSessions(now()).map(s => [s.session_id, s]));
  const commits = new Map<string, Confirmation>();
  const failures = new Map<string, string>();

  function wait(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>;
      function done() {
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
        resolve();
      }
      signal?.addEventListener("abort", done);
      if (options.delay) options.delay(ms).then(done, reject);
      else timer = setTimeout(done, ms);
    });
  }

  function getSession(session_id: string) {
    const session = sessions.get(session_id);
    if (!session) throw new Error("找不到会话");
    return session;
  }

  // 按确认顺序重放，撤销某次修改时不会回滚其他会话后续的写入。
  function written(session_id?: string) {
    const result = new Map<string, DraftItem>();
    for (const { items, session } of commits.values()) {
      if (session_id && session_id !== session.session_id) continue;
      for (const item of items) {
        if (item.op === "create") {
          result.set(item.item_id, item);
        } else if (result.has(item.target_id)) {
          const { target_id, ...fields } = item;
          result.set(target_id, { ...fields, item_id: target_id, op: "create" });
        }
      }
    }
    return Array.from(result.values());
  }

  return {
    written: () => structuredClone(written()),
    visited: () => Array.from(commits.values()).flatMap(c => c.page ? [c.page] : []),

    async *send(req, signal): AsyncGenerator<AssistantEvent> {
      if (signal.aborted) return;
      const session_id = req.session_id ?? id();
      if (req.session_id === null) {
        sessions.set(session_id, {
          session_id, title: Array.from(req.text).slice(0, 14).join(""),
          updated_at: now().toISOString(), tags: [], messages: [],
        });
      }
      const session = getSession(session_id);
      const retry = failures.get(session_id) === req.text;
      if (!retry) {
        session.messages.push({ message_id: id(), role: "user", text: req.text });
        session.updated_at = now().toISOString();
      }
      if (req.session_id === null) {
        yield { type: "session", session_id };
        if (signal.aborted) return;
      }
      await wait(900, signal);
      if (signal.aborted) return;
      if (req.text.includes("断网") && !retry) {
        failures.set(session_id, req.text);
        throw new Error("网络连接失败，请重试。");
      }
      failures.delete(session_id);

      const { text, draft, title } = replyTo(req, written(session_id), retry, now(), id);
      const message: StoredMessage = { role: "assistant", message_id: id(), text: "" };
      session.messages.push(message);
      for (let i = 0; i < text.length; i += 2) {
        if (i > 0) await wait(45, signal);
        if (signal.aborted) return;
        const delta = text.slice(i, i + 2);
        message.text += delta;
        yield { type: "text", delta };
        if (signal.aborted) return;
      }
      if (draft) {
        for (const old of session.messages) {
          if (!old.commit && old.draft?.kind === draft.kind) delete old.draft;
        }
        if (title) session.title = title;
        message.draft = structuredClone(draft);
        refresh(session, now());
        yield { type: "draft", draft };
        if (signal.aborted) return;
      }
    },

    async confirm(draft, item_ids) {
      await wait(350);
      for (const session of sessions.values()) {
        const message = session.messages.find(m => m.draft?.draft_id === draft.draft_id && !m.commit);
        if (!message) continue;
        const items = draft.kind === "items" ? draft.items.filter(i => item_ids.includes(i.item_id)) : [];
        if (items.length !== item_ids.length) throw new Error("找不到草稿条目");
        const existing = written(session.session_id);
        if (items.some(i => i.op === "update" && !existing.some(old => old.item_id === i.target_id))) {
          throw new Error("找不到要修改的条目");
        }
        const page = draft.kind === "navigate" ? draft.page : undefined;
        const commit_id = id();
        const result = { commit_id, message: page ? `打开了${pages[page]}。` : "加好了。" };
        message.draft = structuredClone(draft);
        message.commit = { ...result, item_ids: [...item_ids] };
        commits.set(commit_id, { session, message, items: structuredClone(items), page });
        refresh(session, now());
        return result;
      }
      throw new Error("找不到待确认的草稿");
    },

    async undo(commit_id) {
      await wait(250);
      const entry = commits.get(commit_id);
      if (!entry) throw new Error("找不到确认记录");
      const { session, message } = entry;
      commits.delete(commit_id);
      delete message.commit;
      const later = session.messages.slice(session.messages.indexOf(message) + 1);
      if (later.some(m => m.draft?.kind === "items")) delete message.draft;
      refresh(session, now());
    },

    async listSessions() {
      return structuredClone(Array.from(sessions.values(), ({ session_id, title, updated_at, tags }) =>
        ({ session_id, title, updated_at, tags })
      ));
    },

    async loadSession(session_id) {
      const { messages } = getSession(session_id);
      return { session_id, messages: structuredClone(messages) };
    },
  };
}
