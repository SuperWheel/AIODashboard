import type { AssistantClient, AssistantError, AssistantEvent, CardItem, StoredMessage } from "../client";
import { sampleSessions, type Conversation } from "./samples";
import { memoryStore, type FakeStore } from "./store";
import { understand } from "./understand";

interface Commit {
  session: Conversation;
  message: StoredMessage;
  items: CardItem[];
  undo: (() => Promise<string | null>)[];
}

function refresh(session: Conversation, now: Date) {
  session.updated_at = now.toISOString();
  const latest = [...session.messages].reverse().find((m) => m.draft?.kind === "items");
  if (latest?.draft?.kind !== "items") return;
  const { items } = latest.draft;
  session.tags = [...new Set(items.map((item) => item.object))].map((object) => ({
    tone: "result" as const,
    label: `${object} ${items.filter((item) => item.object === object).length}`,
  }));
  if (!latest.commit) session.tags.push({ tone: "status", label: "等你确认" });
}

const failure = (code: string, message: string): AssistantError => ({ code, message });

/**
 * 示例后端：浏览器里调试和测试用，不联网。确认前不写入；写到哪里由 store 决定。
 * 带「断网」的话第一次会失败，重试成功；带「没填密码」的会提示去模型服务。
 */
export function createFakeClient(options: {
  now?: () => Date;
  delay?: (ms: number) => Promise<void>;
  store?: FakeStore;
} = {}): AssistantClient & { written(): CardItem[] } {
  const now = options.now ?? (() => new Date());
  const store = options.store ?? memoryStore();
  let serial = 0;
  const id = () => `fake-${++serial}`;
  const sessions = new Map(sampleSessions(now()).map((s) => [s.session_id, s]));
  const commits = new Map<string, Commit>();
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
    if (!session) throw failure("invalid", "找不到这段会话。");
    return session;
  }

  return {
    written: () => structuredClone([...commits.values()].flatMap((c) => c.items)),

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
        session.messages.push({ message_id: id(), role: "user", text: req.text, results: [] });
        session.updated_at = now().toISOString();
      }
      yield { type: "session", session_id };
      await wait(900, signal);
      if (signal.aborted) return;
      if (req.text.includes("没填密码")) throw failure("no_key", "还没有填模型的密钥。");
      if (req.text.includes("断网") && !retry) {
        failures.set(session_id, req.text);
        throw failure("unreachable", "连不上模型服务，检查一下网络。");
      }
      failures.delete(session_id);

      const revised = req.revises && session.messages.find((m) => m.draft?.draft_id === req.revises?.draft_id)?.draft;
      const reply = understand(req.text, {
        now: now(),
        id,
        todos: await store.todos(),
        preferences: store.preferences(),
        pending: revised?.kind === "items"
          ? structuredClone(revised.items.filter((item) => req.revises!.item_ids.includes(item.item_id)))
          : null,
      });
      const { text, draft, title, results = [], navigate } = reply;
      const message: StoredMessage = { role: "assistant", message_id: id(), text: "", results };
      session.messages.push(message);
      for (let i = 0; i < text.length; i += 2) {
        if (i > 0) await wait(45, signal);
        if (signal.aborted) return;
        const delta = text.slice(i, i + 2);
        message.text += delta;
        yield { type: "text", delta };
        if (signal.aborted) return;
      }
      if (title) session.title = title;
      for (const result of results) yield { type: "result", result };
      if (navigate) yield { type: "navigate", ...navigate };
      if (draft) {
        for (const old of session.messages) {
          if (!old.commit && old.draft?.kind === draft.kind) delete old.draft;
        }
        message.draft = structuredClone(draft);
        refresh(session, now());
        yield { type: "draft", draft };
      }
    },

    async confirm(draft_id, item_ids) {
      await wait(350);
      for (const session of sessions.values()) {
        const message = session.messages.find((m) => m.draft?.draft_id === draft_id && !m.commit);
        if (message?.draft?.kind !== "items") continue;
        const items = message.draft.items.filter((item) => item_ids.includes(item.item_id));
        if (items.length !== item_ids.length) throw failure("invalid", "卡片里没有这一条。");
        const undo: Commit["undo"] = [];
        for (const item of items) undo.push(await store.write(item));
        const result = {
          commit_id: id(),
          item_ids: [...item_ids],
          message: items.every((item) => item.verb === "修改") ? "改好了。" : "加好了。",
        };
        message.commit = result;
        commits.set(result.commit_id, { session, message, items: structuredClone(items), undo });
        refresh(session, now());
        return result;
      }
      throw failure("conflict", "这张卡片过期了，重新说一遍吧。");
    },

    async undo(commit_id) {
      await wait(250);
      const entry = commits.get(commit_id);
      if (!entry) throw failure("invalid", "找不到这次改动。");
      const { session, message, items, undo } = entry;
      const reasons: (string | null)[] = [];
      for (const restore of undo) reasons.push(await restore());
      const kept = items.flatMap(({ item_id, title }, i) => {
        const reason = reasons[i];
        return reason ? [{ item_id, title, reason }] : [];
      });
      commits.delete(commit_id);
      delete message.commit;
      if (message.draft?.kind === "items") message.draft.settled_item_ids.push(...kept.map((k) => k.item_id));
      const later = session.messages.slice(session.messages.indexOf(message) + 1);
      if (later.some((m) => m.draft?.kind === "items")) delete message.draft;
      refresh(session, now());
      return { kept };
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
