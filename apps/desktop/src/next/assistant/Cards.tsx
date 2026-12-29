import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { CheckDraw, FoldTall, Presence, SwapView } from "../motion";
import type { BlockedDraft, CardField, CardItem, CardTag, ItemsDraft, LinkDraft, ResultCard } from "./client";
import {
  committedTitle,
  confirmLabel,
  draftCounts,
  fieldLine,
  isColor,
  isNamedKind,
  itemBefore,
  itemExtras,
  itemName,
  itemPicks,
  itemRange,
  itemTime,
  linkLabel,
  pickedItems,
  readable,
  tagOf,
} from "./format";
import { groupTitle } from "./groupResults";
import { Icon } from "./icons";
import type { DraftState } from "./state";

/*
 * 五种卡片：清单卡、单项卡、跳转卡、结果卡、代办不了卡。
 * 只按后端给的字段和文字来画，新功能不用在这里加卡片。
 */
const GLASS = "as-soft-glass rounded-[26px]";
const LINE = "border-[#141821]/7";
const SMALL = "text-[12px] leading-none font-semibold tracking-[1.5px] text-[#646B78]";

/** 卡片右上角的「去看看 >」 */
function CornerLink({ children, onClick }: { children: ReactNode; onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="-my-[10px] -mr-[6px] inline-flex h-[44px] flex-none items-center gap-[2px] border-0 bg-transparent px-[6px] text-[14px] font-semibold text-[var(--as-aci)]"
    >
      {children}
      <Icon name="chevron" size={18} weight={2.2} />
    </button>
  );
}

function Heading({ children, link }: { children: ReactNode; link?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-[8px] px-[4px] pb-[2px]">
      <h3 className="m-0 text-[19px] leading-[1.25] font-bold">{children}</h3>
      {link}
    </div>
  );
}

const PANEL = "as-panel flex flex-col rounded-[16px] px-[14px]";

function Panel({ children }: { children: ReactNode }) {
  return <div className={PANEL}>{children}</div>;
}

function Endpoint({ label, value }: { label: "开始" | "结束"; value: string }) {
  return (
    <span className={`flex min-w-0 flex-1 flex-col gap-[5px] ${label === "开始" ? "items-start" : "items-end text-right"}`}>
      <span className={SMALL}>{label}</span>
      <span className="as-num text-[16px] leading-[1.3] font-bold">{value}</span>
    </span>
  );
}

function Range({ range, className }: { range: { start: string; end: string }; className: string }) {
  return (
    <div className={`flex items-center gap-[12px] ${className}`}>
      <Endpoint label="开始" value={range.start} />
      <span aria-hidden="true" className="flex-none text-[#646B78]">
        <Icon name="arrow" size={16} weight={1.8} />
      </span>
      <Endpoint label="结束" value={range.end} />
    </div>
  );
}

function Chip({ tone, children }: { tone: "tag" | "verb"; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] flex-none items-center rounded-[11px] px-[8px] text-[12px] leading-none font-semibold ${
        tone === "tag"
          ? "bg-[color-mix(in_srgb,var(--as-ac)_12%,#fff)] text-[var(--as-aci)]"
          : "bg-[#141821]/6 text-[#4A5262]"
      }`}
    >
      {children}
    </span>
  );
}

/** 样子和待办卡片上的标签一致，见 home/TaskChips */
function TagPill({ tag }: { tag: CardTag }) {
  return (
    <span
      className="inline-flex h-[22px] max-w-full min-w-0 items-center gap-[5px] rounded-[11px] pr-[8px] pl-[7px] text-[12px] leading-none font-semibold text-[#4A5262]"
      style={{ background: `color-mix(in srgb, ${tag.color} 10%, #fff)` }}
    >
      <span aria-hidden="true" className="size-[6px] flex-none rounded-full" style={{ background: tag.color }} />
      <span className="truncate leading-[1.3]">{tag.name}</span>
    </span>
  );
}

/** 标题下面的标签。换标签、去掉标签时写「改前 → 改后」。 */
function TagLine({ field, className }: { field: CardField; className: string }) {
  const [before, after] = [tagOf(field.before), tagOf(field.value)];
  return (
    <div className={`-mt-[4px] flex flex-wrap items-center gap-[6px] pb-[11px] pl-[33px] text-[12px] leading-[1.3] text-[#646B78] ${className}`}>
      {before && (
        <>
          <TagPill tag={before} />
          <span aria-label="改成" className="flex-none"><Icon name="arrow" size={13} weight={1.8} /></span>
        </>
      )}
      {after ? <TagPill tag={after} /> : <span>{field.text}</span>}
      {after?.is_new && <span>新标签</span>}
    </div>
  );
}

function ItemRow({ item, now, first, checked, disabled, kept, onToggle }: {
  item: CardItem;
  now: Date;
  first: boolean;
  checked: boolean;
  disabled: boolean;
  /** 撤销时没能还原的原因 */
  kept?: string;
  onToggle(item_id: string): void;
}) {
  // 标题太长时先截断，点一下看全
  const [whole, setWhole] = useState(false);
  const range = itemRange(item, now);
  const time = range?.duration ?? itemTime(item, now);
  const before = itemBefore(item, now);
  const tag = item.fields.find((f) => f.type === "tag");
  const extras = itemExtras(item);
  const dim = `transition-opacity ${checked ? "" : "opacity-45"}`;
  const note = "-mt-[6px] flex gap-[6px] pb-[11px] pl-[33px] text-[13px] leading-[1.3] text-[#646B78]";

  return (
    <div data-fold-item className={first ? "" : `border-t ${LINE}`}>
      <div className="flex min-h-[48px] items-center gap-[10px]">
        <button
          type="button"
          role="checkbox"
          aria-label={`${item.verb}：${item.title}`}
          aria-checked={checked}
          disabled={disabled}
          onClick={() => onToggle(item.item_id)}
          className="-mx-[11px] flex size-[44px] flex-none items-center justify-center border-0 bg-transparent p-0"
        >
          <CheckDraw
            checked={checked}
            style={checked
              ? { backgroundColor: "var(--as-ac)", borderWidth: 1.5 }
              : { backgroundColor: "transparent", borderWidth: 1.5, borderColor: "#B4BAC6" }}
          />
        </button>
        <div className={`flex min-w-0 flex-1 items-center gap-[10px] ${whole ? "py-[12px]" : ""} ${dim}`}>
          <span className="flex min-w-0 flex-1 items-center gap-[8px]">
            <span
              data-title
              onClick={() => setWhole(!whole)}
              className={`min-w-0 text-[16px] leading-[1.35] font-medium ${whole ? "[overflow-wrap:anywhere]" : "truncate"}`}
            >
              {item.title}
            </span>
            {item.tag && <Chip tone="tag">{item.tag}</Chip>}
            {item.verb !== "新建" && <Chip tone="verb">{item.verb}</Chip>}
          </span>
          {time && <span className="as-num max-w-[55%] flex-none text-right text-[14px] leading-[1.3] font-semibold">{time}</span>}
        </div>
      </div>
      {tag && <TagLine field={tag} className={dim} />}
      {range && <Range range={range} className={`pt-[2px] pb-[12px] pl-[33px] ${dim}`} />}
      {before && (
        <div className={`${note} ${dim}`}>
          <span className="flex-none">原来</span>
          <span className="as-num min-w-0 [overflow-wrap:anywhere]">{before}</span>
        </div>
      )}
      {extras.length > 0 && (
        <div className={`${note} flex-wrap gap-x-[14px] ${dim}`}>
          {extras.map((f) => (
            <span key={f.key} className="flex max-w-full min-w-0 items-center gap-[6px]">
              <span className="flex-none">{f.label}</span>
              <Swatch value={f.value} />
              <span className={`min-w-0 text-[#141821] ${whole ? "[overflow-wrap:anywhere]" : "truncate"}`}>{f.text}</span>
            </span>
          ))}
        </div>
      )}
      {itemPicks(item).map((f) => (
        <div key={f.key} className={`${note} items-center ${dim}`}>
          <span className="flex-none">{f.label}</span>
          <Swatch value={f.before} />
          <span className="min-w-0 [overflow-wrap:anywhere]">{f.before_text}</span>
          <span aria-label="改成" className="flex-none"><Icon name="arrow" size={13} weight={1.8} /></span>
          <Swatch value={f.value} />
          <span className="min-w-0 font-semibold text-[#141821] [overflow-wrap:anywhere]">{f.text}</span>
        </div>
      ))}
      {kept && <p className={`m-0 ${note}`}>没有撤销：{kept}</p>}
    </div>
  );
}

function ListBody({ draft, selected, state, now, disabled, onToggle }: {
  draft: ItemsDraft;
  selected: CardItem[];
  state: DraftState;
  now: Date;
  disabled: boolean;
  onToggle(item_id: string): void;
}) {
  const objects = [...new Set(draft.items.map((item) => item.object))];
  return (
    <div className="flex flex-col gap-[10px]">
      {objects.map((object) => (
        <Panel key={object}>
          <div className={`box-content flex h-[34px] items-center border-b ${LINE} ${SMALL}`}>{object}</div>
          {draft.items.filter((item) => item.object === object).map((item, i) => (
            <ItemRow
              key={item.item_id}
              item={item}
              now={now}
              first={i === 0}
              checked={selected.includes(item)}
              disabled={disabled || draft.settled_item_ids.includes(item.item_id)}
              kept={state.kept?.find((k) => k.item_id === item.item_id)?.reason}
              onToggle={onToggle}
            />
          ))}
        </Panel>
      ))}
    </div>
  );
}

/** 清单下面的合计。不跟着折叠，没展开也看得到一共要写几项 */
function Total({ selected }: { selected: CardItem[] }) {
  return (
    <div className="mt-[2px] flex items-baseline justify-between border-t border-dashed border-[#141821]/16 px-[4px] pt-[12px]">
      <span className="flex-none text-[17px] leading-[1.3] font-bold">
        共 <span className="as-num">{selected.length}</span> 项
      </span>
      <span className="text-[14px] leading-[1.3] text-[#4A5262]">{draftCounts(selected)}</span>
    </div>
  );
}

function Swatch({ value }: { value: unknown }) {
  const color = tagOf(value)?.color ?? value;
  return isColor(color) ? (
    <span aria-hidden="true" className="size-[12px] flex-none rounded-full" style={{ background: color }} />
  ) : null;
}

/** 逐行列出字段：新建时左名右值；有改动的，名字在上，下面「改前 → 改后」。 */
function FieldsBody({ items, now }: { items: CardItem[]; now: Date }) {
  const fields = items.flatMap((item) => item.fields.filter((f) => !isNamedKind(f, item)).map((field) => ({
    field, id: `${item.item_id}.${field.key}`, range: field.type === "schedule" ? itemRange(item, now) : null,
  })));
  // 改一条、完成一条时，字段里只有改动，要写明是哪一条
  const [only] = items;
  if (items.length === 1 && only.object !== "设置" && !only.fields.some((f) => f.text === only.title)) {
    fields.unshift({
      field: { key: "", label: only.object, type: "text", value: null, text: only.title, before: null, before_text: null },
      id: only.item_id,
      range: null,
    });
  }
  return (
    <Panel>
      {fields.map(({ field, id, range }, i) => {
        const line = i === 0 ? "" : `border-t ${LINE}`;
        const written = fieldLine(field, now);
        const label = <span className="flex-none text-[15px] leading-[1.3] text-[#4A5262]">{written.label}</span>;
        return field.before_text ? (
          <div key={id} data-fold-item className={`flex flex-col gap-[7px] pt-[12px] pb-[13px] ${line}`}>
            {label}
            <span className="flex min-h-[23px] flex-wrap items-center gap-x-[10px] gap-y-[4px] text-[16px] leading-[1.3]">
              <span className="as-num flex min-w-0 items-center gap-[8px] text-[#646B78] [overflow-wrap:anywhere]">
                <Swatch value={field.before} />
                {written.before}
              </span>
              <span aria-label="改成" className="flex-none text-[#646B78]">
                <Icon name="arrow" size={16} weight={1.8} />
              </span>
              <span className="as-num flex min-w-0 items-center gap-[8px] font-bold [overflow-wrap:anywhere]">
                <Swatch value={field.value} />
                {written.text}
              </span>
            </span>
          </div>
        ) : (
          <div key={id} data-fold-item className={line}>
            <div className={`flex items-center justify-between gap-[12px] py-[8px] ${i === 0 ? "min-h-[46px]" : "min-h-[47px]"}`}>
              {label}
              <span className="as-num flex min-w-0 items-center gap-[8px] text-right text-[16px] leading-[1.3] font-semibold [overflow-wrap:anywhere]">
                <Swatch value={field.value} />
                {range?.duration ?? written.text}
              </span>
            </div>
            {range && <Range range={range} className="pt-[2px] pb-[13px]" />}
          </div>
        );
      })}
    </Panel>
  );
}

interface ItemsCardProps {
  state: DraftState;
  now: Date;
  /** 已写入的结果还能不能撤销 */
  undoable?: boolean;
  onToggle(item_id: string): void;
  onRevise(): void;
  onConfirm(): void;
  onUndo(): void;
  onFollow(url: string): void;
}

/** 清单卡和单项卡。写入之后收成一行「已加入 …」。清单超过半屏时折叠，合计和按钮一直看得到。 */
export function ItemsCard({ state, now, undoable = true, onToggle, onRevise, onConfirm, onUndo, onFollow }: ItemsCardProps) {
  const { phase, failed, kept } = state;
  const [expanded, setExpanded] = useState(false);
  const draft = state.draft as ItemsDraft;
  const selected = pickedItems(state);
  const committed = phase === "committed" || phase === "undoing";
  if (committed) {
    // 全部没能还原时条目都不能再勾选，摘要仍要写当初加入的
    const written = selected.length > 0 ? selected : draft.items.filter((item) => !state.excluded.includes(item.item_id));
    return (
      <SwapView
        swapKey="done" axis="y" direction={0}
        role="group" aria-label="已经写入的内容" data-press-scope="on"
        className="as-soft-glass rounded-[22px]"
      >
        <div className="flex items-center gap-[12px] py-[14px] pr-[8px] pl-[16px]">
          <Badge><Icon name="check" size={15} weight={2.8} /></Badge>
          <Lines
            title={committedTitle(written)}
            detail={kept ? kept.map((k) => `「${k.title}」没有撤销：${k.reason}`).join("；")
              : failed ?? written.map(itemName).join(" · ")}
            wrap={kept || failed ? "all" : "title"}
          />
          {undoable && state.commit && (
            <button
              type="button"
              disabled={phase === "undoing"}
              onClick={onUndo}
              className="h-[44px] flex-none border-0 bg-transparent px-[12px] text-[15px] font-semibold text-[var(--as-aci)]"
            >
              撤销
            </button>
          )}
        </div>
      </SwapView>
    );
  }

  const committing = phase === "committing";
  const [first] = draft.items;
  const settings = draft.items.every((item) => item.object === "设置");
  // 有条目没能还原时要逐条说明，单项卡没有地方写，改用清单
  const single = (draft.template === "single" || settings) && draft.settled_item_ids.length === 0;
  const url = single && draft.items.find((item) => item.url)?.url;
  return (
    <SwapView
      swapKey="ask" axis="y" direction={0}
      role="group" aria-label="等你确认的内容" data-press-scope="on"
      className={GLASS}
    >
      <div className="flex flex-col gap-[10px] px-[14px] pt-[16px] pb-[14px]">
        <Heading
          link={url && (
            <CornerLink onClick={() => onFollow(url)}>{settings ? "打开设置" : first.verb === "新建" ? "打开面板" : "打开"}</CornerLink>
          )}
        >
          {single ? `${first.verb}${first.tag ?? first.object}` : "等你确认"}
        </Heading>
        <FoldTall expanded={expanded} onToggle={() => setExpanded(!expanded)}>
          {single ? (
            <FieldsBody items={draft.items} now={now} />
          ) : (
            <ListBody draft={draft} selected={selected} state={state} now={now} disabled={committing} onToggle={onToggle} />
          )}
        </FoldTall>
        {!single && <Total selected={selected} />}
        {single && settings && (
          <p className="m-0 px-[4px] text-[13px] leading-[1.45] text-[#646B78]">
            {draft.items.some(asksDark) ? "深色还没做好，先记下你的选择。" : "确认后马上生效，可以撤销。"}
          </p>
        )}
        {failed && <p role="alert" className="m-0 px-[4px] text-[13px] leading-[1.45] text-[#B23A22]">{failed}</p>}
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
            {committing ? "正在保存…" : confirmLabel(selected, single)}
          </button>
        </div>
      </div>
    </SwapView>
  );
}

function Badge({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-[28px] flex-none items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--as-ac)_14%,#fff)] text-[var(--as-aci)]"
    >
      {children}
    </span>
  );
}

function Lines({ title, detail, wrap }: { title: string; detail?: string | null; wrap?: "title" | "all" }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
      <span className={`text-[16px] leading-[1.35] font-semibold ${wrap ? "[overflow-wrap:anywhere]" : "truncate"}`}>{title}</span>
      {detail && (
        <span className={`as-num text-[13px] leading-[1.3] text-[#646B78] ${wrap === "all" ? "[overflow-wrap:anywhere]" : "truncate"}`}>
          {detail}
        </span>
      )}
    </div>
  );
}

/** 跳转卡：只带路，不改数据。 */
export function JumpCard({ draft, now, onFollow }: { draft: LinkDraft; now: Date; onFollow(url: string): void }) {
  const fills = draft.url.startsWith("aiolist://new/");
  return (
    <section
      aria-label={`前往${draft.label}`}
      data-press-scope="on"
      className="as-soft-glass flex items-center gap-[12px] rounded-[22px] py-[14px] pr-[14px] pl-[16px]"
    >
      <Badge><Icon name="upRight" size={18} weight={2.4} /></Badge>
      <Lines title={linkLabel(draft, now)} detail={(draft.detail && readable(draft.detail, now)) || (fills ? "打开面板 · 填好后由你保存" : null)} />
      <button
        type="button"
        onClick={() => onFollow(draft.url)}
        className="as-btn-primary h-[40px] flex-none rounded-[20px] border-0 px-[18px] text-[15px] font-bold"
      >
        前往
      </button>
    </section>
  );
}

/** 代办不了卡：说明原因，带用户去能自己做的地方。 */
export function BlockedCard({ draft, onFollow }: { draft: BlockedDraft; onFollow(url: string): void }) {
  return (
    <section
      aria-label="需要你自己操作"
      data-press-scope="on"
      className={`${GLASS} flex flex-col gap-[14px] px-[14px] pt-[16px] pb-[14px]`}
    >
      <div className="flex items-start gap-[12px] px-[4px]">
        <span aria-hidden="true" className="flex size-[32px] flex-none items-center justify-center rounded-full bg-[#141821]/6 text-[#4A5262]">
          <Icon name="lock" size={17} weight={2.2} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-[5px]">
          <h3 className="m-0 text-[17px] leading-[1.3] font-bold">{draft.title ?? "这件事要你自己来"}</h3>
          <p className="m-0 text-[14px] leading-[1.5] text-[#4A5262]">{draft.reason}</p>
        </div>
      </div>
      <div className="flex pt-[2px]">
        <button
          type="button"
          onClick={() => onFollow(draft.url)}
          className="as-btn-secondary flex h-[48px] min-w-0 flex-1 items-center justify-center gap-[2px] rounded-[14px] px-[12px] text-[16px] font-semibold"
        >
          <span className="truncate">带我去 · {draft.label}</span>
          <Icon name="chevron" size={18} weight={2.2} />
        </button>
      </div>
    </section>
  );
}

function ResultRow({ row, now, first, counted, onFollow }: {
  row: ResultCard["rows"][number];
  now: Date;
  first: boolean;
  /** 折叠时按行数写还藏着几条 */
  counted: boolean;
  onFollow(url: string): void;
}) {
  const { title, text, url } = row;
  const className = `flex min-h-[48px] w-full items-center gap-[10px] p-0 text-left ${first ? "" : `border-t ${LINE}`}`;
  const content = (
    <>
      <span className="min-w-0 flex-1 truncate text-[16px] leading-[1.35] font-medium">{title}</span>
      {text && <span className="as-num flex-none text-[14px] leading-[1.3] font-semibold">{readable(text, now)}</span>}
    </>
  );
  const item = counted || undefined;
  if (!url) return <div data-fold-item={item} className={className}>{content}</div>;
  return (
    <button type="button" data-press="row" data-fold-item={item} onClick={() => onFollow(url)} className={`bg-transparent ${className}`}>
      {content}
      <span aria-hidden="true" className="-mr-[4px] flex flex-none text-[#8A909C]">
        <Icon name="chevron" size={18} weight={2.2} />
      </span>
    </button>
  );
}

const asksDark = (item: CardItem) => item.fields.some((f) => f.key === "theme" && f.value !== "light");

/** 一条结果：标题、大数字和小数、各行。merged 是同一张卡里还有别的结果，这时各行不再垫灰底，免得卡片套卡片。 */
function ResultBody({ result, now, titled, merged, onFollow }: {
  result: ResultCard;
  now: Date;
  titled: boolean;
  merged: boolean;
  onFollow(url: string): void;
}) {
  const { headline, url } = result;
  const figures = headline ? result.rows.filter((row) => !row.url).slice(0, 3) : [];
  const rows = result.rows.filter((row) => !figures.includes(row));
  return (
    <>
      {(titled || !!headline || !!url) && <div className="flex min-h-[24px] items-center justify-between gap-[8px] px-[4px]">
        <span className="as-num min-w-0 text-[13px] leading-[1.3] font-semibold text-[#646B78] [overflow-wrap:anywhere]">{/^搜索/.test(result.title) ? result.title : readable(result.title, now)}</span>
        {url && <CornerLink onClick={() => onFollow(url)}>去看看</CornerLink>}
      </div>}
      {headline && (
        <div className="flex items-baseline gap-[6px] px-[4px]">
          <span className="as-num text-[40px] leading-none font-bold tracking-[-0.5px]">{headline.value}</span>
          <span className="text-[16px] leading-[1.3] font-semibold text-[#4A5262]">{headline.unit}</span>
        </div>
      )}
      {figures.length > 0 && (
        <div className="flex border-t border-dashed border-[#141821]/16 px-[4px] pt-[12px] pb-[2px]">
          {figures.map((row, i) => (
            <div key={i} className={`flex min-w-0 flex-1 flex-col gap-[5px] ${i === 0 ? "" : "border-l border-[#141821]/8 pl-[14px]"}`}>
              <span className={`truncate ${SMALL}`}>{row.title}</span>
              <span className="as-num text-[16px] leading-[1.3] font-bold">{row.text}</span>
            </div>
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <div className={merged ? "-my-[6px] flex flex-col px-[4px]" : PANEL}>
          {rows.map((row, i) => <ResultRow key={i} row={row} now={now} first={i === 0} counted={!merged} onFollow={onFollow} />)}
        </div>
      )}
      {!headline && rows.length === 0 && <p className="m-0 px-[4px] text-[15px] leading-[1.4] text-[#4A5262]">没有找到</p>}
      {result.more > 0 && (
        <p className="m-0 px-[4px] text-[13px] leading-[1.3] text-[#646B78]">还有 <span className="as-num">{result.more}</span> 条没列出来</p>
      )}
    </>
  );
}

/**
 * 结果卡。统计类有一个大数字，下面最多三个小数；搜索类每行一条，点了就去。
 * 同类的几条结果合在一张里，每条一段，超过半屏就折叠。后到的结果只有自己那一段浮现，整张卡不重播。
 */
export const ResultView = memo(function ResultView({ results, now, titled = true, onFollow }: {
  /** 同一组的结果，见 groupResults */
  results: ResultCard[];
  now: Date;
  /** 只有一张清单时，上面那句话已经说明是什么，不用再写标题 */
  titled?: boolean;
  onFollow(url: string): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
  }, []);
  const [first] = results;
  const merged = results.length > 1;
  const title = merged ? groupTitle(results) : first.title;
  const header = merged || titled || !!first.headline || !!first.url;
  return (
    <section
      aria-label={title}
      data-press-scope="on"
      className={`${GLASS} flex flex-col gap-[12px] ${header ? "p-[14px]" : "p-[12px]"}`}
    >
      {merged && <h3 className="as-num m-0 px-[4px] pt-[2px] text-[16px] leading-[1.35] font-semibold">{title}</h3>}
      <FoldTall expanded={expanded} onToggle={() => setExpanded(!expanded)}>
        {results.map((result, i) => (
          <Presence
            key={result.result_id}
            open
            appear={shown.current}
            preset="rise"
            data-fold-item={merged || undefined}
            className={`flex flex-col gap-[12px] ${i === 0 ? "" : `mt-[14px] border-t pt-[14px] ${LINE}`}`}
          >
            <ResultBody result={result} now={now} titled={merged || titled} merged={merged} onFollow={onFollow} />
          </Presence>
        ))}
      </FoldTall>
    </section>
  );
});
