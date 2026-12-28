import type {
  AssistantClient,
  Draft,
  SendRequest,
  SpeechError,
  SpeechRecognizer,
  SpeechSession,
} from "./client";
import { errorText, isStopped, sendError } from "./errors";
import { classifyOrbSwipe, classifySwipe } from "./gesture";
import {
  applyProcess,
  createThinkingBuffer,
  processHasContent,
  restoreProcess,
  settleProcess,
  startProcess,
  type ProcessEvent,
  type ProcessState,
} from "./process";
import {
  INITIAL_STATE,
  type AssistantMessage,
  type AssistantState,
  type DraftState,
  type Message,
  type VoiceOrigin,
} from "./state";

export interface ControllerOptions {
  client: AssistantClient;
  speech: SpeechRecognizer;
  /** 打开一个应用内地址，返回 false 是认不出来 */
  onOpen(url: string): boolean;
  /** 用系统浏览器打开回复里的网址；返回 null 或不提供时，由链接自己跳转 */
  onBrowse?(url: string): Promise<void> | null;
  /** 确认或撤销改动了内容（也可能是设置），外壳据此重读 */
  onDataChanged?(): void;
}

export type AssistantController = ReturnType<typeof createAssistantController>;

const SPEECH_NOTICE = {
  "permission-denied": "没有麦克风权限，先打字吧",
  unavailable: "现在用不了语音，先打字吧",
} as const;

/** 从以前的会话里撤销时，当初的原话已经不在了 */
const UNDONE = "撤销了，要加的话再确认一次。";

const hasContent = (m: AssistantMessage) =>
  m.draft !== undefined || m.results.length > 0 || m.opened !== undefined || processHasContent(m.process);

const settled = (process: ProcessState | undefined, status: "completed" | "stopped" | "failed") =>
  process && settleProcess(process, status, performance.now());

/** 助手的全部状态与副作用，不依赖 React，便于直接测试。外壳创建一次并一直保留。 */
export function createAssistantController({
  client,
  speech,
  onOpen,
  onBrowse,
  onDataChanged,
}: ControllerOptions) {
  let state: AssistantState = INITIAL_STATE;
  const listeners = new Set<() => void>();
  /** 正在进行的回复 */
  let reply: AbortController | null = null;
  /** 把攒着还没显示的思考内容交出来 */
  let flushThinking = () => {};
  let recording: SpeechSession | null = null;
  /** 第几次录音、第几次打开会话、第几次读列表。对不上号的异步结果都是迟到的 */
  let take = 0;
  let loading = 0;
  let listing = 0;
  /** 正在进行的确认与撤销。发新消息、读会话都要等它落定，否则会拿到写了一半的状态 */
  let writing: Promise<unknown> = Promise.resolve();
  /** 按草稿记住去掉了哪些条目，切走再回来不会又被勾上 */
  const excluded_by = new Map<string, string[]>();
  let next_id = 0;

  const uid = () => `m${++next_id}`;
  function set(patch: Partial<AssistantState>) {
    state = { ...state, ...patch };
    listeners.forEach((notify) => notify());
  }
  function patchMessage(id: string, patch: (m: AssistantMessage) => AssistantMessage) {
    set({
      messages: state.messages.map((m) => (m.id === id && m.role === "assistant" ? patch(m) : m)),
    });
  }
  function patchDraft(id: string, patch: Partial<DraftState>) {
    patchMessage(id, (m) => (m.draft ? { ...m, draft: { ...m.draft, ...patch } } : m));
  }
  function findDraft(id: string): { message: AssistantMessage; draft: DraftState } | null {
    const message = state.messages.find((m) => m.id === id);
    return message?.role === "assistant" && message.draft
      ? { message, draft: message.draft }
      : null;
  }

  /** 还能勾选、也还勾着的条目 */
  function pickedIds({ draft, excluded }: DraftState): string[] {
    if (draft.kind !== "items") return [];
    return draft.items
      .map((item) => item.item_id)
      .filter((id) => !excluded.includes(id) && !draft.settled_item_ids.includes(id));
  }

  /** 被用户去掉的条目不再带给后端，免得改完又回来 */
  function revising(): SendRequest["revises"] {
    for (let i = state.messages.length - 1; i >= 0; i--) {
      const m = state.messages[i];
      if (m.role !== "assistant" || m.draft?.phase !== "pending") continue;
      if (m.draft.draft.kind !== "items") continue;
      return { draft_id: m.draft.draft.draft_id, item_ids: pickedIds(m.draft) };
    }
    return null;
  }

  function addDraft(id: string, draft: Draft) {
    // 等确认的只留最新的一张；只带路的卡片不改数据，旧的留着也没关系
    set({
      messages: state.messages.map((m) => {
        if (m.role !== "assistant") return m;
        if (m.id === id) return { ...m, draft: { draft, excluded: [], phase: "pending" } };
        return draft.kind === "items" && m.draft?.phase === "pending" && m.draft.draft.kind === "items"
          ? { ...m, draft: undefined }
          : m;
      }),
    });
  }

  /** 打开一个地方并收起对话；认不出来就留在原处说一声 */
  function open(url: string): boolean {
    if (!onOpen(url)) {
      set({ notice: "这个位置打不开" });
      return false;
    }
    // 正在读的以前会话不要了，免得读完又把对话打开
    loading++;
    set({ surface: "closed", notice: null, focus: false });
    return true;
  }

  function stopReply() {
    if (!reply) return;
    reply.abort();
    reply = null;
    flushThinking();
    set({
      messages: state.messages
        .filter((m) => !(m.role === "assistant" && m.status === "thinking" && !hasContent(m)))
        .map((m) =>
          m.role === "assistant" && m.status !== "error"
            ? { ...m, status: "done", process: settled(m.process, "stopped") }
            : m
        ),
    });
  }

  async function run(text: string, source: "typed" | "voice") {
    const id = uid();
    const abort = new AbortController();
    reply = abort;
    const proceed = (event: ProcessEvent) =>
      patchMessage(id, (m) => (m.process ? { ...m, process: applyProcess(m.process, event, performance.now()) } : m));
    const thoughts = createThinkingBuffer((step_id, delta) => proceed({ type: "thinking", step_id, delta }));
    flushThinking = thoughts.flush;
    set({
      messages: [
        ...state.messages,
        { id, role: "assistant", text: "", status: "thinking", results: [], process: startProcess(performance.now()) },
      ],
    });
    await writing;
    if (abort.signal.aborted) return;
    const request = {
      session_id: state.session_id,
      text,
      source,
      revises: revising(),
    };
    let destination: { url: string; label: string } | null = null;
    try {
      for await (const event of client.send(request, abort.signal)) {
        if (abort.signal.aborted) return;
        if (event.type === "session") {
          set({ session_id: event.session_id });
        } else if (event.type === "text") {
          patchMessage(id, (m) => ({ ...m, text: m.text + event.delta, status: "streaming" }));
        } else if (event.type === "reset") {
          patchMessage(id, (m) => ({ ...m, text: "", status: "thinking" }));
        } else if (event.type === "result") {
          patchMessage(id, (m) => ({
            ...m,
            results: [...m.results.filter((r) => r.result_id !== event.result.result_id), event.result],
          }));
        } else if (event.type === "draft") {
          addDraft(id, event.draft);
        } else if (event.type === "navigate") {
          destination = { url: event.url, label: event.label };
        } else if (event.type === "thinking") {
          thoughts.push(event.step_id, event.delta);
        } else if (event.type === "step") {
          thoughts.flush();
          proceed(event);
        } else if (event.type === "process") {
          // 它带着完整的思考内容，攒着的已经包含在里面，或者因为重试作废了
          thoughts.drop();
          proceed(event);
        }
      }
      if (abort.signal.aborted) return;
      reply = null;
      thoughts.flush();
      if (destination) arrive(id, destination);
      patchMessage(id, (m) => {
        // 只有过程、没有回答，也算没成功
        const answered = m.text || m.draft || m.opened || m.results.length > 0;
        return answered
          ? { ...m, status: "done", process: settled(m.process, "completed") }
          : { ...m, status: "error", error: sendError(null), process: settled(m.process, "failed") };
      });
    } catch (e) {
      if (abort.signal.aborted) return;
      reply = null;
      thoughts.flush();
      if (isStopped(e)) {
        set({
          messages: state.messages.filter((m) => m.id !== id || m.text !== "" || (m.role === "assistant" && hasContent(m))),
        });
        patchMessage(id, (m) => ({ ...m, status: "done", process: settled(m.process, "stopped") }));
      } else {
        patchMessage(id, (m) => ({ ...m, status: "error", error: sendError(e), process: settled(m.process, "failed") }));
      }
    }
  }

  /** 用户明说要打开某处。对话已经收起或正在录音时不把人带走，留一张卡片等他点 */
  function arrive(id: string, { url, label }: { url: string; label: string }) {
    if (state.surface === "chat" && !state.voice && open(url)) {
      patchMessage(id, (m) => ({ ...m, opened: { url, label } }));
    } else {
      addDraft(id, { draft_id: id, kind: "link", url, label });
    }
  }

  function send(text: string, source: "typed" | "voice", composer = state.composer) {
    const trimmed = text.trim();
    if (!trimmed || state.voice) return;
    loading++;
    stopReply();
    set({
      surface: "chat",
      notice: null,
      composer,
      messages: [...state.messages, { id: uid(), role: "user", text: trimmed }],
    });
    void run(trimmed, source);
  }

  function dropVoice() {
    take++;
    recording?.cancel();
    recording = null;
    if (state.voice) set({ voice: null });
  }

  function toComposer(text: string) {
    set({
      voice: null,
      surface: "chat",
      composer: state.composer + text,
      focus: true,
    });
  }

  async function finishVoice(then: "send" | "edit") {
    const voice = state.voice;
    const session = recording;
    const mine = take;
    if (!voice || !session || voice.finishing) return;
    set({ voice: { ...voice, finishing: true } });
    let text = "";
    let failed = false;
    try {
      text = (await session.stop()).trim();
    } catch {
      failed = true;
    }
    // 等待期间用户可能已经关掉，或又开始了新的一次
    if (mine !== take) return;
    recording = null;
    if (!text) {
      // 从小球开始又没说话，当作没发生；在对话里给一句提示
      const notice = failed ? "没录上，再试一次" : "没听到内容，再按住说一次";
      set({ voice: null, notice: failed || voice.origin === "composer" ? notice : null });
      if (failed) set({ surface: "chat" });
    } else if (then === "edit") {
      toComposer(text);
    } else {
      set({ voice: null });
      send(text, "voice");
    }
  }

  function onSpeechError(error: SpeechError) {
    const heard = state.voice
      ? state.voice.transcript.stable + state.voice.transcript.partial
      : "";
    take++;
    recording = null;
    if (error.code === "interrupted") {
      if (heard) toComposer(heard);
      else set({ voice: null });
      return;
    }
    set({ voice: null, surface: "chat", notice: SPEECH_NOTICE[error.code] });
  }

  /** 后面又梳理过新结果时，旧的那次不能再单独撤销：新结果可能就是在改它 */
  function hasNewerItems(id: string): boolean {
    return state.messages
      .slice(state.messages.findIndex((m) => m.id === id) + 1)
      .some((m) => m.role === "assistant" && m.draft?.draft.kind === "items");
  }

  /** 返回失败原因，成功为 null。只有后端自己的失败才算失败，外壳回调出错不能让已写入的看起来没写入 */
  async function write(operation: Promise<void>, fallback: string): Promise<string | null> {
    const settled = operation.then(
      () => null,
      (e: unknown) => errorText(e, fallback)
    );
    writing = Promise.all([writing, settled]);
    return settled;
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    open() {
      client.warm?.();
      set({ surface: "chat" });
      // 每次都重新读：可能刚在设置里换了服务
      client.recipient?.().then((recipient) => set({ recipient }), () => {});
    },
    /** 收起。对话和正在进行的回复都保留 */
    close() {
      loading++;
      dropVoice();
      set({ surface: "closed", notice: null, focus: false });
    },
    /** 返回上一层；已经收起时返回 false，外壳可以接着处理系统返回键 */
    back(): boolean {
      loading++;
      if (state.voice) dropVoice();
      else if (state.surface === "history") set({ surface: "chat" });
      else if (state.surface === "chat") set({ surface: "closed", notice: null });
      else return false;
      return true;
    },

    setComposer: (composer: string) => set({ composer, notice: null }),
    submit: () => send(state.composer, "typed", ""),
    /** 停下正在进行的回复，已经出来的留着 */
    stop: stopReply,
    focused: () => set({ focus: false }),
    suggest: (text: string) => send(text, "typed"),
    notify: (notice: string) => set({ notice }),
    dismissNotice: () => set({ notice: null }),
    /** 重发失败的那条，不重复显示用户的消息。只有最后一条可以重试，否则回复会接错位置 */
    retry(id: string) {
      const index = state.messages.length - 1;
      if (state.messages[index]?.id !== id || state.voice) return;
      const asked = state.messages[index - 1];
      if (asked?.role !== "user") return;
      stopReply();
      set({ messages: state.messages.filter((m) => m.id !== id) });
      void run(asked.text, "typed");
    },
    /** 返回 true 表示已经接手，链接自己不用再跳转 */
    browse(url: string): boolean {
      const opening = onBrowse?.(url);
      if (!opening) return false;
      opening.catch(() => set({ notice: "没能打开这个网址" }));
      return true;
    },
    /** 点卡片或提示里的去处 */
    follow(url: string) {
      if (!state.voice) open(url);
    },

    toggleItem(id: string, item_id: string) {
      const found = findDraft(id);
      if (found?.draft.phase !== "pending" || state.voice) return;
      const { draft, excluded } = found.draft;
      if (draft.kind !== "items" || draft.settled_item_ids.includes(item_id)) return;
      const next = excluded.includes(item_id)
        ? excluded.filter((other) => other !== item_id)
        : [...excluded, item_id];
      excluded_by.set(draft.draft_id, next);
      patchDraft(id, { excluded: next });
    },
    revise: () => set({ focus: true }),
    async confirm(id: string) {
      const found = findDraft(id);
      // 回复进行中卡片可能正要被替换，这时不接受确认
      if (found?.draft.phase !== "pending" || reply || state.voice) return;
      const picked = pickedIds(found.draft);
      if (picked.length === 0) return;
      patchDraft(id, { phase: "committing", failed: undefined, kept: undefined });
      const failed = await write(
        client.confirm(found.draft.draft.draft_id, picked).then((commit) => {
          patchDraft(id, { phase: "committed", commit, proposal_text: found.message.text });
          patchMessage(id, (m) => ({ ...m, text: commit.message }));
        }),
        "没写进去，再试一次"
      );
      if (failed) patchDraft(id, { phase: "pending", failed });
      else onDataChanged?.();
    },
    async undo(id: string) {
      const found = findDraft(id);
      if (found?.draft.phase !== "committed" || !found.draft.commit) return;
      const { draft, commit, proposal_text } = found.draft;
      if (draft.kind !== "items" || state.voice || hasNewerItems(id)) return;
      if (reply) {
        set({ notice: "等这次整理完再撤销" });
        return;
      }
      patchDraft(id, { phase: "undoing", failed: undefined });
      const failed = await write(
        client.undo(commit.commit_id).then(({ kept }) => {
          const settled_item_ids = [...draft.settled_item_ids, ...kept.map((k) => k.item_id)];
          const left = draft.items.some((item) => !settled_item_ids.includes(item.item_id));
          patchDraft(id, {
            draft: { ...draft, settled_item_ids },
            // 一条都没能还原时，卡片仍是「已加入」，只是不能再撤销
            phase: left ? "pending" : "committed",
            commit: undefined,
            kept: kept.length > 0 ? kept : undefined,
          });
          if (left) patchMessage(id, (m) => ({ ...m, text: proposal_text ?? UNDONE }));
        }),
        "没撤销成功，再试一次"
      );
      if (failed) patchDraft(id, { phase: "committed", failed });
      else onDataChanged?.();
    },

    async toggleHistory() {
      loading++;
      const ticket = ++listing;
      if (state.surface === "history") {
        set({ surface: "chat" });
        return;
      }
      set({ surface: "history", notice: null });
      try {
        const sessions = await client.listSessions();
        if (ticket === listing) set({ sessions });
      } catch {
        if (ticket !== listing) return;
        set({ sessions: state.sessions ?? [], notice: "没读到以前的会话" });
      }
    },
    newSession() {
      loading++;
      dropVoice();
      stopReply();
      set({ surface: "chat", session_id: null, messages: [], notice: null });
    },
    async pickSession(session_id: string) {
      const ticket = ++loading;
      if (session_id === state.session_id) {
        set({ surface: "chat" });
        return;
      }
      try {
        await writing;
        const stored = await client.loadSession(session_id);
        if (ticket !== loading) return;
        stopReply();
        set({
          surface: "chat",
          session_id,
          messages: stored.messages.map((m): Message => {
            if (m.role === "user") return { id: uid(), role: "user", text: m.text };
            const { draft, commit } = m;
            return {
              id: uid(),
              role: "assistant",
              text: m.text,
              status: "done",
              results: m.results,
              process: restoreProcess(m.process),
              draft: draft && {
                draft,
                excluded:
                  commit && draft.kind === "items"
                    ? draft.items
                        .map((item) => item.item_id)
                        .filter((item) => !commit.item_ids.includes(item))
                    : (excluded_by.get(draft.draft_id) ?? []),
                phase: commit || (draft.kind === "items" && draft.status === "committed") ? "committed" : "pending",
                commit,
              },
            };
          }),
        });
      } catch {
        if (ticket === loading) set({ notice: "这段会话没打开，再试一次" });
      }
    },

    startVoice(from: VoiceOrigin) {
      if (state.voice) return;
      loading++;
      client.warm?.();
      const mine = ++take;
      // 已经有对话时，长按小球也走对话里的听写，整屏的小球语音只出现在第一次
      const origin = from === "orb" && state.messages.length === 0 ? "orb" : "composer";
      set({
        surface: origin === "orb" ? "closed" : "chat",
        notice: null,
        voice: {
          origin,
          transcript: { stable: "", partial: "" },
          started_at: Date.now(),
          dy: 0,
          release: "send",
          finishing: false,
        },
      });
      const session: SpeechSession = speech.start({
        onTranscript(transcript) {
          if (mine === take && state.voice) set({ voice: { ...state.voice, transcript } });
        },
        onError(error) {
          if (mine === take) onSpeechError(error);
        },
      });
      // start 里可能已经同步报错
      if (mine === take) recording = session;
      else session.cancel();
    },
    dragVoice(dx: number, dy: number) {
      const voice = state.voice;
      if (!voice || voice.finishing) return;
      const release =
        voice.origin === "orb"
          ? classifyOrbSwipe(voice.release, dy)
          : classifySwipe(voice.release, dx, dy);
      set({ voice: { ...voice, dy, release } });
    },
    releaseVoice() {
      if (!state.voice || state.voice.finishing) return;
      if (state.voice.release === "cancel") dropVoice();
      else void finishVoice(state.voice.release);
    },
    /** 来电、切走等系统打断：已经听到的留在输入框里，不替用户发送 */
    interruptVoice: () => void finishVoice("edit"),
  };
}
