import { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useReducedMotion } from "./MotionRoot";
import {
  mountedPages, PAGE_DURATION, PageEntryContext, pageDirection, restingTrack, slideTrack, type PageEntry, type PageTrack,
} from "./pages";
import { EASE } from "./tokens";
import "./pages.css";

type SwitchState<K> = { page: K; track: PageTrack<K>; entry?: PageEntry };

type LayerProps = Omit<ComponentPropsWithoutRef<"div">, "children">;
export type PageSwitchProps<K extends string> = LayerProps & {
  page: K;
  order: readonly K[];
  keepAlive?: readonly K[];
  render: (key: K) => ReactNode;
};

/** 按底栏次序切换页面。例：<PageSwitch page={page} order={tabs} keepAlive={["home"]} render={view} /> */
export function PageSwitch<K extends string>({ page, order, keepAlive = [], render, ...props }: PageSwitchProps<K>) {
  const reduced = useReducedMotion();
  const node = useRef<HTMLDivElement>(null);
  const running = useRef<Animation>();
  const [state, setState] = useState<SwitchState<K>>(() => ({ page, track: restingTrack(page) }));
  const { track, entry } = state;
  const moving = track.from !== 0;

  useLayoutEffect(() => {
    if (state.page !== page) {
      const direction = pageDirection(order, state.page, page);
      // 直接读 WAAPI 已套用曲线的进度，不测量布局，也不逐帧更新 React。
      const progress = running.current?.effect?.getComputedTiming().progress ?? 0;
      setState({
        page,
        track: slideTrack(track, progress, page, reduced ? 0 : direction),
        entry: { direction, started: performance.now() },
      });
    } else if (reduced && moving) {
      setState({ page, track: restingTrack(page) });
    }
  }, [page, order, reduced, state, moving, track]);

  useLayoutEffect(() => {
    if (!moving) return;
    const el = node.current;
    const settle = () => setState({ page: state.page, track: restingTrack(state.page), entry });
    if (!el?.animate) {
      settle();
      return;
    }
    // 整排只开一条动画，反向时也不会有两页各自取样的误差。
    const animation = el.animate([
      { translate: track.from * 100 + "% 0" }, { translate: "0% 0" },
    ], { duration: PAGE_DURATION, easing: EASE.emphasized, fill: "both" });
    running.current = animation;
    animation.onfinish = () => {
      if (running.current === animation) flushSync(settle);
    };
    return () => {
      running.current = undefined;
      animation.onfinish = null;
      animation.cancel();
    };
  }, [state, track, entry, moving]);

  return (
    <div ref={node} className="mo-page-track" data-moving={moving || undefined} {...(moving ? { inert: "" } : {})}>
      {mountedPages(order, keepAlive, track.slots).map(key => {
        const slot = track.slots.get(key);
        const active = page === key && state.page === key;
        return (
          <PageEntryContext.Provider key={key} value={active ? entry : false}>
            <div {...props} className={"mo-page " + (props.className ?? "")} hidden={slot === undefined}
              style={slot ? { ...props.style, translate: slot * 100 + "% 0" } : props.style}
              {...(!active ? { inert: "" } : {})}>
              {render(key)}
            </div>
          </PageEntryContext.Provider>
        );
      })}
    </div>
  );
}
