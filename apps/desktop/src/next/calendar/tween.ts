/** 松手后的回弹。只是最基本的缓动，合并时换成 next/motion 的组件。返回中止函数。 */
export function tween(
  from: number,
  to: number,
  onFrame: (value: number) => void,
  onDone: () => void,
  duration = 260,
): () => void {
  if (from === to || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    onDone();
    return () => {};
  }
  let frame = 0;
  const started = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, Math.max(0, (now - started) / duration));
    if (t === 1) {
      onDone();
      return;
    }
    onFrame(from + (to - from) * (1 - (1 - t) ** 3));
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => cancelAnimationFrame(frame);
}
