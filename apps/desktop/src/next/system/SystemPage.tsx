import { useEffect, useRef, type ReactNode } from "react";
import { Collapse } from "../motion";
import { AskDialog } from "../settings/Dialog";
import type { RowKey } from "../settings/catalog";
import { Section } from "../settings/model/choices";
import { LinkRow, Row, RowButton, RowValue, Switch } from "../settings/rows";
import SubPage from "../settings/SubPage";
import { CalendarPicker } from "./CalendarPicker";
import type { SystemController, SystemView } from "./controller";
import type { Exporting, ExportView } from "./exporting";
import { ExportSection } from "./ExportSection";
import { ExportSheets } from "./ExportSheets";
import { Remark } from "./Remark";
import { connectorDetail, needsCare, notificationText, STATE_TEXT } from "./describe";
import type { ConnectorDetail, ReminderStatus } from "./types";

type PartProps<T> = {
  controller: SystemController;
  view: SystemView;
  flash: RowKey | null;
} & T;

/** 「系统连接」子页：有哪些连接、系统日历的开关、写进系统日历、提醒的权限。 */
export default function SystemPage({
  controller, view, exporting, exportView, flash, onFlashed, showTitle, onShowTitle, onBack,
}: PartProps<{
  exporting: Exporting;
  exportView: ExportView;
  onFlashed: () => void;
  /** 锁屏的提醒通知上显示标题 */
  showTitle: boolean;
  onShowTitle: (on: boolean) => void;
  onBack: () => void;
}>) {
  const scroller = useRef<HTMLDivElement>(null);
  const { connectors, calendar, reminder, failed, step } = view;
  const part = { controller, view, flash };

  // 关上页面时没做完的那一步不留到下次打开
  useEffect(() => exporting.enterPage(), [exporting]);

  // 后台还在写：排队的条数跟着变，写不动时也不一直问
  const { status } = exportView;
  const writing = !!status && (status.state === "on" || status.days.on) && status.waiting > 0;
  useEffect(() => {
    if (!writing) return;
    let left = 15;
    const timer = setInterval(() => {
      if (--left === 0) clearInterval(timer);
      void exporting.load();
    }, 2000);
    return () => clearInterval(timer);
  }, [exporting, writing]);

  // 从搜索结果跳过来。子页还在往里推，不能用 scrollIntoView，它会连外壳一起横着滚
  const loaded = !!connectors && !!reminder;
  useEffect(() => {
    if (!flash || !loaded) return;
    const box = scroller.current;
    const row = box?.querySelector(`[data-setting="${flash}"]`);
    if (box && row) {
      const [outer, inner] = [box.getBoundingClientRect(), row.getBoundingClientRect()];
      box.scrollTop += inner.top - outer.top - (outer.height - inner.height) / 2;
    }
    const timer = window.setTimeout(onFlashed, 1400);
    return () => window.clearTimeout(timer);
  }, [flash, loaded, onFlashed]);

  return (
    <SubPage
      title="系统连接"
      scrollRef={scroller}
      onBack={onBack}
      layers={
        <>
          <AskDialog
            open={step?.kind === "purpose"}
            title="显示系统日程"
            confirm="继续"
            onConfirm={() => void controller.acceptPurpose()}
            onClose={controller.cancel}
          >
            要在日历里显示系统日程，AIOlist 需要读取系统日历。这个开关只读取，不会改动里面的日程。接下来手机会问你要不要允许。
          </AskDialog>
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
            saving={view.busy}
            onToggle={controller.toggleCalendar}
            onFinish={() => void controller.finishCalendars()}
            onOpenSettings={() => void controller.openSettings("app")}
            onClose={controller.cancel}
          />
          <ExportSheets exporting={exporting} view={exportView} />
        </>
      }
    >
      <Section title="连接" open={failed}>
        <Remark action="重试" onAction={() => void controller.load()}>
          有内容没读出来，下面显示的可能不全。
        </Remark>
      </Section>
      {connectors && (
        <Section title="可以连接的">
          {connectors.map((connector) => (
            <Row
              key={connector.id}
              row={`connector_${connector.id}`}
              name={connector.name}
              detail={connectorDetail(connector)}
              flash={flash}
            >
              <span className="mr-[6px] flex-none">
                <RowValue>
                  <span className={needsCare(connector.state) ? "text-[var(--nx-late)]" : undefined}>
                    {STATE_TEXT[connector.state]}
                  </span>
                </RowValue>
              </span>
            </Row>
          ))}
        </Section>
      )}
      {calendar && calendar.state !== "mobile_only" && <CalendarSection {...part} calendar={calendar} />}
      <ExportSection
        exporting={exporting} view={exportView} flash={flash}
        onOpenSettings={(kind) => void controller.openSettings(kind)}
      />
      {reminder && (
        <ReminderSection {...part} reminder={reminder} showTitle={showTitle} onShowTitle={onShowTitle} />
      )}
    </SubPage>
  );
}

function CalendarSection({ controller, view, flash, calendar }: PartProps<{ calendar: ConnectorDetail }>) {
  const { state, settings } = calendar;
  const { show, needs_reselect: reselect } = settings;
  const { refused, busy } = view;
  const on = state === "on" && !reselect;

  let remark: ReactNode = null;
  if (refused === "blocked") {
    remark = (
      <Remark action="去系统设置打开" onAction={() => void controller.openSettings("app")}>
        没有日历权限，手机也不会再问了。请在系统设置里允许 AIOlist 读取日历。
      </Remark>
    );
  } else if (state === "needs_permission") {
    remark = (
      <Remark action="重新授权" onAction={() => void controller.reauthorize()}>
        日历权限被关掉了，现在读不到系统日程。
      </Remark>
    );
  } else if (refused === "denied") {
    remark = <Remark>你没有允许读取日历，所以没有打开。其他功能不受影响。</Remark>;
  } else if (show && reselect) {
    remark = (
      <Remark action="重新选日历" onAction={() => void controller.chooseCalendars()}>
        手机上的日历有变化，和原来选的对不上了。重新选好之前不会读取。
      </Remark>
    );
  } else if (state === "error") {
    remark = (
      <Remark action="重试" onAction={() => void controller.load()}>
        系统日历没有读出来。
      </Remark>
    );
  }

  return (
    <Section title="系统日历">
      <Row row="system_show" name="在日历里显示系统日程" flash={flash}>
        <Switch
          label="在日历里显示系统日程"
          on={show}
          disabled={busy}
          onChange={(next) => void controller.setShow(next)}
        />
      </Row>
      <Remark>这个开关只读取，不会改动系统日历里的日程。</Remark>
      <Collapse open={remark !== null}>{remark}</Collapse>
      <Collapse open={on}>
        <LinkRow
          row="system_calendars"
          name="更换日历"
          value={`已选 ${settings.calendars.length} 个`}
          flash={flash}
          onOpen={() => void controller.chooseCalendars()}
        />
      </Collapse>
      <Row
        row="system_assistant"
        name="让助手看系统日程"
        detail={
          on ? "标题、时间、地点会发给当前的模型服务"
            : show ? "系统日历能读到以后才能用" : "先打开上面的开关才能用"
        }
        flash={flash}
      >
        <Switch
          label="让助手看系统日程"
          on={settings.assistant}
          // 读不到的时候也要能关掉
          disabled={busy || (!on && !settings.assistant)}
          onChange={(next) => void controller.setAssistant(next)}
        />
      </Row>
    </Section>
  );
}

function ReminderSection({ controller, view, flash, reminder, showTitle, onShowTitle }: PartProps<{
  reminder: ReminderStatus;
  showTitle: boolean;
  onShowTitle: (on: boolean) => void;
}>) {
  if (!reminder.supported) {
    return (
      <Section title="提醒">
        <Remark>{STATE_TEXT.mobile_only}</Remark>
      </Section>
    );
  }
  const notification = notificationText(reminder);
  return (
    <Section title="提醒">
      <Row row="reminder_access" name="提醒通知" detail={notification.detail} flash={flash}>
        {reminder.access === "granted" ? (
          <OnValue />
        ) : (
          <RowButton disabled={view.busy} onClick={() => void controller.allowReminder()}>
            {reminder.access === "blocked" ? "去设置" : "开启"}
          </RowButton>
        )}
      </Row>
      <Row
        row="reminder_exact"
        name="准时提醒"
        detail={reminder.exact ? "到时间马上弹" : "没有「闹钟和提醒」权限，可能晚几分钟"}
        flash={flash}
      >
        {reminder.exact ? (
          <OnValue />
        ) : (
          <RowButton onClick={() => void controller.openSettings("exact_alarm")}>开启</RowButton>
        )}
      </Row>
      <Row
        row="reminder_show_title"
        name="锁屏显示标题"
        detail={showTitle ? "锁屏时也能看到提醒的标题" : "锁屏只显示「有一个提醒」"}
        flash={flash}
      >
        <Switch label="锁屏显示标题" on={showTitle} onChange={onShowTitle} />
      </Row>
      <Remark action="打开系统设置" onAction={() => void controller.openSettings("app")}>
        手机把 AIOlist 强行停止，或者限制了自启动时，提醒不会弹。请在系统设置里允许自启动。
      </Remark>
    </Section>
  );
}

function OnValue() {
  return (
    <span className="mr-[6px] flex-none">
      <RowValue>已开启</RowValue>
    </span>
  );
}
