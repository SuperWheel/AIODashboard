import { useCallback, useRef, useState, type ReactNode } from "react";
import { showNotice } from "../shell/Notice";
import { dropHint, homeIds, MAX_HOME_COUNT, moveTo, pastIds, togglePick } from "./arrange";
import DayCardDialog from "./DayCardDialog";
import DayTile, { TILE_HEIGHT, type TileMark } from "./DayTile";
import "./days.css";
import { Back, HomeCheck, Plus, Trash } from "./icons";
import NewDayMenu from "./NewDayMenu";
import type { DayKind } from "./types";
import type { DaysModel } from "./useDays";
import { useTileDrag } from "./useTileDrag";

const COLUMNS = 2;
const GAP = 10;

export interface DaysPageProps {
  model: DaysModel;
  onBack(): void;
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

function RoundButton({ label, onClick, children, ...rest }: {
  label: string;
  onClick(): void;
  children: ReactNode;
  "aria-haspopup"?: "menu";
  "aria-expanded"?: boolean;
}) {
  return (
    <button type="button" aria-label={label} className={ROUND} onClick={onClick} {...rest}>
      {children}
    </button>
  );
}

/** 全部特殊日页：从总览进入的子页面，盖住底部导航栏。 */
export default function DaysPage({ model, onBack, onNewDay, onEditDay, onConfirmDelete }: DaysPageProps) {
  const [mode, setMode] = useState<Mode>(LIST);
  const [menuOpen, setMenuOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const confirming = useRef(false);

  const { all, picks } = model;
  const ids = all.map((v) => v.day.id);
  const drag = useTileDrag({
    grid, scroller, ids,
    columns: COLUMNS,
    rowHeight: TILE_HEIGHT,
    gap: GAP,
    enabled: mode.kind === "list" && !menuOpen && openId === null,
    onDrop: (id, target) => {
      if (ids[target] !== id) model.reorder(moveTo(ids, id, target));
    },
  });

  // 拖动途中的顺序：小标和首页名次都按松手后的样子显示
  const shown = drag ? moveTo(ids, drag.id, drag.target) : ids;
  const past = pastIds(all);
  const home = homeIds(shown, picks, past);
  const opened = all.find((v) => v.day.id === openId);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const closeCard = useCallback(() => setOpenId(null), []);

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
  const listHint = drag
    ? dropHint(drag.target, drag.id, ids, picks, past)
    : picks
      ? `选中的 ${home.length} 张显示在首页。长按卡片可以拖动排序。`
      : all.length > 3
        ? "前 3 张显示在首页。长按卡片可以拖动排序。"
        : "这些都会显示在首页。长按卡片可以拖动排序。";

  return (
    <div className="nx absolute inset-0 z-30 overflow-hidden">
      <div
        ref={scroller}
        className={`nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-y-auto overscroll-contain px-[22px] pt-[var(--nx-top)] ${mode.kind === "delete" ? "pb-[102px]" : "pb-[28px]"}`}
      >
        <header className="flex flex-none flex-col gap-[14px]">
          <div className="flex min-h-[46px] items-center gap-[10px]">
            <RoundButton
              label={mode.kind === "list" ? "返回总览" : "返回特殊日"}
              onClick={mode.kind === "list" ? onBack : () => setMode(LIST)}
            >
              <Back size={22} />
            </RoundButton>
            <span className="flex-1" />
            {mode.kind === "list" && (
              <>
                {all.length > 0 && (
                  <>
                    <RoundButton label="删除特殊日" onClick={() => setMode({ kind: "delete", ids: [] })}>
                      <Trash size={22} />
                    </RoundButton>
                    <RoundButton
                      label="选择显示在首页的卡片"
                      onClick={() => setMode({ kind: "pick", ids: home })}
                    >
                      <HomeCheck size={22} />
                    </RoundButton>
                  </>
                )}
                <RoundButton
                  label="新建特殊日"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen(true)}
                >
                  <Plus size={22} />
                </RoundButton>
              </>
            )}
            {mode.kind === "pick" && (
              <button
                type="button"
                className="nx-btn-primary h-[44px] flex-none rounded-[22px] px-[20px] text-[15px] leading-none font-semibold"
                onClick={() => finishPick(mode.ids)}
              >
                完成
              </button>
            )}
            {mode.kind === "delete" && (
              <button
                type="button"
                className="nx-day-round h-[46px] flex-none rounded-[23px] px-[18px] text-[15px] leading-none font-semibold"
                onClick={() => setMode(LIST)}
              >
                取消
              </button>
            )}
          </div>
          <h1 className="m-0 text-[32px] leading-[1.1] font-bold tracking-[-0.3px]">{title}</h1>
        </header>

        {mode.kind === "pick" ? (
          <div className="mx-[2px] -mt-[6px] flex flex-none items-center gap-[8px]">
            <p className={`${HINT} flex-1`}>按点的先后顺序显示在首页。</p>
            <span className="nx-num inline-flex h-[24px] flex-none items-center rounded-[12px] bg-[rgb(20_24_33/0.06)] px-[9px] text-[12px] font-bold text-[var(--nx-ink-2)]">
              <span className="text-[var(--aci)]">{mode.ids.length}</span>
              <span className="px-[2px] text-[var(--nx-ink-3)]">/</span>
              {MAX_HOME_COUNT}
            </span>
          </div>
        ) : (
          <p className={`${HINT} mx-[2px] -mt-[6px] flex-none`} aria-live="polite">
            {mode.kind === "delete"
              ? "点选要删除的特殊日。"
              : all.length > 0
                ? listHint
                : model.status === "ready"
                  ? "还没有特殊日。点右上角的「+」记一个。"
                  : model.status === "failed" ? "特殊日没有加载出来。" : ""}
          </p>
        )}
        {model.status === "failed" && (
          <button
            type="button"
            className="nx-btn-quiet h-[44px] flex-none self-start rounded-[22px] px-[18px] text-[15px] font-semibold"
            onClick={model.reload}
          >
            重试
          </button>
        )}

        <div ref={grid} className="relative grid flex-none grid-cols-2 gap-[10px]">
          {all.map((view) => {
            const { id } = view.day;
            const lifted = drag?.id === id;
            return (
              <div
                key={id}
                className={lifted ? "absolute z-10" : "min-w-0"}
                style={
                  lifted
                    ? { left: drag.x, top: drag.y, width: drag.width, transform: "rotate(2.4deg) scale(1.04)" }
                    : { order: shown.indexOf(id) }
                }
              >
                <DayTile view={view} mark={markOf(id)} lifted={lifted} onClick={() => clickTile(id)} />
              </div>
            );
          })}
          {drag && (
            <div
              aria-hidden="true"
              className="box-border h-[132px] rounded-[24px] border-[1.5px] border-dashed border-[rgb(20_24_33/0.22)] bg-white/28"
              style={{ order: drag.target }}
            />
          )}
        </div>
      </div>

      {mode.kind === "delete" && mode.ids.length > 0 && (
        <button
          type="button"
          aria-label={`删除选中的 ${mode.ids.length} 个特殊日`}
          className="absolute bottom-[max(34px,env(safe-area-inset-bottom))] left-1/2 box-border flex h-[52px] -translate-x-1/2 items-center gap-[8px] rounded-[26px] border border-transparent bg-[#c64f3f] pr-[24px] pl-[20px] text-[16px] leading-none font-semibold whitespace-nowrap text-white shadow-[0_6px_14px_rgb(24_39_75/0.12),inset_0_1px_0_rgb(255_255_255/0.3)]"
          onClick={() => void removeChosen(mode.ids)}
        >
          <Trash size={22} />
          <span>删除</span>
          <span className="nx-num font-extrabold">{mode.ids.length}</span>
          <span>个</span>
        </button>
      )}

      {menuOpen && (
        <NewDayMenu
          onClose={closeMenu}
          onPick={(kind) => {
            setMenuOpen(false);
            onNewDay(kind);
          }}
        />
      )}
      {opened && (
        <DayCardDialog
          view={opened}
          onClose={closeCard}
          onEdit={() => {
            setOpenId(null);
            onEditDay(opened.day.id);
          }}
        />
      )}
    </div>
  );
}
