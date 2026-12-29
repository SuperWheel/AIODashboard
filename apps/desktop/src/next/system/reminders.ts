import { useEffect, useMemo } from "react";
import { parseLink } from "../links/parse";
import { showNotice } from "../shell/Notice";
import { watchForeground } from "../sync/autoSync";
import type { MissedReminders, SystemSource } from "./types";

export const REMINDER_OPENED = "aio-reminder-opened";
const TITLE_MAX = 10;
const TITLES = 2;

const short = (title: string) => {
  const letters = [...title.trim()];
  return letters.length > TITLE_MAX ? `${letters.slice(0, TITLE_MAX).join("")}…` : letters.join("");
};

/** 「错过了 3 个提醒：交电费、取快递 等」 */
export function missedText({ count, titles }: MissedReminders): string {
  const shown = titles.map(short).filter(Boolean).slice(0, TITLES);
  const list = shown.length > 0 ? `：${shown.join("、")}${count > shown.length ? " 等" : ""}` : "";
  return `错过了 ${count} 个提醒${list}`;
}

type Watched = Pick<SystemSource, "takeMissed" | "takeOpened" | "refreshReminders">;

/**
 * 启动和回到前台时：说一次错过了几个提醒，打开点过的那条通知。
 * 后端取过就清掉，所以取到的地址在真正打开之前一直留在这里。
 */
export function createReminderWatch(source: Watched, notice: (text: string) => void = showNotice) {
  let pending: string | null = null;
  let daysReady = false;
  let open: (url: string) => void = () => {};
  let started = false;

  function flush() {
    if (pending === null) return;
    // 特殊日列表还没读到时打不开它的贺卡，先等着
    if (!daysReady && parseLink(pending)?.to === "special_day") return;
    const url = pending;
    pending = null;
    open(url);
  }
  const quiet = (job: Promise<unknown>) =>
    void job.catch(() => console.warn("[next] 提醒没有处理成功"));

  function takeOpened() {
    quiet(source.takeOpened().then((url) => {
      if (url) pending = url;
      flush();
    }));
  }

  return {
    /** 数据和跳转函数每次渲染都可能换 */
    update(next: { daysReady: boolean; open: (url: string) => void }) {
      ({ daysReady, open } = next);
      flush();
    },
    takeOpened,
    /** 启动时和每次回到前台 */
    resume() {
      takeOpened();
      quiet(source.takeMissed().then((missed) => {
        if (missed.count > 0) notice(missedText(missed));
      }));
      // 启动那次后端自己会算
      if (started) quiet(source.refreshReminders());
      started = true;
    },
  };
}

/** 外壳用一次。open 是应用内地址的跳转，daysReady 是特殊日列表读到了没有。 */
export function useReminderWatch(source: SystemSource, daysReady: boolean, open: (url: string) => void) {
  const watch = useMemo(() => createReminderWatch(source), [source]);
  useEffect(() => watch.update({ daysReady, open }), [watch, daysReady, open]);
  useEffect(() => {
    const unwatch = watchForeground({
      setForeground: (on) => on && watch.resume(),
      poke: () => {},
    });
    window.addEventListener(REMINDER_OPENED, watch.takeOpened);
    return () => {
      unwatch();
      window.removeEventListener(REMINDER_OPENED, watch.takeOpened);
    };
  }, [watch]);
}
