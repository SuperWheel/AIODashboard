import type {
  AssistantClient,
  AssistantPage,
  Draft,
  SpeechError,
  SpeechRecognizer,
  SpeechSession,
} from "./client";
import { classifyOrbSwipe, classifySwipe } from "./gesture";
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
  /** 用户确认了一次跳转 */
  onNavigate(page: AssistantPage): void;
  /** 确认或撤销改动了待办、日程，外壳据此重读数据 */
  onDataChanged?(): void;
}

export type AssistantController = ReturnType<typeof createAssistantController>;

const SPEECH_NOTICE = {
  "permission-denied": "没有麦克风权限，先打字吧",
  unavailable: "现在用不了语音，先打字吧",
} as const;

/** 从以前的会话里撤销时，当初的原话已经不在了 */
const UNDONE = "撤销了，要加的话再确认一次。";

/** 助手的全部状态与副作用，不依赖 React，便于直接测试。外壳创建一次并一直保留。 */
export function createAssistantController({
  client,
  speech,
  onNavigate,
  onDataChanged,
}: ControllerOptions) {
  let state: AssistantState = INITIAL_STATE;
  const listeners = new Set<() => void>();
  /** 正在进行的回复 */
  let reply: AbortController | null = null;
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

  /** 被用户去掉的条目不再带给后端，免得改完又回来 */
  function pendingDraft(): Draft | null {
    for (let i = state.messages.length - 1; i >= 0; i--) {
      const m = state.messages[i];
      if (m.role !== "assistant" || m.draft?.phase !== "pending") continue;
      const { draft, excluded } = m.draft;
      if (draft.kind !== "items") continue;
      return {
        ...draft,
        items: draft.items.filter((item) => !excluded.includes(item.item_id)),
      };
    }
    return null;
  }

  function stopReply() {
    if (!reply) return;
    reply.abort();
    reply = null;
    set({
      messages: state.messages
        .filter((m) => !(m.role === "assistant" && m.status === "thinking" && !m.draft))
        .map((m) =>
          m.role === "assistant" && m.status !== "error" ? { ...m, status: "done" } : m
        ),
    });
  }

  async function run(text: string, source: "typed" | "voice", history: Message[]) {
    const id = uid();
    const abort = new AbortController();
    reply = abort;
    set({ messages: [...state.messages, { id, role: "assistant", text: "", status: "thinking" }] });
    await writing;
    if (abort.signal.aborted) return;
    const request = {
      session_id: state.session_id,
      text,
      source,
      history: history
        .filter((m) => m.role === "user" || m.status === "done")
        .map((m) => ({ role: m.role, text: m.text })),
      revises: pendingDraft(),
    };
    try {
      for await (const event of client.send(request, abort.signal)) {
        if (abort.signal.aborted) return;
        if (event.type === "session") {
          set({ session_id: event.session_id });
        } else if (event.type === "text") {
          patchMessage(id, (m) => ({ ...m, text: m.text + event.delta, status: "streaming" }));
        } else {
          // 同一时间只留一张等确认的结果，新的替换旧的；中途去别的页面不影响它
          set({
            messages: state.messages.map((m) => {
              if (m.role !== "assistant") return m;
              if (m.id === id) {
                return { ...m, draft: { draft: event.draft, excluded: [], phase: "pending" } };
              }
              return m.draft?.phase === "pending" && m.draft.draft.kind === event.draft.kind
                ? { ...m, draft: undefined }
                : m;
            }),
          });
        }
      }
      if (abort.signal.aborted) return;
      patchMessage(id, (m) => ({ ...m, status: m.text || m.draft ? "done" : "error" }));
    } catch {
      if (abort.signal.aborted) return;
      patchMessage(id, (m) => ({ ...m, status: "error" }));
    }
    reply = null;
  }

  function send(text: string, source: "typed" | "voice", composer = state.composer) {
    const trimmed = text.trim();
    if (!trimmed || state.voice) return;
    loading++;
    stopReply();
    const history = state.messages;
    set({
      surface: "chat",
      notice: null,
      composer,
      messages: [...history, { id: uid(), role: "user", text: trimmed }],
    });
    void run(trimmed, source, history);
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

  /** 返回是否成功。只有后端自己的失败才算失败，外壳回调出错不能让已写入的看起来没写入 */
  async function write(operation: Promise<void>): Promise<boolean> {
    const settled = operation.then(
      () => true,
      () => false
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

    open: () => set({ surface: "chat" }),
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
    focused: () => set({ focus: false }),
    suggest: (text: string) => send(text, "typed"),
    dismissNotice: () => set({ notice: null }),
    /** 重发失败的那条，不重复显示用户的消息。只有最后一条可以重试，否则回复会接错位置 */
    retry(id: string) {
      const index = state.messages.length - 1;
      if (state.messages[index]?.id !== id || state.voice) return;
      const asked = state.messages[index - 1];
      if (asked?.role !== "user") return;
      stopReply();
      const history = state.messages.slice(0, index - 1);
      set({ messages: state.messages.filter((m) => m.id !== id) });
      void run(asked.text, "typed", history);
    },

    toggleItem(id: string, item_id: string) {
      const found = findDraft(id);
      if (found?.draft.phase !== "pending" || state.voice) return;
      const { draft, excluded } = found.draft;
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
      const { draft, excluded } = found.draft;
      const picked =
        draft.kind === "items"
          ? draft.items.map((item) => item.item_id).filter((item) => !excluded.includes(item))
          : [];
      if (draft.kind === "items" && picked.length === 0) return;
      patchDraft(id, { phase: "committing", failed: false });
      const written = await write(
        client.confirm(draft, picked).then((commit) => {
          patchDraft(id, { phase: "committed", commit, proposal_text: found.message.text });
          patchMessage(id, (m) => ({ ...m, text: commit.message }));
        })
      );
      if (!written) {
        patchDraft(id, { phase: "pending", failed: true });
      } else if (draft.kind === "navigate") {
        set({ surface: "closed" });
        onNavigate(draft.page);
      } else {
        onDataChanged?.();
      }
    },
    async undo(id: string) {
      const found = findDraft(id);
      if (found?.draft.phase !== "committed" || !found.draft.commit) return;
      if (state.voice || hasNewerItems(id)) return;
      if (reply) {
        set({ notice: "等这次整理完再撤销" });
        return;
      }
      patchDraft(id, { phase: "undoing", failed: false });
      const undone = await write(client.undo(found.draft.commit.commit_id));
      if (!undone) {
        patchDraft(id, { phase: "committed", failed: true });
        return;
      }
      patchDraft(id, { phase: "pending", commit: undefined });
      patchMessage(id, (m) => ({ ...m, text: found.draft.proposal_text ?? UNDONE }));
      onDataChanged?.();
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
              draft: draft && {
                draft,
                excluded:
                  commit && draft.kind === "items"
                    ? draft.items
                        .map((item) => item.item_id)
                        .filter((item) => !commit.item_ids.includes(item))
                    : (excluded_by.get(draft.draft_id) ?? []),
                phase: commit ? "committed" : "pending",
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
