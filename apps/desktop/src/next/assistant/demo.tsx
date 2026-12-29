import { useMemo, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import "../../styles.css";
import { Assistant } from "./Assistant";
import { GlassScene } from "./GlassVeil";
import type { CardItem, SpeechErrorCode } from "./client";
import { createAssistantController, type AssistantController } from "./controller";
import { ATTACH_BOARDS, openAttachBoard, type AttachBoard } from "./demo/attachments";
import { BOARDS, BOARD_NOW, openBoard, type Board } from "./demo/boards";
import backdrop from "./demo/home-backdrop.html?raw";
import { MotionRoot } from "../motion";
import { setupFromQuery, type FakeAttachmentSetup } from "./fake/attachments";
import { createFakeClient } from "./fake/fakeClient";
import { demoStore } from "./fake/store";
import { createFakeSpeech } from "./fake/fakeSpeech";

/**
 * 助手界面的独立演示页：/assistant-demo.html
 * 默认是可操作的完整流程；?board=GlassAgentConfirm 停在某块画板的状态，?bare 只留手机画面。
 */
function Phone({ controller, now, onNewTodo }: { controller: AssistantController; now?: Date; onNewTodo?(): void }) {
  return (
    // 抽屉和菜单挂在 MotionRoot 上，和正式外壳一样
    <MotionRoot className="relative h-full w-full overflow-hidden bg-[#F5F6F8]" data-phone>
      <GlassScene background={
        <div
          className="absolute inset-0 [&_.d]:font-['Manrope','PingFang_SC'] [&_.d]:tabular-nums [&_.sc]:overflow-hidden!"
          style={{ fontFamily: '"PingFang SC", "Noto Sans SC", system-ui, sans-serif', color: "#141821" }}
          dangerouslySetInnerHTML={{ __html: backdrop }}
        />
      }>
        <Assistant controller={controller} now={now} onNewTodo={onNewTodo} />
      </GlassScene>
    </MotionRoot>
  );
}

function Live({ framed }: { framed: boolean }) {
  const [run, setRun] = useState(0);
  const latestRun = useRef(run);
  latestRun.current = run;
  const [failure, setFailure] = useState<SpeechErrorCode | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [written, setWritten] = useState<CardItem[]>([]);
  const [setup, setSetup] = useState(() => setupFromQuery(location.search));
  const { controller, client: backend } = useMemo(() => {
    const client = createFakeClient({ store: demoStore(), attachments: setup });
    const speech = createFakeSpeech({ fail: () => failureRef.current });
    // 点过「从头再来」之后，上一轮迟到的结果不再显示
    const current = () => latestRun.current === run;
    const note = (line: string) => current() && setLog((lines) => [line, ...lines].slice(0, 6));
    const controller = createAssistantController({
      client: {
        ...client,
        async confirm(draftId, ids) {
          const result = await client.confirm(draftId, ids);
          if (current()) setWritten(client.written());
          return result;
        },
        async undo(id) {
          const result = await client.undo(id);
          if (current()) setWritten(client.written());
          return result;
        },
      },
      speech,
      onOpen: (url) => {
        note(`跳转到 ${decodeURIComponent(url)}`);
        return true;
      },
    });
    return { controller, client };
    // run 变化时整套重来
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);
  const phone = (
    <Phone controller={controller} onNewTodo={() => setLog((l) => ["打开新建待办", ...l].slice(0, 6))} />
  );
  if (!framed) return phone;
  const choose = (patch: Partial<FakeAttachmentSetup>) => {
    backend.setAttachments(patch);
    setSetup((now) => now && { ...now, ...patch });
  };
  return (
    <div className="flex min-h-full flex-wrap items-start justify-center gap-[40px] bg-[#E9ECEF] p-[32px] text-[#141821]">
      <div className="h-[844px] w-[390px] overflow-hidden rounded-[36px] shadow-[0_20px_60px_rgb(24_39_75/0.18)]">{phone}</div>
      <aside className="flex w-[340px] flex-col gap-[20px] text-[14px] leading-[1.6]">
        <section>
          <h1 className="m-0 mb-[6px] text-[18px] font-bold">助手界面演示</h1>
          <p className="m-0 text-[#4A5262]">
            后端和语音识别都是假的。点小球打字，或按住小球说话；进入对话后按住输入框说话，往左上滑取消、往右上滑编辑。
            试试「打开本月的统计」「找一下跟体检有关的」「妈妈12月31号生日」「主题色换成湖蓝」「帮我把模型密钥换成新的」，或发一句带「断网」的话看失败和重试。
          </p>
        </section>
        <section>
          <h2 className="m-0 mb-[4px] text-[15px] font-bold">真正写入的内容（{written.length}）</h2>
          <p className="m-0 text-[#4A5262]">{written.length ? written.map((i) => i.title).join("、") : "还没有。确认之前这里一直是空的。"}</p>
          {log.map((line, i) => (
            <p key={log.length - i} className="m-0 text-[#4A5262]">{line}</p>
          ))}
        </section>
        <section className="flex flex-wrap gap-[8px]">
          <button type="button" className="rounded-[10px] bg-white px-[12px] py-[8px]" onClick={() => { setRun(run + 1); setWritten([]); setLog([]); }}>
            从头再来
          </button>
          <button
            type="button"
            aria-pressed={failure !== null}
            className="rounded-[10px] bg-white px-[12px] py-[8px]"
            onClick={() => {
              const next = failure ? null : "permission-denied";
              failureRef.current = next;
              setFailure(next);
            }}
          >
            麦克风权限：{failure ? "已拒绝" : "允许"}
          </button>
          {setup && (
            <>
              <button
                type="button"
                className="rounded-[10px] bg-white px-[12px] py-[8px]"
                onClick={() => choose({ images: setup.images === "yes" ? "no" : setup.images === "no" ? "unknown" : "yes" })}
              >
                看图：{{ yes: "能", no: "不能", unknown: "没检查过" }[setup.images]}
              </button>
              {setup.photos !== "off" && (
                <button
                  type="button"
                  className="rounded-[10px] bg-white px-[12px] py-[8px]"
                  onClick={() => choose({ photos: setup.photos === "yes" ? "denied" : setup.photos === "denied" ? "none" : "yes" })}
                >
                  最近的照片：{{ yes: "有", denied: "不让看", none: "没有" }[setup.photos]}
                </button>
              )}
              <button
                type="button"
                aria-pressed={setup.refuse_followup}
                className="rounded-[10px] bg-white px-[12px] py-[8px]"
                onClick={() => choose({ refuse_followup: !setup.refuse_followup })}
              >
                发过图再追问：{setup.refuse_followup ? "被拒" : "正常"}
              </button>
              <button
                type="button"
                className="rounded-[10px] bg-white px-[12px] py-[8px]"
                onClick={() => choose({ consented: !setup.consented })}
              >
                发附件：{setup.consented ? "已同意" : "还没同意"}
              </button>
            </>
          )}
        </section>
        <section>
          <h2 className="m-0 mb-[4px] text-[15px] font-bold">停在某个画面</h2>
          <ul className="m-0 grid list-none grid-cols-2 gap-x-[12px] p-0">
            {Object.entries({ ...BOARDS, ...ATTACH_BOARDS }).map(([board, name]) => (
              <li key={board}>
                <a className="text-[#04704E] underline" href={`?board=${board}`}>{name}</a>
              </li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  );
}
const failureRef: { current: SpeechErrorCode | null } = { current: null };

async function main() {
  const query = new URLSearchParams(location.search);
  const board = query.get("board");
  const root = ReactDOM.createRoot(document.getElementById("root")!);
  if (board && (board in BOARDS || board in ATTACH_BOARDS)) {
    const controller = board in ATTACH_BOARDS
      ? await openAttachBoard(board as AttachBoard)
      : (await openBoard(board as Board)).controller;
    root.render(
      <div className="h-[844px] w-[390px]">
        <Phone controller={controller} now={BOARD_NOW} />
      </div>
    );
  } else {
    root.render(<Live framed={!query.has("bare") && window.innerWidth > 480} />);
  }
}
void main();
