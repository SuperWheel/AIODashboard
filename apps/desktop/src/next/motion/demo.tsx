import "@fontsource-variable/manrope";
import "../../styles.css";
import "../tokens.css";
import { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { MotionRoot } from "./MotionRoot";
import Pages from "./demo/Pages";
import Press from "./demo/Press";
import Sheet from "./demo/Sheet";
import Popups from "./demo/Popups";
import List from "./demo/List";
import Swipe from "./demo/Swipe";
import Calendar from "./demo/Calendar";
import SpecialDays from "./demo/SpecialDays";
import Stats from "./demo/Stats";
import Enter from "./demo/Enter";

const sections = [
  ["pages", "页面", Pages], ["press", "按压", Press], ["sheet", "面板", Sheet],
  ["popups", "弹窗", Popups], ["list", "清单", List], ["swipe", "左滑", Swipe],
  ["calendar", "日历", Calendar], ["special-days", "特殊日", SpecialDays],
  ["stats", "统计", Stats], ["enter", "进场", Enter],
] as const;
const query = new URLSearchParams(location.search);
const requested = query.get("s")?.toLowerCase().replace("-", "");

function Demo() {
  const [section, setSection] = useState(() =>
    sections.find(([key]) => key.replace("-", "") === requested) ?? sections[0]);
  const [reduced, setReduced] = useState(() => query.has("reduced")
    ? query.get("reduced") === "1" : matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [current, , Section] = section;
  const active = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const url = new URL(location.href);
    url.searchParams.set("s", current);
    url.searchParams.set("reduced", reduced ? "1" : "0");
    history.replaceState(null, "", url);
  }, [current, reduced]);

  return (
    <MotionRoot reduced={reduced} className="nx relative mx-auto flex h-dvh max-h-[844px] w-full max-w-[390px] flex-col overflow-hidden">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-white/80 bg-white/50 px-2 text-[13px] font-semibold">
        <nav aria-label="动效示例" className="nx-scroll flex min-w-0 flex-1 gap-1 overflow-x-auto py-1">
          {sections.map(item => {
            const [key, label] = item;
            const selected = key === current;
            return (
              <button type="button" key={key} ref={selected ? active : null}
                aria-current={selected ? "page" : undefined} onClick={() => setSection(item)}
                className="h-8 shrink-0 rounded-full px-3 aria-[current=page]:bg-[var(--aci)] aria-[current=page]:text-white">
                {label}
              </button>
            );
          })}
        </nav>
        <button type="button" role="switch" aria-checked={reduced} onClick={() => setReduced(!reduced)}
          className="flex h-9 shrink-0 items-center gap-1.5 border-l border-black/10 pl-2">
          减少动态
          <span className="flex h-5 w-8 items-center rounded-full p-[2px]"
            style={{ background: reduced ? "var(--ac)" : "var(--nx-idle)", justifyContent: reduced ? "end" : "start" }}>
            <span className="size-4 rounded-full bg-white shadow-sm" />
          </span>
        </button>
      </header>
      <main className="relative min-h-0 flex-1 overflow-hidden">
        <Section />
      </main>
    </MotionRoot>
  );
}

createRoot(document.getElementById("root")!).render(<Demo />);
