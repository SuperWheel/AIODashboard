import { useEffect, useState } from "react";
import { currentTime } from "../model/clock";
import { msToNextMinute } from "../model/day";

/** 对齐整分的时钟；从后台回来时立刻校准，否则会停在切走前的时间。 */
export function useClock(): Date {
  const [now, setNow] = useState(currentTime);

  useEffect(() => {
    let timer = 0;
    const tick = () => {
      const current = currentTime();
      setNow(current);
      window.clearTimeout(timer);
      timer = window.setTimeout(tick, msToNextMinute(current));
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return now;
}
