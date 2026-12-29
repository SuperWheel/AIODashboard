import { useSyncExternalStore } from "react";
import { AskDialog } from "../settings/Dialog";
import { reminderAsk } from "./permission";

/** 第一次存带提醒的条目时，先说明为什么要通知权限。外壳里放一个。 */
export default function ReminderAsk() {
  const open = useSyncExternalStore(reminderAsk.subscribe, reminderAsk.isOpen, reminderAsk.isOpen);
  return (
    <AskDialog
      open={open}
      title="打开提醒通知"
      confirm="继续"
      cancel="先不开"
      onConfirm={() => reminderAsk.answer(true)}
      onClose={() => reminderAsk.answer(false)}
    >
      到时间要弹出提醒，AIOlist 需要发通知的权限。接下来手机会问你要不要允许。
    </AskDialog>
  );
}
