import { useLayoutEffect, useRef, useState } from "react";
import { DURATION, SPRING, dragVelocity, useReducedMotion, useSpringValue, type DragSample } from "../motion";
import { MotionOrb } from "./Orb";
import { ORB_LIMIT_TOP, dragLift, dropLift, orbBottom, readLift, saveLift, swipeGain } from "./orbPlace";
import type { PressOutput } from "./gesture";
import { usePress } from "./usePress";

/** 右侧的助手小球：点一下打开，按住说话，上下拖动换位置。 */
export function OrbButton({
  voice,
  hidden,
  onPress,
  onOpen,
}: {
  voice: boolean;
  hidden: boolean;
  onPress(output: PressOutput): void;
  onOpen(): void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const range = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();
  const [place, setPlace] = useState(() => ({ lift: readLift(), velocity: 0 }));
  const lift = voice ? 0 : place.lift;
  const previous = useRef({ place, lift });
  const offset = useSpringValue(0, (y) => {
    if (button.current) button.current.style.translate = y === 0 ? "" : `0 ${y}px`;
  });
  const scale = useSpringValue(1, (value) => {
    if (button.current) button.current.style.scale = value === 1 ? "" : String(value);
  });

  useLayoutEffect(() => {
    // bottom 已切换到新落点，用反向位移保住上一帧的屏幕位置，语音中途结束也能接着走。
    const last = previous.current;
    previous.current = { place, lift };
    if (last.place === place && last.lift === lift) return;
    const limit = range.current?.getBoundingClientRect().height ?? 0;
    const delta = Math.min(lift, limit) - Math.min(last.lift, limit);
    offset.set(offset.get() + delta);
    offset.to(0, { spring: SPRING.press, velocity: last.place === place ? 0 : place.velocity });
  }, [lift, place, offset]);

  const gain = useRef(1);
  const samples = useRef<DragSample[]>([]);
  const drag = useRef<{ limit: number; offset: number; position: number } | null>(null);
  const press = usePress(
    (output) => onPress(output.type === "drag" ? { ...output, dy: output.dy * gain.current } : output),
    {
      onStart(e) {
        const top = e.currentTarget.offsetParent?.getBoundingClientRect().top ?? 0;
        gain.current = swipeGain(e.clientY - top);
        samples.current = [{ time: e.timeStamp, position: 0 }];
      },
      onChange(event, time) {
        if (event.type === "place") {
          if (!drag.current) {
            const limit = range.current?.getBoundingClientRect().height ?? 0;
            drag.current = { limit, offset: offset.get(), position: 0 };
            scale.to(1.06, { spring: SPRING.press });
          }
          const active = drag.current;
          active.position = dragLift(lift, event.dy + active.offset, active.limit);
          offset.set(Math.min(lift, active.limit) - active.position);
          const points = samples.current;
          points.push({ time, position: event.dy });
          while (time - points[0].time > DURATION.velocityWindow) points.shift();
          return;
        }
        const active = drag.current;
        if (!active) return;
        drag.current = null;
        const velocity = event.cancelled ? 0 : dragVelocity(samples.current);
        const next = dropLift(active.position, active.limit, velocity);
        saveLift(next.lift);
        // 卸载也会打断手势，此时只保存位置，不再启动新动画。
        if (!button.current) return;
        scale.to(1, { spring: SPRING.press });
        setPlace(next);
      },
    }
  );
  return (
    <>
      {/* 安全区和底栏高度都可能是 CSS 表达式，让浏览器算出实际可拖距离。 */}
      <span
        ref={range}
        aria-hidden="true"
        className="invisible pointer-events-none absolute w-0"
        style={{ top: ORB_LIMIT_TOP, bottom: orbBottom(0) }}
      />
      <button
        ref={button}
        type="button"
        {...press}
        // 指针操作已由 usePress 处理，这里只接键盘和读屏触发的点击
        onClick={(e) => {
          if (e.detail === 0) onOpen();
        }}
        aria-label="打开助手，长按可以语音输入"
        data-hide-on-keyboard
        tabIndex={hidden ? -1 : 0}
        className="absolute right-[14px] flex size-[64px] touch-none items-center justify-center rounded-full select-none"
        style={{
          bottom: orbBottom(lift),
          WebkitTouchCallout: "none",
          opacity: hidden ? 0 : 1,
          visibility: hidden ? "hidden" : "visible",
          transform: hidden ? "scale(0.8)" : "none",
          pointerEvents: hidden ? "none" : "auto",
          transition: reduced ? "none" : `opacity 180ms ease, transform 180ms ease, visibility 0s ${hidden ? "180ms" : "0s"}`,
        }}
      >
        <span
          aria-hidden="true"
          className="absolute top-[6px] left-[6px] size-[52px] rounded-full"
          style={{
            boxShadow:
              "0 8px 24px color-mix(in srgb, var(--as-ac) 32%, transparent), 0 1px 3px rgb(24 39 75 / 0.1)",
            transform: `scale(${voice ? 1.2308 : 1})`,
            transition: reduced ? "none" : "transform 420ms cubic-bezier(0.22, 0.7, 0.22, 1)",
          }}
        />
        <MotionOrb voice={voice} />
      </button>
    </>
  );
}
