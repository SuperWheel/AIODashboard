import { useEffect, type ReactNode } from "react";
import { Collapse } from "../../motion";
import { AskDialog } from "../../settings/Dialog";
import type { RowKey } from "../../settings/catalog";
import { CARD, LinkRow, Row, Switch } from "../../settings/rows";
import { CalendarPicker } from "../CalendarPicker";
import { ExportSection } from "../ExportSection";
import { ExportSheets } from "../ExportSheets";
import { DAYS, EXPORT } from "../exportText";
import { Remark } from "../Remark";
import type { DetailProps } from "./DetailPage";
import { calendarToggles, type ToggleState } from "./grants";
import type { HubEntry } from "./types";
import { CardHead } from "./ui";

/** 系统日历自己的设置：显示、写入、读入特殊日、给助手看，和写入、读入开着时的那两张卡。 */
export function CalendarSettings({
  entry, hub, controller, view, exporting, exportView, flash,
}: DetailProps & { entry: HubEntry }) {
  const { calendar, step, busy } = view;
  const { status, refused, daysRefused } = exportView;

  // 关上详情时没做完的那一步不留到下次打开
  useEffect(() => exporting.enterPage(), [exporting]);
  useEffect(() => controller.cancel, [controller]);

  // 后台还在写：排队的条数跟着变，写不动时也不一直问
  const queued = !!status && (status.state === "on" || status.days.on) && status.waiting > 0;
  useEffect(() => {
    if (!queued) return;
    let left = 15;
    const timer = setInterval(() => {
      if (--left === 0) clearInterval(timer);
      void exporting.load();
    }, 2000);
    return () => clearInterval(timer);
  }, [exporting, queued]);

  const reload = () => {
    void controller.load();
    void exporting.load();
    void hub.load();
  };
  const settings = calendar?.settings ?? null;
  const reselect = !!settings?.show && settings.needs_reselect;
  const readable = calendar?.state === "on" && !reselect;
  const toggles = calendarToggles(
    entry, settings, readable, status && status.state !== "off", status && status.days.on,
  );

  const remark: ReactNode = reselect ? (
    <Remark action="重新选日历" onAction={() => void controller.chooseCalendars()}>
      手机上的日历有变化，和原来选的对不上了。重新选好之前不会读取。
    </Remark>
  ) : calendar?.state === "error" ? (
    <Remark action="重试" onAction={reload}>系统日历没有读出来。</Remark>
  ) : null;

  const refusal = (why: typeof refused, denied: string) => (
    <Collapse open={why !== null}>
      {why === "blocked" ? (
        <Remark action="去系统设置打开" onAction={() => void controller.openSettings("app")}>
          没有日历权限，手机也不会再问了。请在系统设置里允许 AIOlist 使用日历。
        </Remark>
      ) : (
        <Remark>{denied}</Remark>
      )}
    </Collapse>
  );
  const toggle = (
    row: RowKey, name: string, state: ToggleState, locked: boolean, onChange: (on: boolean) => void, detail?: string,
  ) => (
    <Row row={row} name={name} detail={state.note ?? detail} flash={flash}>
      <Switch label={name} on={state.on} disabled={state.disabled || locked} onChange={onChange} />
    </Row>
  );

  return (
    <>
      <section aria-label="设置" className={CARD}>
        <CardHead title="设置" />
        <Collapse open={(view.failed && !calendar) || (exportView.failed && !status)}>
          <Remark action="重试" onAction={reload}>
            有内容没读出来，下面的开关可能不全。
          </Remark>
        </Collapse>
        {toggle("system_show", "在日历里显示系统日程", toggles.show, busy, (on) => void controller.setShow(on))}
        <Collapse open={remark !== null}>{remark}</Collapse>
        {toggle(
          "system_export", EXPORT, toggles.write, exportView.busy, (on) => void exporting.setOn(on),
          status?.state === "off" ? "打开后先给你看清单，确认了才写" : "今天及以后的日程和特殊日",
        )}
        {refusal(refused, "没有允许使用日历，所以没有写。其他功能照常。")}
        {/* 写入没开也能撤 */}
        {status && status.withdraw > 0 && (
          <LinkRow
            row="system_export_withdraw" name="系统日历里的旧待办" detail="以前写进去的，可以撤回"
            value={`${status.withdraw} 条`} flash={flash} onOpen={() => void exporting.showWithdraw()}
          />
        )}
        {toggle(
          "system_days", DAYS, toggles.days, exportView.busy, (on) => void exporting.setDays(on),
          "系统日历里的生日和纪念日，读入后会同步到你的其他设备",
        )}
        {refusal(daysRefused, "没有允许使用日历，所以没有读入。其他功能照常。")}
        {toggle(
          "system_assistant", "让助手看系统日程", toggles.assistant, busy, (on) => void controller.setAssistant(on),
        )}
        <Collapse open={readable}>
          <LinkRow
            row="system_calendars"
            name="更换日历"
            value={settings?.calendars.length ? `已选 ${settings.calendars.length} 个` : "还没选"}
            flash={flash}
            onOpen={() => void controller.chooseCalendars()}
          />
        </Collapse>
      </section>
      <ExportSection exporting={exporting} view={exportView} flash={flash} />

      <AskDialog
        open={step?.kind === "assistant"}
        title="让助手看系统日程"
        confirm="打开"
        onConfirm={() => void controller.acceptAssistant()}
        onClose={controller.cancel}
      >
        打开后，你问到日程时，标题、时间、地点会发给当前的模型服务。说明和参与人不发。
      </AskDialog>
      <CalendarPicker
        step={step?.kind === "calendars" ? step : null}
        saving={busy}
        onToggle={controller.toggleCalendar}
        onFinish={() => void controller.finishCalendars()}
        onOpenSettings={() => void controller.openSettings("app")}
        onClose={controller.cancel}
      />
      <ExportSheets exporting={exporting} view={exportView} />
    </>
  );
}
