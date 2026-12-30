import { useState, type ReactNode } from "react";
import { coverColor } from "../days/color";
import { KindIcon } from "../days/icons";
import { KIND_LABEL } from "../days/text";
import { localDay } from "../model/day";
import { currentTime } from "../model/clock";
import { CheckDraw } from "../motion";
import { AskDialog, Dialog, DialogButtons } from "../settings/Dialog";
import { RadioRow } from "../settings/model/choices";
import ScrollBox from "../settings/model/ScrollBox";
import { Drawer, DrawerPanel } from "../sheet/Drawer";
import { Card } from "../sheet/ui";
import type { Exporting, ExportStep, ExportView } from "./exporting";
import { calendarLabel } from "./events";
import { itemKey, type ExportItem, type ExportStatus, type FoundDay } from "./exportTypes";
import {
  accountText, cloudText, DAYS, EXPORT, fieldText, itemTime, itemTitle, keptText, noteText, skippedText, writeText,
} from "./exportText";
import type { SystemCalendar } from "./types";

/** 清单先露出几条，其余点「看全部」 */
const FIRST = 5;
const TEXT = "m-0 text-[14px] leading-[1.55] text-[var(--nx-ink-2)]";

type StepOf<K extends ExportStep["kind"]> = Extract<ExportStep, { kind: K }>;

/** 「写进系统日历」要用户决定的几步，各是一个抽屉或弹窗。 */
export function ExportSheets({ exporting, view }: { exporting: Exporting; view: ExportView }) {
  const { step, status, busy } = view;
  const is = <K extends ExportStep["kind"]>(kind: K) => (step?.kind === kind ? (step as StepOf<K>) : null);
  const [preview, calendar, close, deletes] = [is("preview"), is("calendar"), is("close"), is("deletes")];
  const [withdraw, days, daysClose] = [is("withdraw"), is("days"), is("daysClose")];
  const today = localDay(currentTime());
  const part = { exporting, busy, today };
  const drawer = (open: boolean, title: string, body: ReactNode) => (
    <Drawer open={open} title={title} onClose={exporting.cancel}>{body}</Drawer>
  );
  return (
    <>
      <CalendarChoice step={calendar} busy={busy} exporting={exporting} />
      {drawer(!!preview, EXPORT, preview && <Preview {...part} step={preview} />)}
      {drawer(is("missing") !== null, "系统日历里不见了", status && <Missing {...part} status={status} />)}
      {drawer(!!deletes, "等你确认删除", deletes && status && <Deletes {...part} status={status} step={deletes} />)}
      {drawer(is("conflicts") !== null, "两边都改过", status && <Conflicts {...part} status={status} />)}
      {drawer(is("notes") !== null, "有问题的", status && <Notes {...part} status={status} />)}
      {drawer(!!withdraw, "系统日历里的旧待办", withdraw && <Withdraw {...part} step={withdraw} />)}
      {drawer(!!days, DAYS, days && <Days {...part} step={days} />)}
      <AskDialog
        open={is("rewrite") !== null}
        title="重新写进系统日历"
        confirm="重新写入"
        onConfirm={() => void exporting.rewrite()}
        onClose={exporting.cancel}
      >
        会把 AIOlist 里今天及以后的日程和特殊日重新写一遍。如果系统日历只是暂时读不到，等它恢复后可能出现两份，建议先打开系统日历看一眼。
      </AskDialog>
      <Dialog open={!!close} title="不再写进系统日历" onClose={exporting.cancel}>
        {close && (
          <>
            {status?.paused === "dingtalk" ? (
              <p className="mx-[10px] mt-[6px] mb-[16px] text-[15px] leading-[1.6] text-[var(--nx-ink-2)]">
                以前写进钉钉日历的不会动，要删请到钉钉里删。
              </p>
            ) : (
              <div role="radiogroup" aria-label="已经写进去的怎么办" className="mb-[12px] flex flex-col">
                <RadioRow
                  group="export-close" checked={!close.clear} title="保留已经写进去的"
                  detail="系统日历里的不动，之后不再同步" onChoose={() => exporting.setClear(false)}
                />
                <RadioRow
                  group="export-close" checked={close.clear} title="清除已经写进去的"
                  detail="只删 AIOlist 写的，其他日程不动" onChoose={() => exporting.setClear(true)}
                />
              </div>
            )}
            <DialogButtons
              confirm="关闭" disabled={busy}
              onConfirm={() => void exporting.close()} onClose={exporting.cancel}
            />
          </>
        )}
      </Dialog>
      <Dialog open={!!daysClose} title="不再读入特殊日" onClose={exporting.cancel}>
        {daysClose && (
          <>
            <div role="radiogroup" aria-label="已经读入的怎么办" className="mb-[12px] flex flex-col">
              <RadioRow
                group="days-close" checked={!daysClose.remove} title="留着"
                detail="变成 AIOlist 自己的特殊日，系统日历里的不动" onChoose={() => exporting.setRemoveDays(false)}
              />
              <RadioRow
                group="days-close" checked={daysClose.remove} title="去掉读入的"
                detail="只从 AIOlist 里去掉，系统日历里的不动" onChoose={() => exporting.setRemoveDays(true)}
              />
            </div>
            <DialogButtons
              confirm="关闭" disabled={busy}
              onConfirm={() => void exporting.closeDays()} onClose={exporting.cancel}
            />
          </>
        )}
      </Dialog>
    </>
  );
}

function CalendarChoice({ step, busy, exporting }: {
  step: StepOf<"calendar"> | null;
  busy: boolean;
  exporting: Exporting;
}) {
  const empty = step?.choices.length === 0;
  return (
    <Dialog open={!!step} title={empty ? "没有能写入的日历" : "写到哪个日历"} onClose={exporting.cancel}>
      {step && (empty ? (
        <p className="mx-[10px] mt-[6px] mb-[12px] text-[15px] leading-[1.6] text-[var(--nx-ink-2)]">
          {step.blocked === "dingtalk"
            ? "手机的默认日历是钉钉的日历，不能写进去，手机上也没有其他能写入的日历。先在系统日历里添加一个账号，再回来打开。"
            : "手机上还没有能写入的日历账号，先在系统日历里添加一个，再回来打开。"}
        </p>
      ) : (
        <>
          <p className="mx-[10px] mt-0 mb-[6px] text-[13px] leading-[1.45] text-[var(--nx-ink-3)]">
            {step.blocked === "dingtalk"
              ? "手机的默认日历是钉钉的日历，不能写进去，请另选一个。之后不会自动换。"
              : "没认出手机的默认日历，选一个。之后不会自动换。"}
          </p>
          <ScrollBox label="能写入的日历" height={341} showLast={0}>
            {step.choices.map((calendar) => (
              <div key={calendar.id} role="listitem" className="flex">
                <RadioRow
                  group="export-calendar" checked={step.picked === calendar.id}
                  title={calendarLabel(calendar.name)} detail={accountText(calendar)}
                  onChoose={() => exporting.pickCalendar(calendar.id)}
                />
              </div>
            ))}
          </ScrollBox>
          <div className="h-[12px] flex-none" />
          <DialogButtons
            confirm="下一步" disabled={busy || !step.picked}
            onConfirm={() => void exporting.finishCalendar()} onClose={exporting.cancel}
          />
        </>
      ))}
    </Dialog>
  );
}

interface PartProps {
  exporting: Exporting;
  busy: boolean;
  today: string;
}

const LABEL = "m-0 px-[18px] pt-[14px] pb-[4px] text-[16px] leading-[1.35] font-semibold";

function ItemText({ title, sub }: { title: string; sub: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
      <span className="text-[15px] leading-[1.35] [overflow-wrap:anywhere]">{title}</span>
      <span className="nx-num text-[13px] leading-[1.35] text-[var(--nx-ink-3)] [overflow-wrap:anywhere]">{sub}</span>
    </span>
  );
}

function ItemList<T extends ExportItem>({ items, today, sub = (item) => itemTime(item, today) }: {
  items: T[];
  today: string;
  sub?: (item: T) => string;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, FIRST);
  return (
    <>
      <ul className="m-0 flex list-none flex-col p-0 px-[18px] pb-[8px]">
        {shown.map((item) => (
          <li key={itemKey(item)} className="flex min-h-[48px] items-center py-[5px]">
            <ItemText title={itemTitle(item)} sub={sub(item)} />
          </li>
        ))}
      </ul>
      {shown.length < items.length && (
        <button
          type="button" data-press="row" onClick={() => setAll(true)}
          className="-mt-[4px] min-h-[44px] px-[18px] text-left text-[14px] font-semibold text-[var(--aci)] -outline-offset-2!"
        >
          看全部 {items.length} 条
        </button>
      )}
    </>
  );
}

function CheckItem({ title, icon, checked, sub, onToggle }: {
  title: string;
  icon?: ReactNode;
  checked: boolean;
  sub: ReactNode;
  onToggle: () => void;
}) {
  return (
    <label
      data-press="row"
      className="box-border flex min-h-[56px] cursor-pointer items-center gap-[12px] px-[18px] py-[7px] has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-[var(--aci)]"
    >
      <input type="checkbox" checked={checked} onChange={onToggle} className="sr-only" />
      <CheckDraw checked={checked} />
      {icon}
      <ItemText title={title} sub={sub} />
    </label>
  );
}

function CalendarLine({ calendar }: { calendar: SystemCalendar }) {
  return (
    <div className="flex items-center gap-[12px] px-[18px] py-[12px]">
      <span aria-hidden="true" className="size-[10px] flex-none rounded-full" style={{ background: coverColor(calendar.color) }} />
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="text-[16px] leading-[1.35] font-semibold [overflow-wrap:anywhere]">写到「{calendarLabel(calendar.name)}」</span>
        <span className="text-[13px] leading-[1.4] text-[var(--nx-ink-3)] [overflow-wrap:anywhere]">
          {accountText(calendar)}<br />{cloudText(calendar)}
        </span>
      </span>
    </div>
  );
}

function Changed({ children }: { children: string }) {
  return <p role="alert" className="m-0 px-[18px] text-[14px] leading-[1.5] text-[var(--nx-late)]">{children}</p>;
}

function Preview({ exporting, busy, today, step }: PartProps & { step: StepOf<"preview"> }) {
  const { preview, included, changed } = step;
  const { calendar, write, duplicates, claims, remove } = preview;
  const total = write.length + included.length;
  const skipped = skippedText(preview);
  const extra = [
    claims > 0 && `有 ${claims} 条以前写过，接着用，不会再写一份。`,
    remove > 0 && `上次关闭后，你在 AIOlist 删了 ${remove} 条，系统日历里写出的那 ${remove} 条也会删掉。`,
    skipped && `${skipped}。`,
  ].filter(Boolean);
  return (
    <DrawerPanel
      footer={
        <DialogButtons
          confirm={total + claims + remove > 0 ? "确认写入" : "确认开启"} disabled={busy}
          onConfirm={() => void exporting.confirm()} onClose={exporting.cancel}
        />
      }
    >
      {changed && <Changed>刚才内容有变化，还没有写。请再看一遍新的清单。</Changed>}
      <Card>{calendar && <CalendarLine calendar={calendar} />}</Card>
      <Card>
        <p aria-live="polite" className={`${LABEL} nx-num ${write.length > 0 ? "" : "pb-[14px]"}`}>
          {writeText(preview, included.length)}
        </p>
        {write.length > 0 && <ItemList items={write} today={today} />}
      </Card>
      {duplicates.length > 0 && (
        <Card>
          <p className={LABEL}>可能重复 {duplicates.length} 条</p>
          <p className="m-0 px-[18px] pb-[4px] text-[13px] leading-[1.45] text-[var(--nx-ink-3)]">
            系统日历里已有同样的，默认不写。要写就勾上。
          </p>
          {duplicates.map(({ item }) => (
            <CheckItem
              key={itemKey(item)} title={itemTitle(item)} sub={itemTime(item, today)}
              checked={included.includes(itemKey(item))}
              onToggle={() => exporting.toggleDuplicate(itemKey(item))}
            />
          ))}
          <span aria-hidden="true" className="h-[6px]" />
        </Card>
      )}
      {extra.length > 0 && (
        <div className="flex flex-col gap-[4px] px-[18px]">
          {extra.map((text) => <p key={String(text)} className={`${TEXT} nx-num`}>{text}</p>)}
        </div>
      )}
    </DrawerPanel>
  );
}

/** 抽屉底部的二选一：左边删，右边留。都不选就点左上角的叉。 */
function DeleteOrKeep({ remove, keep, disabled, onRemove, onKeep }: {
  remove: string;
  keep: string;
  disabled: boolean;
  onRemove: () => void;
  onKeep: () => void;
}) {
  return (
    <div className="flex gap-[10px]">
      <button
        type="button" disabled={disabled} onClick={onRemove}
        className="h-[48px] flex-1 rounded-[24px] bg-white text-[16px] font-semibold text-[#c2412d] disabled:cursor-default disabled:opacity-45"
      >
        {remove}
      </button>
      <button
        type="button" disabled={disabled} onClick={onKeep}
        className="nx-btn-primary h-[48px] flex-[1.6] rounded-[24px] text-[16px] font-semibold disabled:cursor-default disabled:opacity-45"
      >
        {keep}
      </button>
    </div>
  );
}

function Missing({ exporting, busy, today, status }: PartProps & { status: ExportStatus }) {
  const { missing } = status;
  return (
    <DrawerPanel
      footer={
        <DeleteOrKeep
          remove="都删掉" keep="保留并重新写入" disabled={busy}
          onRemove={() => void exporting.decide("delete")} onKeep={() => void exporting.decide("rewrite")}
        />
      }
    >
      <p className={`${TEXT} px-[18px]`}>
        这 {missing.length} 条一次都从系统日历里不见了，AIOlist 里还在。是你删的就选「都删掉」，不是就选「保留并重新写入」。
      </p>
      <Card>
        <span aria-hidden="true" className="h-[6px]" />
        <ItemList items={missing} today={today} />
      </Card>
    </DrawerPanel>
  );
}

function Deletes({ exporting, busy, today, status, step }: PartProps & { status: ExportStatus; step: StepOf<"deletes"> }) {
  const picked = status.deletes.filter((item) => step.picked.includes(itemKey(item))).length;
  return (
    <DrawerPanel
      footer={
        <DeleteOrKeep
          remove={picked > 0 ? `删掉 ${picked} 条` : "删掉"} keep="保留原日程" disabled={busy || picked === 0}
          onRemove={() => void exporting.settleDeletes(false)} onKeep={() => void exporting.settleDeletes(true)}
        />
      }
    >
      <div className="flex flex-col gap-[4px] px-[18px]">
        <p className={TEXT}>AIOlist 里已经删了，系统日历里原来的日程还在。勾选后决定：</p>
        <p className={TEXT}>删掉：系统日历里也会删掉，找不回来，登了同一账号的其他设备也会删。</p>
        <p className={TEXT}>保留原日程：系统日历里的不动，以后两边各改各的，之后不再问。</p>
      </div>
      <Card>
        <span aria-hidden="true" className="h-[6px]" />
        {status.deletes.map((item) => (
          <CheckItem
            key={itemKey(item)} title={itemTitle(item)} sub={itemTime(item, today)}
            checked={step.picked.includes(itemKey(item))} onToggle={() => exporting.toggleDelete(itemKey(item))}
          />
        ))}
        <span aria-hidden="true" className="h-[6px]" />
      </Card>
    </DrawerPanel>
  );
}

function Conflicts({ exporting, busy, status }: PartProps & { status: ExportStatus }) {
  return (
    <DrawerPanel>
      <p className={`${TEXT} px-[18px]`}>
        两边改了同一处，现在用的是 AIOlist 的。系统日历那边的内容留 30 天，可以换回。
      </p>
      {status.conflicts.map(({ id, item, field, ours, system }) => (
        <Card key={id}>
          <p className={`${LABEL} [overflow-wrap:anywhere]`}>{itemTitle(item)}</p>
          <dl className="nx-num m-0 grid grid-cols-[auto_1fr] gap-x-[14px] gap-y-[6px] px-[18px] pt-[2px] pb-[4px] text-[14px] leading-[1.45]">
            <dt className="text-[var(--nx-ink-3)]">AIOlist 的{fieldText(field)}</dt>
            <dd className="m-0 font-semibold [overflow-wrap:anywhere]">{ours || "没有"}</dd>
            <dt className="text-[var(--nx-ink-3)]">系统日历的{fieldText(field)}</dt>
            <dd className="m-0 [overflow-wrap:anywhere]">{system || "没有"}</dd>
          </dl>
          <button
            type="button" data-press="row" disabled={busy} onClick={() => void exporting.revert(id)}
            className="mb-[4px] min-h-[44px] self-start px-[18px] text-[14px] font-semibold text-[var(--aci)] -outline-offset-2! disabled:cursor-default disabled:opacity-45"
          >
            换成系统日历的
          </button>
        </Card>
      ))}
    </DrawerPanel>
  );
}

function Notes({ status }: PartProps & { status: ExportStatus }) {
  return (
    <DrawerPanel>
      <Card>
        <ul className="m-0 flex list-none flex-col p-0 px-[18px] py-[8px]">
          {status.notes.map(({ item, note }) => (
            <li key={`${itemKey(item)}:${note}`} className="flex min-h-[52px] items-center py-[6px]">
              <ItemText title={itemTitle(item)} sub={noteText(note)} />
            </li>
          ))}
        </ul>
      </Card>
    </DrawerPanel>
  );
}

/** 以前写进去的待办：撤回只删 AIOlist 写的那几条。 */
function Withdraw({ exporting, busy, today, step }: PartProps & { step: StepOf<"withdraw"> }) {
  const { preview: { token, items, kept }, changed } = step;
  return (
    <DrawerPanel
      footer={token !== null && items.length > 0 && (
        <button
          type="button" disabled={busy} onClick={() => void exporting.withdraw()}
          className="nx-btn-primary h-[48px] w-full rounded-[24px] text-[16px] font-semibold disabled:cursor-default disabled:opacity-45"
        >
          从系统日历里撤回
        </button>
      )}
    >
      {changed && <Changed>刚才内容有变化，还没有撤回。请再看一遍新的清单。</Changed>}
      <p className={`${TEXT} px-[18px]`}>
        以前的版本把待办也写进了系统日历，现在待办不写了。撤回只删 AIOlist 写进去的，待办本身不受影响。
      </p>
      {items.length > 0 ? (
        <Card>
          <p className={`${LABEL} nx-num`}>可以撤回 {items.length} 条</p>
          <ItemList
            items={items.map((item) => ({ ...item, kind: "todo" as const }))} today={today}
            sub={(item) => `${itemTime(item, today)} · ${calendarLabel(item.calendar_name)}`}
          />
        </Card>
      ) : (
        <p className={`${TEXT} px-[18px]`}>现在没有可以撤回的。</p>
      )}
      {kept.length > 0 && (
        <Card>
          <p className={`${LABEL} nx-num`}>撤不回来 {kept.length} 条</p>
          <ul className="m-0 flex list-none flex-col p-0 px-[18px] pb-[8px]">
            {kept.map(({ title, reason }, index) => (
              <li key={index} className="flex min-h-[48px] items-center py-[5px]">
                <ItemText title={itemTitle({ title })} sub={keptText(reason)} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </DrawerPanel>
  );
}

function DaySub({ item }: { item: FoundDay }) {
  return (
    <>
      {KIND_LABEL[item.kind]} · {item.day.replaceAll("-", "/")} · {calendarLabel(item.calendar_name)}
      {item.matches && <><br />和已有的「{item.matches}」合并</>}
      {item.readonly && <><br />只读，改不了名称和日期</>}
    </>
  );
}

/** 系统日历里找到的特殊日，默认都读入。 */
function Days({ exporting, busy, step }: PartProps & { step: StepOf<"days"> }) {
  const { preview: { token, items }, skipped, changed } = step;
  const count = items.length - skipped.length;
  return (
    <DrawerPanel
      footer={
        <DialogButtons
          confirm={count > 0 ? `读入 ${count} 个` : "打开"} disabled={busy || token === null}
          onConfirm={() => void exporting.confirmDays()} onClose={exporting.cancel}
        />
      }
    >
      {changed && <Changed>刚才内容有变化，还没有读入。请再看一遍新的清单。</Changed>}
      <p className={`${TEXT} px-[18px]`}>
        {items.length > 0
          ? "读入后会同步到你的其他设备。能改的，在 AIOlist 里改了会写回系统日历。以后在系统日历里加的也会自动读进来。"
          : "系统日历里现在没有找到生日和纪念日。可以先打开，以后加的会自动读进来，并同步到你的其他设备。"}
      </p>
      {items.length > 0 && (
        <Card>
          <p className={`${LABEL} nx-num`}>找到 {items.length} 个</p>
          {items.map((item) => (
            <CheckItem
              key={item.key} title={item.name.trim() || "没有名称"} sub={<DaySub item={item} />}
              icon={<span aria-hidden="true" className="flex flex-none text-[var(--nx-ink-3)]"><KindIcon kind={item.kind} size={20} /></span>}
              checked={!skipped.includes(item.key)} onToggle={() => exporting.toggleDay(item.key)}
            />
          ))}
          <span aria-hidden="true" className="h-[6px]" />
        </Card>
      )}
    </DrawerPanel>
  );
}
