import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { EnterStagger, Presence, SortableGrid, SwapView } from "../motion";
import { showNotice } from "../shell/Notice";
import { dropHint, homeIds, MAX_HOME_COUNT, moveTo, pastIds, togglePick } from "./arrange";
import DayCardDialog from "./DayCardDialog";
import DayTile, { type TileMark } from "./DayTile";
import "./days.css";
import { Back, HomeCheck, Plus, Trash } from "./icons";
import NewDayMenu from "./NewDayMenu";
import type { DayKind } from "./types";
import type { DaysModel } from "./useDays";

export interface DaysPageProps {
  model: DaysModel;
  onBack(): void;
  /** 外壳的返回手势用：和左上角按钮做同一件事 */
  backRef?: MutableRefObject<(() => void) | undefined>;
  /** 「+」菜单选了类型 */
  onNewDay(kind: DayKind): void;
  /** 详情里点了编辑 */
  onEditDay(id: string): void;
  /** 弹确认窗，用户同意才返回 true；删除由本页接着做 */
  onConfirmDelete(ids: string[]): Promise<boolean>;
}

/** 列表本身，或正在挑首页卡片 / 挑要删除的 */
type Mode =
  | { kind: "list" }
  | { kind: "pick"; ids: string[] }
  | { kind: "delete"; ids: string[] };

const LIST: Mode = { kind: "list" };
const ROUND = "nx-day-round flex size-[46px] flex-none items-center justify-center rounded-full p-0";
const HINT = "m-0 text-[13px] leading-[1.4] text-[var(--nx-ink-3)]";

/** 全部特殊日页：从总览进入的子页面，盖住底部导航栏。 */
export default function DaysPage({ model, onBack, backRef, onNewDay, onEditDay, onConfirmDelete }: DaysPageProps) {
  const [mode, setMode] = useState<Mode>(LIST);
  const [menu, setMenu] = useState<HTMLButtonElement | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [liftedId, setLiftedId] = useState<string | null>(null);
  const [target, setTarget] = useState(0);
  const confirming = useRef(false);

  const { all, picks } = model;
  const byId = new Map(all.map((view) => [view.day.id, view]));
  const ids = [...byId.keys()];
  // 首批交给 EnterStagger，此后只有新增卡片播进场。
  const [initialCount, setInitialCount] = useState<number>();
  useEffect(() => {
    if (model.status === "ready" && initialCount === undefined) setInitialCount(all.length);
  }, [model.status, initialCount, all.length]);

  const shown = liftedId === null ? ids : moveTo(ids, liftedId, target);
  const past = pastIds(all);
  const home = homeIds(shown, picks, past);
  const opened = openId === null ? null : byId.get(openId) ?? null;
  const listing = mode.kind === "list";
  const chosen = mode.kind === "delete" ? mode.ids : [];

  const back = listing ? onBack : () => setMode(LIST);
  useEffect(() => {
    if (backRef) backRef.current = back;
  });

  function markOf(id: string): TileMark {
    if (mode.kind === "delete") return { kind: "delete", checked: mode.ids.includes(id) };
    const at = (mode.kind === "pick" ? mode.ids : home).indexOf(id);
    if (mode.kind === "pick") return { kind: "pick", place: at < 0 ? null : at + 1 };
    return at < 0 ? null : { kind: "home", place: at + 1 };
  }

  function clickTile(id: string) {
    if (mode.kind === "list") return setOpenId(id);
    if (mode.kind === "delete") {
      const chosen = mode.ids.includes(id) ? mode.ids.filter((x) => x !== id) : [...mode.ids, id];
      return setMode({ kind: "delete", ids: chosen });
    }
    const next = togglePick(mode.ids, id);
    if (next === "full") showNotice(`首页最多放 ${MAX_HOME_COUNT} 张，先取消一张再选`);
    else setMode({ kind: "pick", ids: next });
  }

  function finishPick(chosen: string[]) {
    const unchanged = chosen.join() === home.join();
    // 一张都不选 = 回到「前 3 张」；没改动就不要把默认的 3 张固定下来
    if (chosen.length === 0) {
      if (picks) model.pickHome(null);
    } else if (!unchanged) {
      model.pickHome(chosen);
    }
    setMode(LIST);
  }

  async function removeChosen(chosen: string[]) {
    if (confirming.current) return;
    confirming.current = true;
    try {
      if (!(await onConfirmDelete(chosen))) return;
      model.remove(chosen);
      setMode(LIST);
    } finally {
      confirming.current = false;
    }
  }

  const title = { list: "特殊日", pick: "首页显示", delete: "选择特殊日" }[mode.kind];
  const listHint = liftedId !== null
    ? dropHint(target, liftedId, ids, picks, past)
    : picks
      ? `选中的 ${home.length} 张显示在首页。长按卡片可以拖动排序。`
      : all.length > 3
        ? "前 3 张显示在首页。长按卡片可以拖动排序。"
        : "这些都会显示在首页。长按卡片可以拖动排序。";

  return (
    <div className="nx absolute inset-0 overflow-hidden">
      <div
        className={`nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-y-auto overscroll-contain px-[22px] pt-[var(--nx-top)] ${mode.kind === "delete" ? "pb-[102px]" : "pb-[28px]"}`}
      >
        <header className="flex flex-none flex-col gap-[14px]">
          <div className="flex min-h-[46px] items-center gap-[10px]">
            <button
              type="button"
              data-press="icon"
              className={ROUND}
              aria-label={listing ? "返回总览" : "返回特殊日"}
              onClick={back}
            >
              <Back size={22} />
            </button>
            <span className="flex-1" />
            <div className="grid items-center justify-items-end gap-x-[10px]">
              <Presence
                as="button" open={listing && all.length > 0} preset="scale"
                type="button" data-press="icon" aria-label="删除特殊日"
                className={`${ROUND} col-start-1 row-start-1`}
                onClick={() => setMode({ kind: "delete", ids: [] })}
              >
                <Trash size={22} />
              </Presence>
              <Presence
                as="button" open={listing && all.length > 0} preset="scale"
                type="button" data-press="icon" aria-label="选择显示在首页的卡片"
                className={`${ROUND} col-start-2 row-start-1`}
                onClick={() => setMode({ kind: "pick", ids: home })}
              >
                <HomeCheck size={22} />
              </Presence>
              <Presence
                as="button" open={listing} preset="scale"
                type="button" data-press="icon" aria-label="新建特殊日"
                className={`${ROUND} col-start-3 row-start-1`}
                aria-haspopup="menu"
                aria-expanded={menu !== null}
                onClick={(e) => setMenu(e.currentTarget)}
              >
                <Plus size={22} />
              </Presence>
              <Presence
                as="button" open={mode.kind === "pick"} preset="scale" type="button"
                className="nx-btn-primary col-span-3 col-start-1 row-start-1 h-[44px] rounded-[22px] px-[20px] text-[15px] leading-none font-semibold"
                onClick={() => mode.kind === "pick" && finishPick(mode.ids)}
              >
                完成
              </Presence>
              <Presence
                as="button" open={mode.kind === "delete"} preset="scale" type="button"
                className="nx-day-round col-span-3 col-start-1 row-start-1 h-[46px] rounded-[23px] px-[18px] text-[15px] leading-none font-semibold"
                onClick={() => setMode(LIST)}
              >
                取消
              </Presence>
            </div>
          </div>
          <SwapView swapKey={mode.kind} axis="y" direction={0}>
            <h1 className="m-0 text-[32px] leading-[1.1] font-bold tracking-[-0.3px]">{title}</h1>
          </SwapView>
        </header>

        <div className="mx-[2px] -mt-[6px] flex-none" aria-live="polite">
          <SwapView swapKey={mode.kind} axis="y" direction={0}>
            {mode.kind === "pick" ? (
              <div className="flex items-center gap-[8px]">
                <p className={`${HINT} flex-1`}>按点的先后顺序显示在首页。</p>
                <span className="nx-num inline-flex h-[24px] flex-none items-center rounded-[12px] bg-[rgb(20_24_33/0.06)] px-[9px] text-[12px] font-bold text-[var(--nx-ink-2)]">
                  <span className="text-[var(--aci)]">{mode.ids.length}</span>
                  <span className="px-[2px] text-[var(--nx-ink-3)]">/</span>
                  {MAX_HOME_COUNT}
                </span>
              </div>
            ) : (
              <p className={HINT}>
                {mode.kind === "delete"
                  ? "点选要删除的特殊日。"
                  : all.length > 0
                    ? listHint
                    : model.status === "ready"
                      ? "还没有特殊日。点右上角的「+」记一个。"
                      : model.status === "failed" ? "特殊日没有加载出来。" : ""}
              </p>
            )}
          </SwapView>
        </div>
        {model.status === "failed" && (
          <button
            type="button"
            className="nx-btn-quiet h-[44px] flex-none self-start rounded-[22px] px-[18px] text-[15px] font-semibold"
            onClick={model.reload}
          >
            重试
          </button>
        )}

        <EnterStagger id="special-days" selector="[data-day-id]" ready={all.length > 0 && initialCount !== 0} className="flex-none">
          <SortableGrid<string>
            ids={ids}
            columns={2}
            gap={10}
            disabled={!listing || !!menu || !!opened}
            onLift={setLiftedId}
            onHover={setTarget}
            onReorder={model.reorder}
            renderItem={(id, { lifted }) => (
              <DayTile
                view={byId.get(id)!}
                mark={markOf(id)}
                lifted={lifted}
                appear={initialCount !== undefined}
                onClick={() => clickTile(id)}
              />
            )}
          />
        </EnterStagger>
      </div>

      <Presence
        open={chosen.length > 0} preset="rise"
        className="absolute inset-x-0 bottom-[max(34px,env(safe-area-inset-bottom))] mx-auto w-fit"
      >
        <button
          type="button"
          aria-label={`删除选中的 ${chosen.length} 个特殊日`}
          className="box-border flex h-[52px] items-center gap-[8px] rounded-[26px] border border-transparent bg-[#c64f3f] pr-[24px] pl-[20px] text-[16px] leading-none font-semibold whitespace-nowrap text-white shadow-[0_6px_14px_rgb(24_39_75/0.12),inset_0_1px_0_rgb(255_255_255/0.3)]"
          onClick={() => void removeChosen(chosen)}
        >
          <Trash size={22} />
          <span>删除</span>
          <span className="nx-num font-extrabold">{chosen.length}</span>
          <span>个</span>
        </button>
      </Presence>

      <NewDayMenu
        anchor={menu}
        onClose={() => setMenu(null)}
        onPick={(kind) => {
          setMenu(null);
          onNewDay(kind);
        }}
      />
      <DayCardDialog
        view={opened}
        onClose={() => setOpenId(null)}
        onEdit={() => {
          setOpenId(null);
          if (opened) onEditDay(opened.day.id);
        }}
      />
    </div>
  );
}
