import "@fontsource-variable/manrope";
import { useEffect, useMemo, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import "../../styles.css";
import "../tokens.css";
import { MotionRoot, PageStack, Popup } from "../motion";
import Notice from "../shell/Notice";
import { BOARDS, type Board } from "./demo/boards";
import Spec from "./demo/Spec";
import { createDemoDays, DEMO_TODAY, demoDays } from "./demo/source";
import { DayCardDialog, DaysPage, DaysStrip, useDays } from "./index";

/**
 * 特殊日的独立演示页，只在开发时用：/src/next/days/demo.html
 * 默认是可操作的完整流程；?board=GlassDaysPick 停在某块画板的状态，?bare 只留手机画面。
 */
const fails = { current: false };

function Phone({ empty = false, board, today, note }: {
  empty?: boolean;
  board?: Board;
  today: string;
  note(line: string): void;
}) {
  const source = useMemo(
    () => createDemoDays({ days: empty ? [] : demoDays() }, () => fails.current),
    [empty],
  );
  const model = useDays(source, today);
  const phone = useRef<HTMLDivElement>(null);
  const [screen, setScreen] = useState(board?.screen ?? "home");
  const [openId, setOpenId] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ count: number; answer(yes: boolean): void } | null>(null);
  const opened = model.all.find((v) => v.day.id === openId) ?? null;

  const ready = model.status === "ready";
  const played = useRef(false);
  useEffect(() => {
    if (!ready || played.current) return;
    played.current = true;
    void board?.play?.(phone.current!);
  }, [ready, board]);

  const home = screen === "spec" ? <Spec /> : (
    <main className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-y-auto px-[22px] pt-[56px] pb-[110px]">
      {/* 总览的其他部分归别的会话，这里只占出同样的高度 */}
      <div className="h-[273.5px] flex-none">
        <div className="text-[15px] font-semibold text-[var(--nx-ink-2)]">12月26日 · 星期六</div>
        <div className="nx-num text-[66px] leading-[1.2] font-extrabold">19:24</div>
        <div className="mt-[10px] h-[150px] rounded-[16px] bg-white/40" />
      </div>
      {ready && <DaysStrip days={model.home} onOpenDay={setOpenId} onOpenAll={() => setScreen("all")} />}
      <div className="nx-glass h-[620px] flex-none rounded-[28px] p-[18px] text-[19px] font-bold">今天</div>
    </main>
  );

  return (
    <div ref={phone} className="h-full w-full" data-phone>
      <MotionRoot className="nx relative h-full w-full overflow-hidden">
        <PageStack className="nx" base={home} open={screen === "all"} onBack={() => setScreen("home")}>
          <DaysPage
            model={model}
            onBack={() => setScreen("home")}
            onNewDay={(kind) => note(`onNewDay("${kind}")`)}
            onEditDay={(id) => note(`onEditDay("${id}")`)}
            onConfirmDelete={(ids) => {
              note(`onConfirmDelete(${JSON.stringify(ids)})`);
              return new Promise((resolve) => setAsk({
                count: ids.length,
                answer: (yes) => {
                  setAsk(null);
                  resolve(yes);
                },
              }));
            }}
          />
        </PageStack>
        <DayCardDialog
          view={opened}
          onClose={() => setOpenId(null)}
          onEdit={() => {
            setOpenId(null);
            if (opened) note(`onEditDay("${opened.day.id}")`);
          }}
        />
        <Popup
          open={!!ask} variant="dialog" role="alertdialog" label="确认删除" zIndex={46}
          onClose={() => ask?.answer(false)}
          className="nx-soft-glass flex w-[280px] flex-col gap-[16px] rounded-[24px] p-[20px]"
        >
          <p className="m-0 text-center text-[16px]">占位确认窗：删除 {ask?.count} 个特殊日？</p>
          <div className="flex gap-[10px]">
            <button type="button" className="nx-btn-quiet h-[44px] flex-1 rounded-[22px]" onClick={() => ask?.answer(false)}>取消</button>
            <button type="button" className="h-[44px] flex-1 rounded-[22px] bg-[#c64f3f] text-white" onClick={() => ask?.answer(true)}>删除</button>
          </div>
        </Popup>
        <Notice />
      </MotionRoot>
    </div>
  );
}

const DATES: [string, string][] = [
  [DEMO_TODAY, "画板的今天 12/26"],
  ["2026-12-27", "在一起 3 周年当天"],
  ["2026-12-31", "妈妈生日当天"],
  ["2027-03-15", "开题答辩当天"],
  ["2027-03-18", "答辩过了 3 天"],
];
const TOGGLE = "rounded-[10px] bg-white px-[12px] py-[8px] aria-pressed:bg-[#04704E] aria-pressed:text-white";

function Live() {
  const [run, setRun] = useState(0);
  const [today, setToday] = useState(DEMO_TODAY);
  const [empty, setEmpty] = useState(false);
  const [failing, setFailing] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  return (
    <div className="flex min-h-full flex-wrap items-start justify-center gap-[40px] bg-[#E9ECEF] p-[32px] text-[#141821]">
      <div className="h-[844px] w-[390px] overflow-hidden rounded-[36px] shadow-[0_20px_60px_rgb(24_39_75/0.18)]">
        <Phone key={`${run}${empty}`} empty={empty} today={today} note={(l) => setLog((all) => [l, ...all].slice(0, 6))} />
      </div>
      <aside className="flex w-[340px] flex-col gap-[20px] text-[14px] leading-[1.6]">
        <section>
          <h1 className="m-0 mb-[6px] text-[18px] font-bold">特殊日演示</h1>
          <p className="m-0 text-[#4A5262]">
            数据只在内存里。把那排卡片往左拉到头，再继续拉就进入全部特殊日；在那一页长按卡片可以拖动。
          </p>
        </section>
        <section className="flex flex-wrap gap-[8px]">
          {DATES.map(([day, name]) => (
            <button key={day} type="button" className={TOGGLE} aria-pressed={today === day} onClick={() => setToday(day)}>{name}</button>
          ))}
        </section>
        <section className="flex flex-wrap gap-[8px]">
          <button type="button" className={TOGGLE} onClick={() => setRun(run + 1)}>从头再来</button>
          <button type="button" className={TOGGLE} aria-pressed={empty} onClick={() => setEmpty(!empty)}>一个都没有</button>
          <button
            type="button"
            className={TOGGLE}
            aria-pressed={failing}
            onClick={() => {
              fails.current = !failing;
              setFailing(!failing);
            }}
          >
            保存失败
          </button>
        </section>
        <section>
          <h2 className="m-0 mb-[4px] text-[15px] font-bold">交给别的界面的回调</h2>
          {log.length === 0 && <p className="m-0 text-[#4A5262]">还没有。</p>}
          {log.map((line, i) => <p key={log.length - i} className="m-0 text-[#4A5262]">{line}</p>)}
        </section>
        <section>
          <h2 className="m-0 mb-[4px] text-[15px] font-bold">停在某块画板</h2>
          <ul className="m-0 grid list-none grid-cols-2 gap-x-[12px] p-0">
            {Object.entries(BOARDS).map(([id, { name }]) => (
              <li key={id}><a className="text-[#04704E] underline" href={`?board=${id}`}>{name}</a></li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  );
}

const query = new URLSearchParams(location.search);
const board = BOARDS[query.get("board") ?? ""];
const quiet = (line: string) => console.info(line);
ReactDOM.createRoot(document.getElementById("root")!).render(
  board || query.has("bare") || window.innerWidth <= 480 ? (
    <div className={board ? "h-[844px] w-[390px]" : "h-dvh w-full"}>
      <Phone board={board} today={query.get("today") ?? board?.today ?? DEMO_TODAY} note={quiet} />
    </div>
  ) : (
    <Live />
  ),
);
