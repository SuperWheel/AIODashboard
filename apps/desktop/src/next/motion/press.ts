import { springKeyframes } from "./physics";
import { DURATION, EASE, LONG_PRESS_MS, PRESS_SLOP, SPRING } from "./tokens";

const scales = { card: 0.98, row: 0.99, button: 0.95, icon: 0.88 };
export type PressKind = keyof typeof scales | "none";
const selector = [
  "[data-press]", "button", "a[href]", '[role="button"]', '[role="checkbox"]',
  '[role="switch"]', '[role="tab"]', '[role="menuitem"]', '[role="option"]', "summary",
].join(",");

function findTarget(root: HTMLElement, target: EventTarget | null) {
  // Assistant.tsx 的 .as-root 包含浮球和对话层，它们自带手势反馈；里面的卡片用 data-press-scope="on" 单独打开。
  if (!(target instanceof Element)) return;
  const scope = target.closest(".as-root, [data-press-scope]");
  if (scope && scope.getAttribute("data-press-scope") !== "on") return;
  const el = target.closest(selector);
  if (!el || !root.contains(el) || el.matches(':disabled, [disabled], [aria-disabled="true"], [data-press="none"]')) return;
  return el;
}

const release = springKeyframes(SPRING.press, 1, 0);

export function attachPress(root: HTMLElement, reduced: boolean) {
  const binding = new AbortController();
  const capture = { capture: true, signal: binding.signal };
  const animations = new Map<Element, Animation>();
  let cancel: (() => void) | undefined;

  function press(el: Element, pointer?: PointerEvent) {
    cancel?.();
    if (!el.animate) return;
    const active = new AbortController();
    const options = { capture: true, signal: active.signal };
    let delay: number | undefined;
    let down: Animation | undefined;
    let frame: (amount: number) => Keyframe;

    function begin() {
      if (!root.contains(el)) return;
      const css = getComputedStyle(el);
      const previous = animations.get(el);
      const current = { scale: css.scale, filter: css.filter, opacity: css.opacity };
      previous?.cancel();
      const glass = [css.backdropFilter, css.getPropertyValue("-webkit-backdrop-filter")]
        .some(value => value && value !== "none");
      const kind = el.getAttribute("data-press");
      const scale = scales[kind as keyof typeof scales] ?? scales.button;
      const base = parseFloat(css.scale) || 1;
      const opacity = Number(css.opacity);
      const filter = css.filter === "none" ? "" : css.filter + " ";
      const darken = kind === "row" ? 0.09 : 0.06;
      frame = amount => ({
        ...(!reduced && { scale: base * (1 + (scale - 1) * amount) }),
        ...(glass ? { opacity: opacity * (1 - 0.08 * amount) } :
          { filter: filter + "brightness(" + (1 - darken * amount) + ")" }),
      });
      const first = previous ? {
        ...(!reduced && { scale: current.scale }),
        ...(glass ? { opacity: current.opacity } : { filter: current.filter }),
      } : frame(0);
      down = el.animate([first, frame(1)], {
        duration: DURATION.press, easing: EASE.out, fill: "both",
      });
      animations.set(el, down);
    }

    function end(aborted: boolean) {
      active.abort();
      window.clearTimeout(delay);
      cancel = undefined;
      if (!aborted && !down) begin();
      if (!down) return;
      const held = down;
      function back() {
        if (animations.get(el) !== held) return;
        const first = frame(1);
        if (aborted && held.playState !== "finished") {
          const css = getComputedStyle(el);
          if ("scale" in first) first.scale = css.scale;
          if ("filter" in first) first.filter = css.filter;
          if ("opacity" in first) first.opacity = css.opacity;
        }
        held.cancel();
        if (!root.contains(el)) {
          animations.delete(el);
          return;
        }
        const ease = aborted || reduced;
        const frames = ease ? [first, frame(0)] : release.values.map(frame);
        const animation = el.animate(frames, ease
          ? { duration: DURATION.press, easing: EASE.out }
          : { duration: release.duration });
        animations.set(el, animation);
        const cleanup = () => {
          if (animations.get(el) === animation) animations.delete(el);
          animation.cancel();
        };
        void animation.finished.then(cleanup, cleanup);
      }
      if (aborted || held.playState === "finished") back();
      else void held.finished.then(back, () => {});
    }

    cancel = () => end(true);
    const finish = () => end(false);
    if (!pointer) return finish();
    const { pointerId, clientX, clientY, pointerType } = pointer;
    if (pointerType === "touch" || pointerType === "pen") delay = window.setTimeout(begin, DURATION.pressDelay);
    else begin();
    window.addEventListener("pointermove", e => {
      if (e.pointerId === pointerId && Math.hypot(e.clientX - clientX, e.clientY - clientY) > PRESS_SLOP) end(true);
    }, options);
    window.addEventListener("pointerup", e => {
      if (e.pointerId === pointerId) finish();
    }, options);
    window.addEventListener("pointercancel", e => {
      if (e.pointerId === pointerId) end(true);
    }, options);
    window.addEventListener("scroll", cancel, options);
    window.addEventListener("blur", cancel, { signal: active.signal });
    window.addEventListener("contextmenu", cancel, options);
    // 长按只在被弹层遮住时回弹，普通按钮按住多久都应保持。
    const timer = window.setTimeout(() => {
      const check = () => {
        if (!root.contains(el) || !el.contains(document.elementFromPoint(clientX, clientY))) end(true);
      };
      const observer = new MutationObserver(check);
      observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["inert", "hidden"] });
      active.signal.addEventListener("abort", () => observer.disconnect());
      check();
    }, LONG_PRESS_MS);
    active.signal.addEventListener("abort", () => window.clearTimeout(timer));
  }

  root.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    const el = findTarget(root, event.target);
    if (el) press(el, event);
  }, capture);
  root.addEventListener("keydown", event => {
    if (event.repeat || event.isComposing || (event.target as Element).closest?.("input, textarea, [contenteditable]") || (event.key !== "Enter" && event.key !== " ")) return;
    const el = findTarget(root, event.target);
    if (el) press(el);
  }, capture);
  return () => {
    binding.abort();
    cancel?.();
    animations.forEach(animation => animation.cancel());
    animations.clear();
  };
}
