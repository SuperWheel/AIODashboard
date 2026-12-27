import { useEffect, useRef, useState, type ReactNode } from "react";
import { Close } from "../../home/icons";
import { Collapse, DURATION, FlipList, Presence, SwapView, useReducedMotion } from "../../motion";
import { Edit, Plus } from "./icons";
import { THINKING, levelsText, withLevels, type Checked } from "./logic";
import ScrollBox from "./ScrollBox";
import { FieldCard, FieldLine, focusSheet, INPUT, SmallButton } from "./Sheet";
import type { ModelOption, ThinkingLevel } from "./types";

type Levels = ThinkingLevel[] | null;

/** 正在手动添加的那一个；null 是没有在添加。 */
export interface ManualDraft {
  name: string;
  levels: Levels;
}

/** 三行半：露出半行，看得出下面还有。 */
const LIST_HEIGHT = 189;

/** 展开后有一截在外面时滚进来，不用再自己找。 */
function useReveal(open: boolean) {
  const target = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    const el = target.current;
    if (!open || !el) return;
    let active = true;
    const container = el.querySelector(".mo-collapse") ?? el.closest(".mo-swap");
    const moving = container?.getAnimations() ?? [];
    void Promise.allSettled(moving.map((animation) => animation.finished)).then(() => {
      if (active && !el.closest("[inert]")) {
        el.scrollIntoView({ block: "nearest", behavior: reduced ? "instant" : "smooth" });
      }
    });
    return () => { active = false; };
  }, [open, reduced]);
  return target;
}

/** 自己勾支持哪几档。一个都不勾就是还不知道；「都不支持」和三档互斥。 */
function LevelPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Levels;
  onChange: (levels: Levels) => void;
}) {
  const chip = (key: string, name: string, on: boolean, next: Levels) => (
    <button
      key={key}
      type="button"
      aria-pressed={on}
      onClick={() => onChange(next)}
      className={`relative h-[34px] rounded-[17px] px-[13px] text-[14px] leading-none after:absolute after:-inset-x-[3px] after:-inset-y-[5px] ${
        on
          ? "bg-[color-mix(in_srgb,var(--ac)_62%,#4a5a66)] font-bold text-white"
          : "bg-[#eef1f4] font-medium text-[var(--nx-ink-2)]"
      }`}
    >
      {name}
    </button>
  );
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-[8px]">
      {THINKING.map(({ key, name }) => {
        const on = value?.includes(key) ?? false;
        const rest = THINKING.map((t) => t.key).filter((k) =>
          k === key ? !on : value?.includes(k),
        );
        return chip(key, name, on, rest.length ? rest : null);
      })}
      {chip("none", "都不支持", value?.length === 0, value?.length === 0 ? null : [])}
    </div>
  );
}

function ModelRow({
  model,
  gone,
  probing,
  open,
  onOpen,
  onChange,
  onRemove,
}: {
  model: ModelOption;
  /** 最近一次获取里没有它 */
  gone: boolean;
  /** 正在试探它的强度 */
  probing: boolean;
  open: boolean;
  onOpen: () => void;
  onChange: (model: ModelOption) => void;
  onRemove: () => void;
}) {
  // 从服务读到的强度照着显示，不给改；不知道的和自己设过的才能点开设
  const unknown = model.thinking_levels === null;
  const checking = probing && unknown;
  const editable = !checking && (unknown || model.levels_by_user || model.manual);
  const row = useReveal(editable && open);
  const useless = model.tools_ok === false;
  const text = (
    <>
      <span className="nx-num w-full truncate text-[15px] leading-[1.2] font-semibold">
        {model.name}
      </span>
      <span className="flex items-center gap-[4px] text-[12px] leading-[1.2] text-[var(--nx-ink-3)]">
        {checking ? "正在检测" : !(useless && unknown) && levelsText(model.thinking_levels)}
        {useless && (
          <span className="text-[var(--nx-late)]">{!unknown && "· "}助手可能用不了</span>
        )}
        {editable && (
          <span className="flex origin-left scale-[0.68]">
            <Edit />
          </span>
        )}
        {gone && <span className="-ml-[4px] text-[var(--nx-late)]"> · 这次没有读到</span>}
      </span>
    </>
  );
  const textLook = "flex h-full min-w-0 flex-1 flex-col justify-center gap-[4px] text-left";
  return (
    <div ref={row} role="listitem" className="flex flex-none scroll-mb-[34px] flex-col">
      <div className="box-border flex h-[54px] items-center gap-[6px] pr-[6px] pl-[18px]">
        {editable ? (
          <button
            type="button"
            data-press="row"
            aria-expanded={open}
            aria-label={`${model.name}，${levelsText(model.thinking_levels)}，设置强度`}
            onClick={onOpen}
            className={`${textLook} -outline-offset-2!`}
          >
            {text}
          </button>
        ) : (
          <span className={textLook}>{text}</span>
        )}
        <button
          type="button"
          data-press="icon"
          aria-label={`移除 ${model.name}`}
          onClick={(e) => {
            // 这一行马上就没了，焦点先交给列表，免得掉到页面外面
            e.currentTarget.closest<HTMLElement>("[role=list]")?.focus({ preventScroll: true });
            onRemove();
          }}
          className="flex size-[44px] flex-none items-center justify-center text-[var(--nx-ink-3)]"
        >
          <span className="flex size-[26px] items-center justify-center rounded-full bg-[#eef1f4]">
            <Close size={16} strokeWidth={2.2} />
          </span>
        </button>
      </div>
      <Collapse open={editable && open} innerClassName="px-[18px] pt-[2px] pb-[12px]">
        <LevelPicker
          label={`${model.name} 支持的强度`}
          value={model.thinking_levels}
          onChange={(levels) => onChange(withLevels(model, levels))}
        />
      </Collapse>
    </div>
  );
}

/** 面板里的模型清单：限高滚动，能移除、能手动加、能给强度未知的设档位。 */
export default function ModelsCard({
  models,
  missing,
  probing,
  fetchButton,
  status,
  empty,
  startOpen,
  manual,
  manualName,
  onChange,
  onManual,
  onAdd,
}: {
  models: ModelOption[];
  /** 最近一次获取里没有的那些 id */
  missing: Set<string>;
  /** 正在试探强度的那些 id */
  probing: string[];
  /** 标题右边的「获取可用模型」 */
  fetchButton: ReactNode;
  /** 获取没成功时标题下面的一句 */
  status: ReactNode;
  /** 清单为空时写什么 */
  empty: ReactNode;
  /** 打开面板时直接展开哪个模型的档位 */
  startOpen: string | null;
  manual: ManualDraft | null;
  /** 正在填的模型名检查得怎么样 */
  manualName: Checked;
  onChange: (models: ModelOption[]) => void;
  onManual: (draft: ManualDraft | null) => void;
  onAdd: () => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const [added, setAdded] = useState(0);
  const typed = !!manual?.name.trim();
  const form = useReveal(manual !== null);

  const add = () => {
    if (!manualName.ok) return;
    focusSheet(form.current);
    onAdd();
    setAdded((n) => n + 1);
  };

  return (
    <FieldCard>
      <div className="box-border flex min-h-[52px] flex-none items-center gap-[8px] pt-[2px] pr-[12px] pl-[18px]">
        <h3 className="m-0 text-[16px] leading-[1.2] font-semibold">模型</h3>
        <span className="nx-num flex-1 text-[13px] leading-[1.2] text-[var(--nx-ink-3)]">
          {models.length > 0 && `${models.length} 个`}
        </span>
        {fetchButton}
      </div>
      {status}
      <Collapse open={models.length === 0}>
        <p className="m-0 px-[18px] pb-[14px] text-[14px] leading-[1.5] text-[var(--nx-ink-3)]">
          {empty}
        </p>
      </Collapse>
      <Collapse open={models.length > 0}>
        <FieldLine />
      </Collapse>
      <ScrollBox label="保留的模型" height={LIST_HEIGHT} showLast={added}>
        <FlipList moveDelay={DURATION.instant}>
          {models.map((m, i) => (
            <div key={m.id}>
              {i > 0 && <FieldLine />}
              <ModelRow
                model={m}
                gone={missing.has(m.id)}
                probing={probing.includes(m.id)}
                open={open === m.id}
                onOpen={() => setOpen(open === m.id ? null : m.id)}
                onChange={(next) => onChange(models.map((x) => (x.id === m.id ? next : x)))}
                onRemove={() => onChange(models.filter((x) => x.id !== m.id))}
              />
            </div>
          ))}
        </FlipList>
      </ScrollBox>

      <FieldLine />
      <SwapView
        swapKey={manual ? "manual" : "button"}
        axis="y"
        direction={0}
        className="flex-col"
        style={{ display: "flex" }}
      >
        {manual ? (
          <div ref={form} className="flex scroll-mb-[16px] flex-col gap-[10px] px-[18px] pt-[12px] pb-[14px]">
            <label className="flex flex-col gap-[4px]">
              <span className="text-[13px] leading-[1.2] font-semibold text-[var(--nx-ink-3)]">
                模型名
              </span>
              <input
                type="text"
                autoFocus
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={200}
                placeholder="和服务文档里写的一样"
                value={manual.name}
                onChange={(e) => onManual({ ...manual, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) add();
                }}
                className={INPUT}
              />
            </label>
            <span className="mt-[2px] text-[13px] leading-[1.2] text-[var(--nx-ink-3)]">
              支持的思考强度，不清楚就不选
            </span>
            <LevelPicker
              label="支持的思考强度"
              value={manual.levels}
              onChange={(levels) => onManual({ ...manual, levels })}
            />
            <div className="mt-[2px] flex items-center gap-[8px]">
              <span role="status" className="flex-1 text-[13px] leading-[1.4] text-[var(--nx-late)]">
                <Presence as="span" open={typed && !manualName.ok}>
                  {!manualName.ok && manualName.error}
                </Presence>
              </span>
              <SmallButton onClick={() => {
                focusSheet(form.current);
                onManual(null);
              }}>
                取消
              </SmallButton>
              <SmallButton disabled={!manualName.ok} onClick={add}>
                添加
              </SmallButton>
            </div>
          </div>
        ) : (
          <button
            type="button"
            data-press="row"
            onClick={() => onManual({ name: "", levels: null })}
            className="flex h-[48px] flex-none items-center justify-center gap-[6px] text-[15px] font-semibold text-[var(--aci)] -outline-offset-4!"
          >
            <Plus />
            手动添加模型
          </button>
        )}
      </SwapView>
    </FieldCard>
  );
}
