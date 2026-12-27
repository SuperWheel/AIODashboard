import { Channel, invoke } from "@tauri-apps/api/core";
import type { AssistantClient, AssistantEvent } from "../client";

/** 后端发完最后一个事件会补一条 done；没有这条时，命令返回后再等这么久 */
const LATE_MS = 250;

type WireEvent = AssistantEvent | { type: "done" };

/**
 * 把回调式的事件流变成异步迭代。
 * 命令的返回值和 Channel 走两条路：较大的事件（条目多的卡片）可能比返回值晚到，
 * 所以命令返回不等于事件收完，要等到 done。
 */
export function streamEvents(
  start: (onEvent: (event: WireEvent) => void) => Promise<void>,
  signal: AbortSignal,
  onAbort: () => void,
): AsyncIterable<AssistantEvent> {
  return {
    async *[Symbol.asyncIterator]() {
      if (signal.aborted) return;
      const queue: AssistantEvent[] = [];
      let ended = false;
      let returned = false;
      let done = false;
      let failure: { error: unknown } | null = null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let wake = () => {};
      const finish = () => {
        ended = true;
        wake();
      };
      const abort = () => {
        onAbort();
        finish();
      };
      signal.addEventListener("abort", abort, { once: true });
      start((event) => {
        if (event.type === "done") done = true;
        else queue.push(event);
        if (done && returned) finish();
        else wake();
      }).then(
        () => {
          returned = true;
          if (done) finish();
          else timer = setTimeout(finish, LATE_MS);
        },
        (error: unknown) => {
          failure = { error };
          finish();
        },
      );
      try {
        while (!signal.aborted) {
          const event = queue.shift();
          if (event) {
            yield event;
          } else if (ended) {
            if (failure) throw (failure as { error: unknown }).error;
            return;
          } else {
            await new Promise<void>((resolve) => { wake = resolve; });
          }
        }
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
      }
    },
  };
}

/** 停止命令不带编号，停的是「当前这一轮」：等它处理完再发下一条，免得把新的一轮停掉 */
let cancelling: Promise<unknown> = Promise.resolve();

/** 真实后端。命令和字段见 openspec 011 与 src-tauri 的 assistant 命令。 */
export const tauriAssistantClient: AssistantClient = {
  warm: () => void invoke("assistant_warm").catch(() => {}),
  send: (request, signal) =>
    streamEvents(
      async (onEvent) => {
        await cancelling;
        if (signal.aborted) return;
        const channel = new Channel<WireEvent>();
        channel.onmessage = onEvent;
        await invoke<void>("assistant_send", { request, onEvent: channel });
      },
      signal,
      () => {
        cancelling = invoke("assistant_cancel").catch(() => {});
      },
    ),
  confirm: (draftId, itemIds) => invoke("assistant_confirm", { draftId, itemIds }),
  undo: (commitId) => invoke("assistant_undo", { commitId }),
  listSessions: () => invoke("assistant_sessions"),
  loadSession: (sessionId) => invoke("assistant_session_load", { sessionId }),
};
