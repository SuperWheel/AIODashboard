import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { SPRING, createSpringAnimation, useReducedMotion } from "../motion";

/** 输入框的底边离面板 12px，它自己离这一层的底边 28px */
const GAP = 12;
const COMPOSER_BOTTOM = 28;

/**
 * 加号菜单升起来时，把对话和输入框一起往上推到它上面，用的是面板同一个弹簧。
 * 对话的顶边不动，只是变矮；看到哪里还停在哪里，和弹出键盘时一样。
 */
export function useRaise(layer: RefObject<HTMLElement>, open: boolean, height: number) {
  const reduced = useReducedMotion();
  const [motion] = useState(() => createSpringAnimation(0));
  const current = useRef({ raise: 0, moving: false });

  useLayoutEffect(() => {
    const el = layer.current;
    if (!el) {
      motion.set(0);
      current.current = { raise: 0, moving: false };
      return;
    }
    const below = (el.offsetParent?.clientHeight ?? 0) - el.offsetTop - el.offsetHeight;
    const raise = open && height > 0 ? Math.max(0, height + GAP - COMPOSER_BOTTOM - below) : 0;
    const shown = current.current.raise;
    if (raise === shown) return;
    current.current.raise = raise;
    const log = el.querySelector<HTMLElement>(".as-log");
    const clip = log?.parentElement ?? null;
    // 只在起止处改布局，按距底部的距离还原阅读位置。
    const layout = (top: number) => {
      const left = log ? log.scrollHeight - log.scrollTop - log.clientHeight : 0;
      el.style.top = top ? `${top}px` : "";
      el.style.translate = top ? `0 ${-top}px` : "";
      if (log) log.scrollTop = log.scrollHeight - log.clientHeight - left;
    };
    // 面板自己在变高变矮时直接跟着，不再另起一段动画
    if (raise && shown && !current.current.moving) {
      motion.set(raise);
      layout(raise);
      return;
    }
    current.current.moving = true;
    // 全高视口保留上方的内容。三条轨道共用同一个 y，反向时渐隐线也停在原地。
    layout(0);
    motion.to(raise, SPRING.sheet, reduced, [
      [el, (y) => ({ translate: `0 ${-y}px` })],
      [clip, (y) => ({ translate: `0 ${y}px` })],
      [clip && log, (y) => ({ translate: `0 ${-y}px` })],
    ], () => {
      layout(raise);
      current.current.moving = false;
    });
  }, [layer, open, height, reduced, motion]);
  useLayoutEffect(() => () => void motion.stop(), [motion]);
  return current;
}
