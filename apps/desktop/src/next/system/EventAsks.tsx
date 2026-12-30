import { relativeDay } from "../model/schedule";
import { AskDialog } from "../settings/Dialog";
import { RadioRow } from "../settings/model/choices";
import ConfirmDialog from "../todo/ConfirmDialog";
import type { EventActions, EventActionsView, EventAskKind } from "./eventActions";
import { calendarLabel } from "./events";
import type { EventDetail } from "./exportTypes";
import { blockedText, DELETE_WARNING, GUESTS_DELETE, GUESTS_EDIT } from "./exportText";

interface PartProps {
  view: EventActionsView;
  actions: Pick<EventActions, "ask" | "setScope" | "cancel" | "confirm" | "load" | "confirmGuests" | "cancelGuests">;
}

/** 详情最下面的「转成待办」「删除」，和改不了、删不了的原因。 */
export function EventButtons({ view, actions, onOpenCalendar }: PartProps & { onOpenCalendar: () => void }) {
  const { detail, failed } = view;
  if (failed && !detail) {
    return (
      <Note action="重试" onAction={() => void actions.load()}>
        没有读出这条日程能不能改。
      </Note>
    );
  }
  if (!detail) return null;
  const blocked = blockedText(detail);
  return (
    <div className="flex flex-col gap-[4px]">
      <div className="flex gap-[10px]">
        <button
          type="button"
          onClick={() => actions.ask("convert")}
          className="nx-btn-quiet h-[46px] flex-1 rounded-[23px] text-[15px] font-semibold"
        >
          转成待办
        </button>
        {detail.can_delete && (
          <button
            type="button"
            onClick={() => actions.ask("delete")}
            className="nx-btn-quiet h-[46px] flex-1 rounded-[23px] text-[15px] font-semibold text-[#c2412d]!"
          >
            删除
          </button>
        )}
      </div>
      {blocked && (
        <Note action={blocked.open ? "打开系统日历" : undefined} onAction={onOpenCalendar}>
          {blocked.text}
        </Note>
      )}
    </div>
  );
}

function Note({ children, action, onAction }: { children: string; action?: string; onAction?: () => void }) {
  return (
    <p className="m-0 flex min-h-[44px] items-center gap-[4px] text-[13px] leading-[1.45] text-[var(--nx-ink-3)]">
      <span className="min-w-0 flex-1">{children}</span>
      {action && (
        <button
          type="button"
          onClick={onAction}
          className="-mr-[10px] min-h-[44px] flex-none px-[10px] text-[14px] font-semibold text-[var(--aci)]"
        >
          {action}
        </button>
      )}
    </p>
  );
}

const SCOPES = {
  convert: [["once", "只这一次"], ["series", "整个系列"]],
  delete: [["once", "只删这一次"], ["series", "删整个系列"]],
  edit: [["once", "只改这一次"], ["series", "改整个系列"]],
} as const;

/** 重复的才有得选。系列转不了、删不了时只写原因。 */
function ScopeRows({ kind, detail, view, actions }: PartProps & { kind: EventAskKind; detail: EventDetail }) {
  if (!detail.repeating) return null;
  if (!detail.series && kind !== "edit") {
    return (
      <p className="m-0">
        这是重复日程，{kind === "convert" ? "它的重复规则 AIOlist 写不了，只能转这一次。" : "只能删这一次。"}
      </p>
    );
  }
  return (
    <div role="radiogroup" aria-label="哪一次" className="-mx-[8px] flex flex-col">
      {SCOPES[kind].map(([scope, title]) => (
        <RadioRow
          key={scope}
          group={`event-${kind}`}
          checked={view.ask?.scope === scope}
          title={title}
          onChoose={() => actions.setScope(scope)}
        />
      ))}
    </div>
  );
}

/** 转之前、删之前的确认。盖在详情上面。 */
export function EventAsks({ view, actions, today }: PartProps & { today: string }) {
  const { ask, detail, guests, busy } = view;
  const linked = ask?.scope === "series";
  return (
    <>
      <AskDialog
        open={ask?.kind === "convert" && !!detail}
        title="转成待办"
        confirm="转成待办"
        onConfirm={() => void actions.confirm()}
        onClose={actions.cancel}
      >
        {detail && (
          <div className="flex flex-col gap-[8px]">
            <p className="m-0">「{detail.title.trim() || "没有标题"}」会存进 AIOlist，并同步到你的其他设备。</p>
            <ScopeRows kind="convert" detail={detail} view={view} actions={actions} />
            <p className="m-0 text-[13px] text-[var(--nx-ink-3)]">
              {!linked ? "转过来的这一次，和系统日历里原来的各改各的。"
                : !detail.writable || detail.has_guests ? "只从系统日历读，在 AIOlist 里改了不会写回去。"
                  : "两边的标题、时间、地点会互相同步。以后删掉这条待办，系统日历里原来的也会删。"}
            </p>
          </div>
        )}
      </AskDialog>
      <AskDialog
        open={ask?.kind === "edit" && !!detail}
        title="编辑重复日程"
        confirm="继续"
        onConfirm={() => void actions.confirm()}
        onClose={actions.cancel}
      >
        {detail && <ScopeRows kind="edit" detail={detail} view={view} actions={actions} />}
      </AskDialog>
      <AskDialog
        open={!!guests}
        title="通知参与人？"
        confirm="保存"
        zIndex={46}
        onConfirm={() => void actions.confirmGuests()}
        onClose={actions.cancelGuests}
      >
        <p className="m-0">{GUESTS_EDIT}</p>
      </AskDialog>
      <ConfirmDialog
        open={ask?.kind === "delete" && !!detail}
        title="删除这条系统日程？"
        busy={busy}
        onConfirm={() => void actions.confirm()}
        onCancel={actions.cancel}
      >
        {detail && (
          <div className="flex flex-col gap-[10px]">
            <p className="m-0 rounded-[16px] bg-white px-[14px] py-[10px]">
              <span className="block text-[16px] leading-[1.35] font-semibold text-[var(--nx-ink)]">
                {detail.title.trim() || "没有标题"}
              </span>
              <span className="nx-num mt-[3px] block text-[13px]">
                {relativeDay(detail.day, today)} {detail.time ?? "全天"} · {calendarLabel(detail.calendar_name)}
              </span>
            </p>
            <ScopeRows kind="delete" detail={detail} view={view} actions={actions} />
            <p className="m-0">{DELETE_WARNING}</p>
            {detail.has_guests && <p className="m-0">{GUESTS_DELETE}</p>}
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}
