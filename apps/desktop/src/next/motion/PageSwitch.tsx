import { useLayoutEffect, useRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { animateTo, type MotionHandle } from "./animate";
import { useReducedMotion } from "./MotionRoot";
import { pageDirection } from "./pages";
import { DURATION, EASE, PAGE_SHIFT } from "./tokens";
import { usePresence } from "./usePresence";
import "./pages.css";

const HANDOFF = 50;

type LayerProps = Omit<ComponentPropsWithoutRef<"div">, "children">;
export type PageSwitchProps<K extends string> = LayerProps & {
  page: K;
  order: readonly K[];
  keepAlive?: readonly K[];
  render: (key: K) => ReactNode;
};

/** 按底栏次序切换页面。例：<PageSwitch page={page} order={tabs} keepAlive={["home"]} render={view} /> */
export function PageSwitch<K extends string>({ page, order, keepAlive = [], render, ...props }: PageSwitchProps<K>) {
  const previous = useRef(page);
  const direction = pageDirection(order, previous.current, page);
  useLayoutEffect(() => { previous.current = page; }, [page]);

  return [...new Set([...order, ...keepAlive, page])].map(key => (
    <PageLayer key={key} active={page === key} keep={keepAlive.includes(key)}
      direction={direction} draw={() => render(key)} {...props} />
  ));
}

function PageLayer({ active, keep, direction, draw, className = "", ...props }: LayerProps & {
  active: boolean; keep: boolean; direction: number; draw: () => ReactNode;
}) {
  const { mounted, onExitComplete } = usePresence(active, null);
  const reduced = useReducedMotion();
  const node = useRef<HTMLDivElement>(null);
  const previous = useRef(active);
  const running = useRef<MotionHandle>();

  useLayoutEffect(() => {
    const el = node.current;
    const changed = previous.current !== active;
    previous.current = active;
    if (!el || (!changed && !(reduced && running.current))) return;
    const offset = direction * PAGE_SHIFT * (active ? 1 : -1);
    const edge = { opacity: 0, translate: offset + "px 0" };
    const animation = animateTo(el, active ? [edge, {}] : [{}, edge], {
      // 旧页先让开，新页稍后再出现，否则两页文字会叠出重影。
      duration: reduced ? 0 : active ? DURATION.base : DURATION.press,
      delay: reduced || !active ? 0 : HANDOFF,
      easing: EASE.out,
    });
    running.current = animation;
    void animation.finished.then(completed => {
      if (running.current !== animation) return;
      running.current = undefined;
      if (completed && !active) flushSync(onExitComplete);
    });
  }, [active, direction, reduced, onExitComplete]);
  useLayoutEffect(() => () => running.current?.cancel(), []);

  if (!mounted && !keep) return null;
  return (
    <div {...props} className={"mo-page " + className} ref={node} hidden={!mounted}
      {...(!active ? { inert: "" } : {})}>
      {draw()}
    </div>
  );
}
