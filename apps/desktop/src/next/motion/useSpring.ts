import { useLayoutEffect, useRef } from "react";
import { useReducedMotion } from "./MotionRoot";
import { springAt, springDuration } from "./physics";
import { SPRING, type Spring } from "./tokens";

export type SpringOptions = { velocity?: number; spring?: Spring; onRest?(): void };
export type SpringValue = {
  get(): number;
  velocity(): number;
  set(value: number): void;
  to(target: number, options?: SpringOptions): void;
  stop(): void;
};

type Change = (value: number, velocity: number) => void;

function createSpring(initial: number, current: { onChange: Change; reduced: boolean }) {
  let value = initial;
  let velocity = 0;
  let frame = 0;
  let finish: (() => void) | undefined;

  function stop() {
    cancelAnimationFrame(frame);
    finish = undefined;
    velocity = 0;
  }

  function set(next: number) {
    stop();
    value = next;
    current.onChange(value, 0);
  }

  const api: SpringValue = {
    get: () => value,
    velocity: () => velocity,
    set,
    stop,
    to(target, { spring = SPRING.snappy, velocity: speed = velocity, onRest } = {}) {
      stop();
      const from = value;
      const duration = current.reduced ? 0 : springDuration(spring, from, target, speed);
      const done = () => {
        set(target);
        onRest?.();
      };
      if (!duration) return done();
      finish = done;
      velocity = speed;
      const start = performance.now();
      function tick(now: number) {
        if (now - start >= duration) return done();
        ({ value, velocity } = springAt(spring, from, target, speed, (now - start) / 1000));
        frame = requestAnimationFrame(tick);
        current.onChange(value, velocity);
      }
      frame = requestAnimationFrame(tick);
    },
  };
  return { api, finish: () => finish?.() };
}

export function useSpringValue(initial: number, onChange: Change): SpringValue {
  const reduced = useReducedMotion();
  const current = useRef({ onChange, reduced });
  const spring = useRef<ReturnType<typeof createSpring>>();
  if (!spring.current) spring.current = createSpring(initial, current.current);
  const instance = spring.current;
  useLayoutEffect(() => {
    Object.assign(current.current, { onChange, reduced });
    if (reduced) instance.finish();
  }, [instance, onChange, reduced]);
  useLayoutEffect(() => instance.api.stop, [instance]);
  return instance.api;
}
