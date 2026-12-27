export type MotionHandle = { finished: Promise<boolean>; cancel(): void };
const running = new WeakMap<Element, MotionHandle>();

function snapshot(el: Element, frames: Keyframe[]) {
  const css = getComputedStyle(el);
  const current: Keyframe = {};
  for (const frame of frames) {
    for (const key of Object.keys(frame)) {
      if (key === "offset" || key === "easing" || key === "composite") continue;
      const property = key.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase());
      current[key] = css.getPropertyValue(property);
    }
  }
  return current;
}

/** 每个元素一个通道。单帧表示终点，反转时先读当前画面再取消旧动画。 */
export function animateTo(el: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions): MotionHandle {
  const previous = running.get(el);
  if (!el.animate || options.duration === 0 || !keyframes.length) {
    previous?.cancel();
    return { finished: Promise.resolve(true), cancel() {} };
  }
  const frames = keyframes.length === 1 ? [{}, ...keyframes] : [...keyframes];
  if (previous || keyframes.length === 1) frames[0] = snapshot(el, frames);
  previous?.cancel();

  const animation = el.animate(frames, { fill: "both", ...options });
  function clean() {
    if (running.get(el) !== handle) return;
    running.delete(el);
    animation.cancel();
  }
  const handle: MotionHandle = {
    cancel: clean,
    finished: animation.finished.then(() => {
      const completed = running.get(el) === handle;
      clean();
      return completed;
    }, () => {
      clean();
      return false;
    }),
  };
  running.set(el, handle);
  return handle;
}
