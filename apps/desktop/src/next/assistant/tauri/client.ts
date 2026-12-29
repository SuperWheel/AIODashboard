import { Channel, invoke } from "@tauri-apps/api/core";
import type { ModelSettings } from "../../settings/model/types";
import type { AssistantClient, AssistantError, AssistantEvent, RecentPhotos } from "../client";

/** 命令返回之后还没等到 done，再等这么久；期间又来了事件就重新计时 */
const LATE_MS = 5000;
const CUT_OFF: AssistantError = { code: "unknown", message: "回复没有收完整，再试一次吧。" };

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
      const waitForDone = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          failure = { error: CUT_OFF };
          finish();
        }, LATE_MS);
      };
      const abort = () => {
        onAbort();
        finish();
      };
      signal.addEventListener("abort", abort, { once: true });
      start((event) => {
        if (event.type === "done") done = true;
        else queue.push(event);
        if (done && returned) return finish();
        if (returned) waitForDone();
        wake();
      }).then(
        () => {
          returned = true;
          if (done) finish();
          else waitForDone();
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

// 与移动入口一样按 WebView 的 UA 判断。桌面端没有注册这两个命令。
const androidPhotos = typeof navigator !== "undefined" && /\bAndroid\b/i.test(navigator.userAgent)
  ? {
      recentPhotos: (limit: number) =>
        invoke<RecentPhotos>("assistant_attachment_recent_photos", { limit }),
      readPhoto: async (photoId: string) => {
        // 移动插件只能返回 JSON，避免把大图展开成数百万个数字。
        const { jpeg } = await invoke<{ jpeg: string }>("assistant_attachment_read_photo", { photoId });
        const bytes = atob(jpeg);
        const result = new Uint8Array(bytes.length);
        for (let i = 0; i < bytes.length; i++) result[i] = bytes.charCodeAt(i);
        return result;
      },
    }
  : {};

/** 真实后端。命令和字段见 openspec 011 与 src-tauri 的 assistant 命令。 */
export const tauriAssistantClient: AssistantClient = {
  attachments: {
    ...androidPhotos,
    capability: () => invoke("assistant_attachment_capability"),
    probe: () => invoke("assistant_attachment_probe"),
    consent: () => invoke("assistant_attachment_consent"),
    addImage: (bytes, name) => invoke("assistant_attachment_add_image", { bytes, name }),
    addText: (text, name) => invoke("assistant_attachment_add_text", { text, name }),
    remove: (attachmentId) => invoke("assistant_attachment_remove", { attachmentId }),
    read: async (attachmentId) =>
      new Uint8Array(await invoke<number[]>("assistant_attachment_read", { attachmentId })),
  },
  recipient: async () => {
    const [{ services, service_id }, todos] = await Promise.all([
      invoke<ModelSettings>("assistant_settings_get"),
      invoke<boolean>("assistant_include_todos_get"),
    ]);
    const service = services.find((s) => s.id === service_id);
    if (!service) throw new Error("没有选中的模型服务");
    return { service: service.name, todos };
  },
  warm: () => void invoke("assistant_warm").catch(() => {}),
  send: (request, signal) => {
    let sent = false;
    return streamEvents(
      async (onEvent) => {
        await cancelling;
        if (signal.aborted) return;
        sent = true;
        const channel = new Channel<WireEvent>();
        channel.onmessage = onEvent;
        await invoke<void>("assistant_send", { request, onEvent: channel });
      },
      signal,
      () => {
        // 还没发出去的不用停；在途的停止命令都落定才能发下一条
        if (!sent) return;
        cancelling = Promise.all([cancelling, invoke("assistant_cancel").catch(() => {})]);
      },
    );
  },
  confirm: (draftId, itemIds) => invoke("assistant_confirm", { draftId, itemIds }),
  undo: (commitId) => invoke("assistant_undo", { commitId }),
  listSessions: () => invoke("assistant_sessions"),
  loadSession: (sessionId) => invoke("assistant_session_load", { sessionId }),
};
