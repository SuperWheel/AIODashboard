import type { AssistantClient, AssistantError, AssistantEvent, CardItem, StoredMessage } from "../client";
import { createFakeAttachments, setupFromQuery, type FakeAttachmentSetup } from "./attachments";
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
  /** 附件功能的状态，null 是没有这个功能。不传时看网址里的开关 */
  attachments?: FakeAttachmentSetup | null;
} = {}): AssistantClient & {
  written(): CardItem[];
  /** 演示时切换附件的状态 */
  setAttachments(patch: Partial<FakeAttachmentSetup>): void;
} {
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

  const setup = options.attachments === undefined
    ? setupFromQuery(globalThis.location?.search ?? "")
    : options.attachments;
  const files = setup && createFakeAttachments(setup, { id, wait });

  function getSession(session_id: string) {
    const session = sessions.get(session_id);
    if (!session) throw failure("invalid", "找不到这段会话。");
    return session;
  }

  return {
    ...(files && { attachments: files.api }),
    setAttachments: (patch) => files?.set(patch),
    written: () => structuredClone([...commits.values()].flatMap((c) => c.items)),

    async *send(req, signal): AsyncGenerator<AssistantEvent> {
      if (signal.aborted) return;
      const attachments = (await files?.take(req.attachments ?? [])) ?? [];
      if (signal.aborted) return;
      const session_id = req.session_id ?? id();
      const titled = req.text || (attachments.some((a) => a.kind === "image") ? "图片" : "文件");
      if (req.session_id === null) {
        sessions.set(session_id, {
          session_id, title: Array.from(titled).slice(0, 14).join(""),
          updated_at: now().toISOString(), tags: [], messages: [],
        });
      }
      const session = getSession(session_id);
      const retry = failures.get(session_id) === req.text;
      if (!retry) {
        session.messages.push({ message_id: id(), role: "user", text: req.text, results: [], attachments });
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
      const pictured = session.messages.some((m) => m.attachments?.some((a) => a.kind === "image"));
      const refusal = pictured ? await files?.refusal(attachments.length === 0) : null;
      if (signal.aborted) return;
      if (refusal) {
        // 和真实后端一样：过程和文字可能已经出来了一半，撤回之后才报错
        const step = { step_id: id(), kind: "thinking", status: "running", elapsed_ms: 0 } as const;
        yield { type: "step", step };
        yield { type: "thinking", step_id: step.step_id, delta: "先看看图。" };
        await wait(700, signal);
        if (signal.aborted) return;
        yield { type: "text", delta: "图里" };
        await wait(300, signal);
        if (signal.aborted) return;
        // 重试的是已经存下的消息，不撤回
        if (!retry) {
          session.messages.pop();
          files?.release(attachments.map((a) => a.attachment_id));
          if (req.session_id === null) sessions.delete(session_id);
        }
        yield { type: "process", steps: [{ ...step, status: "failed", elapsed_ms: 1000, text: "先看看图。" }] };
        throw refusal;
      }
      failures.delete(session_id);

      const revised = req.revises && session.messages.find((m) => m.draft?.draft_id === req.revises?.draft_id)?.draft;
      // 示例后端不会看图：没写字时当作图里写着这句话
      const reply = understand(req.text || "明天上午九点上高数课", {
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
      return {
        session_id,
        messages: structuredClone(messages).map((m) =>
          m.attachments && files ? { ...m, attachments: files.restore(m.attachments) } : m),
      };
    },
  };
}
