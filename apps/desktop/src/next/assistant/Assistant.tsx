import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import "./assistant.css";
import { AttachMenu } from "./AttachMenu";
import { AttachmentTray } from "./AttachmentTray";
import { isFilled, isPreparing, pickedPhotos } from "./attachments";
import { Composer } from "./Composer";
import { ConsentDialog } from "./ConsentDialog";
import type { AssistantController } from "./controller";
import { Conversation, Intro } from "./Conversation";
import { GlassVeil } from "./GlassVeil";
import { History } from "./History";
import { OrbButton } from "./OrbButton";
import type { PressOutput } from "./gesture";
import { isReplying, type AssistantState } from "./state";
import { useRaise } from "./useRaise";
import type { VeilView } from "./veil";
import { ComposerVoiceScreen, OrbVoiceScreen } from "./VoiceScreens";

function veilView({ surface, voice, messages }: AssistantState): VeilView | null {
  if (voice?.origin === "orb") return "voice";
  if (surface === "history") return "history";
  if (surface === "chat") return messages.length ? "chat" : "intro";
  return null;
}

const NOTICE_MS = 4000;
/** 窄屏上这种提示会排成两行 */
const FIX_NOTICE_ROOM = 56;

/**
 * 助手界面。铺满一个 position: relative 的父容器，收起时只有小球可以点，其余部分不挡操作。
 */
export function Assistant({
  controller,
  orb = true,
  holdToTalk = () => true,
  onNewTodo,
  now = new Date(),
}: {
  controller: AssistantController;
  /** 是否显示小球。只有总览页需要 */
  orb?: boolean;
  /** 长按小球要不要开始说话，按下时才问；关掉时和点一下一样 */
  holdToTalk?(): boolean;
  /** 后端收不了附件时没有菜单，点加号就是新建待办 */
  onNewTodo?(): void;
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
  const { surface, voice, notice, messages, attachments } = state;
  const open = surface !== "closed";
  const replying = isReplying(messages);
  /** 留着不走的提示会一直挡住最后一行，上方内容再让出它的高度 */
  const room = grow + (notice && typeof notice !== "string" ? FIX_NOTICE_ROOM : 0);

  const layer = useRef<HTMLDivElement>(null);
  const [menuHeight, setMenuHeight] = useState(0);
  const menuMotion = useRaise(layer, state.menu, menuHeight);
  const view = veilView(state);
  const intro = useRef<HTMLDivElement>(null);
  const [introTop, setIntroTop] = useState(0);
  useLayoutEffect(() => {
    const box = intro.current;
    const panel = layer.current;
    if (view !== "intro" || !box || !panel) return;
    // 菜单停稳后，panel 的 top 会抵消开场在面板内的上移。始终只扣一次目标位移。
    const measure = () => setIntroTop(panel.offsetTop + box.offsetTop - menuMotion.current.raise);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [view, room, state.menu, menuHeight, menuMotion]);
  const tray = (expanded: boolean) => (
    <AttachmentTray
      attachments={attachments}
      read={controller.readAttachment}
      onRemove={controller.removeAttachment}
      // 菜单在整屏抽屉的下面，那里只能看和移除
      onMore={replying || expanded ? undefined : controller.openMenu}
    />
  );

  useEffect(() => {
    // 要用户处理的那种留着，等点了按钮或接着打字
    if (typeof notice !== "string") return;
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
    <div ref={root} data-keyboard-lift className="as-root pointer-events-none absolute inset-0 overflow-hidden">
      <GlassVeil view={view} introTop={introTop} />
      {open && (
        <div
          className="pointer-events-auto absolute inset-0"
          onClick={(e) => e.target === e.currentTarget && controller.close()}
        >
          {/* 让开系统导航条，和小球用同一个高度 */}
          <div
            ref={layer}
            className="absolute inset-x-0 top-0 bottom-[var(--as-lift)]"
            onClick={(e) => e.target === e.currentTarget && controller.close()}
          >
            {surface === "history" ? (
              <History
                sessions={state.sessions}
                current={state.session_id}
                now={now}
                grow={room}
                onPick={(id) => void controller.pickSession(id)}
                onNew={controller.newSession}
              />
            ) : messages.length > 0 ? (
              <Conversation
                key={messages[0].id}
                messages={messages}
                grow={room}
                now={now}
                controller={controller}
              />
            ) : (
              <Intro introRef={intro} grow={room} recipient={state.recipient} onPick={controller.suggest} />
            )}
            <Composer
              value={state.composer}
              replying={replying}
              tray={attachments.length > 0 ? tray : undefined}
              filled={isFilled(attachments)}
              held={isPreparing(attachments)}
              menu={controller.attachable}
              menuOpen={state.menu}
              focus={state.focus}
              onFocused={controller.focused}
              historyOpen={surface === "history"}
              hidden={voice !== null}
              onGrow={setGrow}
              onChange={controller.setComposer}
              onSubmit={controller.submit}
              onStop={controller.stop}
              onHistory={() => void controller.toggleHistory()}
              onAdd={controller.attachable ? controller.openMenu : onNewTodo}
              onVoice={(output) => onVoice("composer", output)}
            />
            {notice && (
              <div
                role="status"
                className="as-glass as-rise pointer-events-none absolute left-1/2 flex w-max max-w-[calc(100%-32px)] -translate-x-1/2 items-center rounded-[18px] px-[12px] py-[8px] text-[14px] leading-[1.4] text-[#4A5262]"
                style={{ bottom: 94 + grow }}
              >
                {typeof notice === "string" ? <span className="text-center">{notice}</span> : (
                  <>
                    <span className="text-balance">{notice.text}</span>
                    <button
                      type="button"
                      data-press-scope="on"
                      data-press="button"
                      onClick={() => controller.follow(notice.fix.url)}
                      className="pointer-events-auto -my-[12px] -mr-[10px] flex-none pr-[10px] pl-[6px] py-[12px] font-semibold whitespace-nowrap text-[var(--as-aci)]"
                    >
                      {notice.fix.label}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      {controller.attachable && (
        <>
          <AttachMenu
            open={state.menu}
            photos={state.photos}
            picked={pickedPhotos(attachments)}
            onPhoto={controller.togglePhoto}
            onFiles={controller.addFiles}
            onHeight={setMenuHeight}
            onClose={controller.closeMenu}
          />
          <ConsentDialog
            asking={state.asking}
            onAccept={() => void controller.acceptConsent()}
            onDecline={controller.declineConsent}
          />
        </>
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
