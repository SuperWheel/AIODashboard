import "@fontsource-variable/manrope";
import { useState } from "react";
import ReactDOM from "react-dom/client";
import "../../styles.css";
import "../tokens.css";
import { dayTitle } from "../calendar/dates";
import { DayRow, viewDay, type SpecialDay } from "../days";
import { demoDays } from "../days/demo/source";
import { addDays, localDay } from "../model/day";
import { FlipList, MotionRoot } from "../motion";
import Notice from "../shell/Notice";
import { feedOf } from "./feed";
import ReminderAsk from "./ReminderAsk";
import { ensureReminderPermission } from "./permission";
import { createSampleSystemSource } from "./sample";
import SystemEventDialog from "./SystemEventDialog";
import SystemEventRow from "./SystemEventRow";
import type { SystemEvent } from "./types";
import { useSystemEvents } from "./useSystemEvents";

/**
 * 系统日程的行和详情，接进日历页之前先在这里看，只在开发时用：/src/next/system/demo.html
 * ?ask 直接弹出「打开提醒通知」的说明；?export=edit_changed、edit_stale 看保存时的另外两种结果。
 */
const now = new Date();
now.setHours(14, 40, 0, 0);
const today = localDay(now);
const source = createSampleSystemSource("on");
// 缺省只显示前三个，加上钉钉的，好看它的详情
void source.setConnector("system_calendar", { calendars: ["11", "12", "13", "16"] });
const special: SpecialDay = { ...demoDays()[0], date: today };
if (new URLSearchParams(location.search).has("ask")) {
  void ensureReminderPermission(createSampleSystemSource("off"));
}

function Phone() {
  const days = [today, addDays(today, 1)];
  const { byDay } = useSystemEvents(source, days[0], days[1]);
  const [opened, setOpened] = useState<SystemEvent | null>(null);
  return (
    <MotionRoot className="nx relative h-dvh w-full max-w-[480px] overflow-hidden">
      <main className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-y-auto px-[22px] pt-[56px] pb-[40px]">
        {days.map((day) => (
          <section key={day} className="nx-glass flex flex-none flex-col rounded-[28px] p-[10px]">
            <h2 className="m-0 flex min-h-9 items-center pl-2 text-[19px] leading-[1.2] font-bold">{dayTitle(day)}</h2>
            <FlipList gap={8} className="pt-2">
              {day === today && <DayRow key="special" view={viewDay(special, today)} />}
              {byDay.get(day)?.map((event) => (
                <SystemEventRow key={event.key} event={event} now={now} onOpen={setOpened} />
              ))}
            </FlipList>
          </section>
        ))}
      </main>
      <SystemEventDialog onChanged={() => feedOf(source).refresh()} event={opened} now={now} source={source} onClose={() => setOpened(null)} />
      <ReminderAsk />
      <Notice />
    </MotionRoot>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(<Phone />);
