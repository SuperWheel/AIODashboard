import type { DraftItem } from "./client";
import {
  committedTitle,
  draftCounts,
  formatDateTime,
  formatDuration,
  formatWhen,
  pageName,
  pickedItems,
} from "./format";
import { Icon } from "./icons";
import type { DraftState } from "./state";

interface DraftCardProps {
  state: DraftState;
  now: Date;
  /** 已写入的结果还能不能撤销 */
  undoable?: boolean;
  onToggle(item_id: string): void;
  onRevise(): void;
  onConfirm(): void;
  onUndo(): void;
}

const smallLabel = "text-[12px] leading-none font-semibold tracking-[1.5px] text-[#646B78]";

function Endpoint({ label, value }: { label: "开始" | "结束"; value: string }) {
  return (
    <span className={`flex min-w-0 flex-1 flex-col gap-[5px] ${label === "开始" ? "items-start" : "items-end text-right"}`}>
      <span className={smallLabel}>{label}</span>
      <span className="as-num text-[16px] leading-[1.3] font-bold">{value}</span>
    </span>
  );
}

function ItemRow({
  item,
  now,
  checked,
  disabled,
  onToggle,
}: {
  item: DraftItem;
  now: Date;
  checked: boolean;
  disabled: boolean;
  onToggle(item_id: string): void;
}) {
  const detail = item.kind === "event"
    ? formatDuration(item.start, item.end)
    : item.when && formatWhen(item.when, now);
  const dim = checked ? "" : "opacity-45";
  const action = item.op === "update" ? "修改" : "加入";

  return (
    <div>
      <div className="flex min-h-[48px] items-center gap-[10px]">
        <button
          type="button"
          aria-label={`${checked ? "不" : ""}${action}${item.title}`}
          aria-pressed={checked}
          disabled={disabled}
          onClick={() => onToggle(item.item_id)}
          className="-mx-[11px] flex size-[44px] flex-none items-center justify-center border-0 bg-transparent p-0"
        >
          <span
            className={`flex size-[22px] items-center justify-center rounded-[7px] ${
              checked ? "bg-[var(--as-ac)] text-white" : "border-[1.5px] border-[#B4BAC6]"
            }`}
          >
            {checked && <Icon name="check" size={13} weight={3.2} />}
          </span>
        </button>
        <div className={`flex min-w-0 flex-1 items-center gap-[10px] ${dim}`}>
          <span className="min-w-0 flex-1 truncate text-[16px] leading-[1.35] font-medium">{item.title}</span>
          {detail && <span className="as-num flex-none text-[14px] leading-[1.3] font-semibold">{detail}</span>}
        </div>
      </div>
      {item.kind === "event" && (
        <div className={`flex items-center gap-[12px] border-t border-[#141821]/7 pt-[10px] pb-[12px] ${dim}`}>
          <Endpoint label="开始" value={formatDateTime(item.start, now)} />
          <span aria-hidden="true" className="-translate-y-[2px] flex-none text-[#646B78]">
            <Icon name="arrow" size={16} weight={1.8} />
          </span>
          <Endpoint label="结束" value={formatDateTime(item.end, now)} />
        </div>
      )}
    </div>
  );
}

function SummaryCard({
  label,
  icon,
  title,
  subtitle,
  action,
  disabled,
  onClick,
}: {
  label: string;
  icon: "arrow" | "check";
  title: string;
  subtitle: string;
  action?: "打开" | "撤销";
  disabled: boolean;
  onClick(): void;
}) {
  return (
    <section
      aria-label={label}
      className="as-soft-glass flex flex-none items-center gap-[12px] rounded-[22px] py-[14px] pr-[8px] pl-[16px]"
    >
      <span
        aria-hidden="true"
        className="flex size-[28px] flex-none items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--as-ac)_14%,#fff)] text-[var(--as-aci)]"
      >
        <Icon name={icon} size={15} weight={2.8} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="truncate text-[16px] leading-[1.35] font-semibold">{title}</span>
        <span className="truncate text-[13px] leading-[1.3] text-[#646B78]">{subtitle}</span>
      </div>
      {action && (
        <button
          type="button"
          disabled={disabled}
          onClick={onClick}
          className="h-[44px] flex-none border-0 bg-transparent px-[12px] text-[15px] font-semibold text-[var(--as-aci)]"
        >
          {action}
        </button>
      )}
    </section>
  );
}

export function DraftCard({ state, now, undoable = true, onToggle, onRevise, onConfirm, onUndo }: DraftCardProps) {
  const { draft, phase, failed } = state;
  const committing = phase === "committing";
  const committed = phase === "committed" || phase === "undoing";

  if (draft.kind === "navigate") {
    return (
      <SummaryCard
        label={committed ? "已打开的页面" : "等你确认的页面"}
        icon={committed ? "check" : "arrow"}
        title={pageName(draft.page)}
        subtitle={committed ? "已打开" : "打开这个页面"}
        action={committed ? undefined : "打开"}
        disabled={committing}
        onClick={onConfirm}
      />
    );
  }

  const selected = pickedItems(state);
  if (committed) {
    return (
      <SummaryCard
        label="已经加入的内容"
        icon="check"
        title={committedTitle(selected)}
        subtitle={failed ? "没撤销成功，再试一次" : selected.map((item) => item.title).join(" · ")}
        action={undoable ? "撤销" : undefined}
        disabled={phase === "undoing"}
        onClick={onUndo}
      />
    );
  }

  const updatesOnly = selected.length > 0 && selected.every((item) => item.op === "update");
  return (
    <section
      aria-label="等你确认的内容"
      className="as-soft-glass flex flex-none flex-col gap-[10px] rounded-[26px] px-[14px] pt-[16px] pb-[14px]"
    >
      <h3 className="m-0 px-[4px] pb-[2px] text-[19px] leading-[1.25] font-bold">等你确认</h3>
      {(["todo", "event"] as const).map((kind) => {
        const items = draft.items.filter((item) => item.kind === kind);
        if (!items.length) return null;
        return (
          <div key={kind} className="as-panel flex flex-col rounded-[16px] px-[14px]">
            <div className={`flex h-[34px] box-content items-center border-b border-[#141821]/7 ${smallLabel}`}>
              {kind === "todo" ? "待办" : "日程"}
            </div>
            <div className={kind === "event" ? "divide-y divide-[#141821]/7" : ""}>
              {items.map((item) => (
                <ItemRow
                  key={item.item_id}
                  item={item}
                  now={now}
                  checked={selected.includes(item)}
                  disabled={committing}
                  onToggle={onToggle}
                />
              ))}
            </div>
          </div>
        );
      })}
      <div className="mt-[2px] flex items-baseline justify-between border-t border-dashed border-[#141821]/16 px-[4px] pt-[12px]">
        <span className="flex-none text-[17px] leading-[1.3] font-bold">
          共 <span className="as-num">{selected.length}</span> 项
        </span>
        <span className="text-[14px] leading-[1.3] text-[#4A5262]">{draftCounts(selected)}</span>
      </div>
      {failed && <p role="alert" className="px-[4px] text-[13px] text-[#B23A22]">没写进去，再试一次</p>}
      <div className="flex gap-[10px] pt-[4px]">
        <button
          type="button"
          disabled={committing}
          onClick={onRevise}
          className="as-btn-secondary h-[48px] flex-1 rounded-[14px] p-0 text-[16px] font-semibold"
        >
          再改改
        </button>
        <button
          type="button"
          disabled={committing || !selected.length}
          onClick={onConfirm}
          className={`as-btn-primary h-[48px] flex-[1.25] rounded-[14px] border-0 p-0 text-[16px] font-bold ${selected.length ? "" : "opacity-45"}`}
        >
          {committing ? "正在加入…" : updatesOnly ? "确认修改" : "确认加入"}
        </button>
      </div>
    </section>
  );
}
