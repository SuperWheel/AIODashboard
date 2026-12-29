const NOT_TYPED = ["checkbox", "radio", "range", "file", "color", "button", "submit", "reset", "image"];

function isTyping(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.matches("input")) return !NOT_TYPED.includes((el as HTMLInputElement).type);
  return el.matches("textarea") || el.isContentEditable;
}

function revealInput() {
  const input = document.activeElement;
  if (!isTyping(input)) return;
  const shell = input.closest("[data-next-shell]");
  if (!shell) return;
  const box = input.getBoundingClientRect();
  const keyboard = shell.getBoundingClientRect().bottom
    - (parseFloat(document.documentElement.style.getPropertyValue("--aio-keyboard")) || 0);
  // 面板的滚动区可能比键盘上沿更高，输入框没被键盘盖住也可能被面板底部截住。
  for (let el = input.parentElement; el; el = el.parentElement) {
    if (el !== shell && !/^(auto|scroll)$/.test(getComputedStyle(el).overflowY)) continue;
    const visible = el.getBoundingClientRect();
    if (box.top < visible.top || box.bottom > Math.min(visible.bottom, keyboard)) {
      input.scrollIntoView({ block: "nearest" });
      return;
    }
    if (el === shell) break;
  }
}

/**
 * 安卓外壳只报键盘有多高（--aio-ime，事件 aioime），网页让出多少（--aio-keyboard）在这里定，怎么让见 tokens.css。
 * 输入框一失焦就先放开，不等系统报收起，输入框和弹层能早一点落回原位。
 */
export function watchKeyboard() {
  const root = document.documentElement;
  let height = parseFloat(root.style.getPropertyValue("--aio-keyboard")) || 0;
  let reveal = 0;
  let moved = 0;
  function apply() {
    const ime = parseFloat(root.style.getPropertyValue("--aio-ime")) || 0;
    const next = isTyping(document.activeElement) ? ime : 0;
    if (next === height) return;
    cancelAnimationFrame(reveal);
    // 原生视口保持全高，浏览器不知道下面被键盘盖住了。下一帧再看当前焦点。
    if (next > height) reveal = requestAnimationFrame(revealInput);
    height = next;
    root.style.setProperty("--aio-keyboard", next + "px");
    root.toggleAttribute("data-aio-keyboard", next > 0);
    window.dispatchEvent(new Event("aiokeyboard"));
  }
  // 焦点换到另一个输入框时会先失焦，点「展开」时还会先经过按钮。等到画面更新前再看落在哪里
  function settle() {
    cancelAnimationFrame(moved);
    moved = requestAnimationFrame(apply);
  }
  apply();
  window.addEventListener("aioime", apply);
  // 弹层会拦住往上冒泡的焦点事件，要在捕获阶段听
  document.addEventListener("focusin", settle, true);
  document.addEventListener("focusout", settle, true);
  return () => {
    window.removeEventListener("aioime", apply);
    document.removeEventListener("focusin", settle, true);
    document.removeEventListener("focusout", settle, true);
    cancelAnimationFrame(reveal);
    cancelAnimationFrame(moved);
  };
}
