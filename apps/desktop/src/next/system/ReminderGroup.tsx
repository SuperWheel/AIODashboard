import type { RowKey } from "../settings/catalog";
import { Group, Row, RowValue, Switch } from "../settings/rows";
import type { SystemController, SystemView } from "./controller";
import { FixButton } from "./hub/ui";
import { Remark } from "./Remark";

/** 设置页的「提醒」：通知和准时提醒的权限、锁屏显示标题。 */
export function ReminderGroup({ controller, view, flash, showTitle, onShowTitle }: {
  controller: SystemController;
  view: SystemView;
  flash: RowKey | null;
  /** 锁屏的提醒通知上显示标题 */
  showTitle: boolean;
  onShowTitle: (on: boolean) => void;
}) {
  const { reminder, failed, busy } = view;
  if (!reminder) {
    return failed && (
      <Group group="reminder">
        <Remark action="重试" onAction={() => void controller.load()}>提醒的情况没有读出来。</Remark>
      </Group>
    );
  }
  if (!reminder.supported) {
    return (
      <Group group="reminder">
        <Remark>只在手机上可用</Remark>
      </Group>
    );
  }
  const on = reminder.access === "granted";
  return (
    <Group group="reminder">
      <Row row="reminder_access" name="提醒通知" detail={on ? undefined : "通知没有打开，现在不会提醒"} flash={flash}>
        <Switch
          label="提醒通知"
          on={on}
          disabled={busy}
          // 应用收不回自己的权限，要关只能去系统设置
          onChange={(next) => void (next ? controller.allowReminder() : controller.openSettings("notification"))}
        />
      </Row>
      <Row
        row="reminder_exact" name="准时提醒"
        detail={reminder.exact ? undefined : "没开时提醒可能晚几分钟"} flash={flash}
      >
        {reminder.exact ? (
          <span className="mr-[6px] flex-none"><RowValue>已开启</RowValue></span>
        ) : (
          <FixButton label="准时提醒" onClick={() => void controller.openSettings("exact_alarm")} />
        )}
      </Row>
      <Row row="reminder_show_title" name="锁屏显示标题" flash={flash}>
        <Switch label="锁屏显示标题" on={showTitle} onChange={onShowTitle} />
      </Row>
      <Remark action="打开系统设置" onAction={() => void controller.openSettings("app")}>
        手机把 AIOlist 强行停止，或者限制了自启动时，提醒不会弹。请在系统设置里允许自启动。
      </Remark>
    </Group>
  );
}
