import { coverColor } from "../days/color";
import { CheckDraw } from "../motion";
import { Dialog, DialogButtons } from "../settings/Dialog";
import ScrollBox from "../settings/model/ScrollBox";
import type { Step } from "./controller";
import { accountLabel, calendarLabel } from "./events";
import type { SystemCalendar } from "./types";

const ROW_H = 62;
/** 露出半行，看得出下面还有 */
const MAX_H = ROW_H * 5.5;

/** 选要显示哪些系统日历。点「完成」才保存。 */
export function CalendarPicker({ step, saving, onToggle, onFinish, onOpenSettings, onClose }: {
  step: Extract<Step, { kind: "calendars" }> | null;
  saving: boolean;
  onToggle: (id: string) => void;
  onFinish: () => void;
  onOpenSettings: () => void;
  onClose: () => void;
}) {
  const empty = step?.list.length === 0;
  return (
    <Dialog open={!!step} title={empty ? "没有找到日历" : "选择日历"} onClose={onClose}>
      {step && (empty ? (
        <>
          <div className="mx-[10px] mt-[6px] mb-[16px] flex flex-col gap-[8px] text-[15px] leading-[1.6] text-[var(--nx-ink-2)]">
            <p className="m-0">可能是手机上还没有日历账号，先在系统日历里添加一个。</p>
            <p className="m-0">也可能是手机给 AIOlist 返回了空白信息。请到系统设置的权限管理里，检查 AIOlist 的日历权限。</p>
          </div>
          <DialogButtons confirm="打开系统设置" cancel="关闭" onConfirm={onOpenSettings} onClose={onClose} />
        </>
      ) : (
        <>
          <p className="mx-[10px] mt-0 mb-[6px] text-[13px] leading-[1.45] text-[var(--nx-ink-3)]">
            点「完成」后才开始读取。
          </p>
          <ScrollBox label="系统里的日历" height={MAX_H} showLast={0}>
            {step.list.map((calendar) => (
              <CalendarRow
                key={calendar.id}
                calendar={calendar}
                checked={step.picked.includes(calendar.id)}
                onToggle={() => onToggle(calendar.id)}
              />
            ))}
          </ScrollBox>
          <div className="h-[12px] flex-none" />
          <DialogButtons
            confirm="完成"
            disabled={saving || step.picked.length === 0}
            onConfirm={onFinish}
            onClose={onClose}
          />
        </>
      ))}
    </Dialog>
  );
}

function CalendarRow({ calendar, checked, onToggle }: {
  calendar: SystemCalendar;
  checked: boolean;
  onToggle: () => void;
}) {
  const { name, account_name: account, writable, dingtalk, color } = calendar;
  const access = dingtalk ? "只读 · 钉钉" : writable ? "可以写入" : "只读";
  return (
    <div role="listitem">
      <label
        data-press="row"
        className="box-border flex min-h-[62px] cursor-pointer items-center gap-[12px] rounded-[16px] px-[10px] py-[7px] has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-[var(--aci)]"
      >
        <input type="checkbox" checked={checked} onChange={onToggle} className="sr-only" />
        <CheckDraw checked={checked} />
        <span aria-hidden="true" className="size-[10px] flex-none rounded-full" style={{ background: coverColor(color) }} />
        <span className="flex min-w-0 flex-1 flex-col gap-[4px]">
          <span className="truncate text-[16px] leading-[1.3]">{calendarLabel(name)}</span>
          <span className="flex min-w-0 text-[13px] leading-[1.3] text-[var(--nx-ink-3)]">
            <span className="truncate">{accountLabel(account) || "本机"}</span>
            <span className="flex-none whitespace-pre"> · {access}</span>
          </span>
        </span>
      </label>
    </div>
  );
}
