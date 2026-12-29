import { useLayoutEffect, useRef } from "react";
import { useReducedMotion } from "./MotionRoot";
import { advanceClock, springAt, springDuration, springKeyframes } from "./physics";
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

export function createSpring(initial: number, current: { onChange: Change; reduced: boolean }) {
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
      let clock: ReturnType<typeof advanceClock> | undefined;
      function tick(now: number) {
        clock = advanceClock(clock, now);
        if (clock.elapsed >= duration) return done();
        ({ value, velocity } = springAt(spring, from, target, speed, clock.elapsed / 1000));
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

export type Track = [Element | null, (value: number) => Keyframe];

// animateTo 不暴露 currentTime。各层在同一任务中启动，用主动画的时间接续位置和速度。
export function createSpringAnimation(initial: number) {
  let state = { value: initial, velocity: 0 };
  let interrupt: (() => void) | undefined;

  function stop() {
    interrupt?.();
    interrupt = undefined;
    return state;
  }

  function set(value: number, velocity = 0) {
    stop();
    state = { value, velocity };
  }

  function to(target: number, spring: Spring, reduced: boolean, tracks: Track[], onRest?: (animated: boolean) => void) {
    const { value, velocity } = stop();
    if (reduced || !tracks[0]?.[0]?.animate || (value === target && !velocity)) {
      set(target);
      onRest?.(false);
      return;
    }
    const { values, duration } = springKeyframes(spring, value, target, velocity);
    const animations = tracks.flatMap(([node, frame]) =>
      node ? [node.animate(values.map(frame), { duration, fill: "both" })] : []);
    const master = animations[0];
    const clear = () => animations.forEach(animation => animation.cancel());
    const cancel = () => {
      const ms = Number(master.currentTime ?? 0);
      state = ms >= duration ? { value: target, velocity: 0 } : springAt(spring, value, target, velocity, ms / 1000);
      clear();
    };
    interrupt = cancel;
    void master.finished.then(() => {
      if (interrupt !== cancel) return;
      interrupt = undefined;
      state = { value: target, velocity: 0 };
      clear();
      onRest?.(true);
    }, () => {});
  }

  return { set, stop, to };
}
