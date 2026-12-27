import { useLayoutEffect, useRef, type PointerEvent, type MouseEvent, type Ref } from "react";

/**
 * 弹层公用的焦点和关闭逻辑：打开时把焦点移进来、关掉时还回去，Tab 只在弹层里走，
 * Esc 和点背景都关闭。
 */
export function useModal(onClose: () => void) {
  const panel = useRef<HTMLElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const pressedScrim = useRef(false);

  useLayoutEffect(() => {
    const previous = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    const animation = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? undefined
      : scrim.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
    return () => {
      animation?.cancel();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const dialog = panel.current;
      if (!dialog) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "Tab") {
        // 重试按钮或附件可能刚被移除，每次都按当前内容找焦点。
        event.preventDefault();
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]"));
        const index = controls.findIndex((control) => control === document.activeElement);
        const next = event.shiftKey
          ? controls[index - 1] ?? controls[controls.length - 1]
          : controls[index + 1] ?? controls[0];
        (next ?? dialog).focus();
      }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  return {
    panel,
    scrim: {
      ref: scrim as Ref<HTMLDivElement>,
      onPointerDown(event: PointerEvent) {
        pressedScrim.current = event.target === event.currentTarget && event.button === 0;
      },
      onPointerCancel() {
        pressedScrim.current = false;
      },
      onClick(event: MouseEvent) {
        if (event.target === event.currentTarget && pressedScrim.current) onClose();
        pressedScrim.current = false;
      },
    },
  };
}
