function keyboardHeight() {
  return parseFloat(document.documentElement.style.getPropertyValue("--aio-keyboard")) || 0;
}

function revealInput() {
  const input = document.activeElement;
  if (!(input instanceof HTMLElement) || !(input.matches("input, textarea") || input.isContentEditable)) return;
  const shell = input.closest("[data-next-shell]");
  if (!shell) return;
  const box = input.getBoundingClientRect();
  // 面板的滚动区可能比外壳更短，输入框还在屏内也可能被面板底部截住。
  for (let el = input.parentElement; el; el = el.parentElement) {
    if (el !== shell && !/^(auto|scroll)$/.test(getComputedStyle(el).overflowY)) continue;
    const visible = el.getBoundingClientRect();
    if (box.top < visible.top || box.bottom > visible.bottom) {
      input.scrollIntoView({ block: "nearest" });
      return;
    }
    if (el === shell) break;
  }
}

// 原生视口保持全高，浏览器不会替变矮的外壳滚动。下一帧再看当前焦点。
export function watchKeyboard() {
  let height = keyboardHeight();
  let frame = 0;
  function change() {
    const next = keyboardHeight();
    if (next === height) return;
    cancelAnimationFrame(frame);
    if (next > height) frame = requestAnimationFrame(revealInput);
    height = next;
  }
  window.addEventListener("aiokeyboard", change);
  return () => {
    window.removeEventListener("aiokeyboard", change);
    cancelAnimationFrame(frame);
  };
}
