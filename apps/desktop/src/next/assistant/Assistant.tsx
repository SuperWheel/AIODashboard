import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import "./assistant.css";
import { Composer } from "./Composer";
import type { AssistantController } from "./controller";
import { Conversation, Intro } from "./Conversation";
import { GlassVeil } from "./GlassVeil";
import { History } from "./History";
import { MotionOrb } from "./Orb";
import type { PressOutput } from "./gesture";
import type { AssistantState } from "./state";
import { usePress } from "./usePress";
import type { VeilView } from "./veil";
import { ComposerVoiceScreen, OrbVoiceScreen } from "./VoiceScreens";

function veilView({ surface, voice, messages }: AssistantState): VeilView | null {
  if (voice?.origin === "orb") return "voice";
  if (surface === "history") return "history";
  if (surface === "chat") return messages.length > 0 ? "chat" : "intro";
  return null;
}

function OrbButton({
  voice,
  hidden,
  onPress,
  onOpen,
}: {
  voice: boolean;
  hidden: boolean;
  onPress(output: PressOutput): void;
  onOpen(): void;
}) {
  const press = usePress(onPress);
  return (
    <button
      type="button"
      {...press}
      // 指针操作已由 usePress 处理，这里只接键盘和读屏触发的点击
      onClick={(e) => {
        if (e.detail === 0) onOpen();
      }}
      aria-label="打开助手，长按可以语音输入"
      data-hide-on-keyboard
      tabIndex={hidden ? -1 : 0}
      className="absolute right-[14px] flex size-[64px] touch-none items-center justify-center rounded-full select-none"
      style={{
        bottom: "calc(98px + var(--as-lift))",
        WebkitTouchCallout: "none",
        opacity: hidden ? 0 : 1,
        visibility: hidden ? "hidden" : "visible",
        transform: hidden ? "scale(0.8)" : "none",
        pointerEvents: hidden ? "none" : "auto",
        transition: `opacity 180ms ease, transform 180ms ease, visibility 0s ${hidden ? "180ms" : "0s"}`,
      }}
    >
      <span
        aria-hidden="true"
        className="absolute top-[6px] left-[6px] size-[52px] rounded-full"
        style={{
          boxShadow:
            "0 8px 24px color-mix(in srgb, var(--as-ac) 32%, transparent), 0 1px 3px rgb(24 39 75 / 0.1)",
          transform: `scale(${voice ? 1.2308 : 1})`,
          transition: "transform 420ms cubic-bezier(0.22, 0.7, 0.22, 1)",
        }}
      />
      <MotionOrb voice={voice} />
    </button>
  );
}

const NOTICE_MS = 4000;

/**
 * 助手界面。铺满一个 position: relative 的父容器，收起时只有小球可以点，其余部分不挡操作。
 */
export function Assistant({
  controller,
  orb = true,
  holdToTalk = () => true,
  onAdd,
  now = new Date(),
}: {
  controller: AssistantController;
  /** 是否显示小球。只有总览页需要 */
  orb?: boolean;
  /** 长按小球要不要开始说话，按下时才问；关掉时和点一下一样 */
  holdToTalk?(): boolean;
  /** 点输入框里的「+」。具体加什么还没定，交给外壳 */
  onAdd?(): void;
  /** 只用来算「今天」「明天」 */
  now?: Date;
}) {
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(390);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    setWidth(el.clientWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  /** 输入框长高时，上方内容跟着让位 */
  const [grow, setGrow] = useState(0);
  const { surface, voice, notice, messages } = state;
  const open = surface !== "closed";

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(controller.dismissNotice, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, controller]);

  useEffect(() => {
    if (!open && !voice) return;
    const onKey = (e: KeyboardEvent) => {
      // 安卓返回键也是派一个 Esc 过来，认下了要说一声，否则下面的页面会跟着退
      if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented && controller.back()) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, voice, controller]);

  function onVoice(from: "orb" | "composer", output: PressOutput) {
    if (output.type === "hold") controller.startVoice(from);
    else if (output.type === "drag") controller.dragVoice(output.dx, output.dy);
    else if (output.type === "release") controller.releaseVoice();
    else if (output.type === "interrupt") controller.interruptVoice();
    else controller.open();
  }

  return (
    <div ref={root} className="as-root pointer-events-none absolute inset-0 overflow-hidden">
      <GlassVeil view={veilView(state)} />
      {open && (
        <div className="pointer-events-auto absolute inset-0">
          {/* 点空白处收起；键盘用 Esc */}
          <div aria-hidden="true" className="absolute inset-0" onClick={controller.close} />
          {/* 让开系统导航条，和小球用同一个高度 */}
          <div
            className="absolute inset-x-0 top-0 bottom-[var(--as-lift)]"
            onClick={(e) => e.target === e.currentTarget && controller.close()}
          >
            {surface === "history" ? (
              <History
                sessions={state.sessions}
                current={state.session_id}
                now={now}
                grow={grow}
                onPick={(id) => void controller.pickSession(id)}
                onNew={controller.newSession}
              />
            ) : messages.length > 0 ? (
              <Conversation
                key={messages[0].id}
                messages={messages}
                grow={grow}
                now={now}
                controller={controller}
              />
            ) : (
              <Intro grow={grow} recipient={state.recipient} onPick={controller.suggest} />
            )}
            <Composer
              value={state.composer}
              focus={state.focus}
              onFocused={controller.focused}
              historyOpen={surface === "history"}
              hidden={voice !== null}
              onGrow={setGrow}
              onChange={controller.setComposer}
              onSubmit={controller.submit}
              onHistory={() => void controller.toggleHistory()}
              onAdd={onAdd}
              onVoice={(output) => onVoice("composer", output)}
            />
            {notice && (
              <p
                role="status"
                className="as-glass as-rise pointer-events-none absolute left-1/2 m-0 -translate-x-1/2 rounded-[18px] px-[14px] py-[8px] text-[14px] leading-[1.4] whitespace-nowrap text-[#4A5262]"
                style={{ bottom: 94 + grow }}
              >
                {notice}
              </p>
            )}
          </div>
        </div>
      )}
      {/* 听写时盖住下面的一切，看不见的按钮不能被点到 */}
      {voice && <div aria-hidden="true" className="pointer-events-auto absolute inset-0" />}
      {voice?.origin === "composer" && (
        <div className="pointer-events-none absolute inset-x-0 top-0 bottom-[var(--as-lift)]">
          <ComposerVoiceScreen voice={voice} width={width} />
        </div>
      )}
      {voice?.origin === "orb" && <OrbVoiceScreen voice={voice} />}
      {orb && (
        <OrbButton
          voice={voice?.origin === "orb"}
          hidden={open}
          onPress={(output) => {
            if (holdToTalk()) onVoice("orb", output);
            else if (output.type === "tap" || output.type === "release") controller.open();
          }}
          onOpen={controller.open}
        />
      )}
    </div>
  );
}
