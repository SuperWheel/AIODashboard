import type { KeyboardEvent, PointerEvent } from "react";

/**
 * 打开加号菜单的按钮用。菜单关上时焦点回到按钮，浏览器会当成键盘操作画出焦点框；
 * 用手点的不画，用键盘的照常。
 */
export const openerProps = {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void (e.currentTarget.dataset.touched = ""),
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void delete e.currentTarget.dataset.touched,
  onKeyUp: (e: KeyboardEvent<HTMLElement>) => void delete e.currentTarget.dataset.touched,
};

/** 菜单占的是键盘的位置：先把键盘收起来，关掉菜单时焦点也回到这枚按钮 */
export function takeFocus(button: HTMLElement | null) {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  button?.focus({ preventScroll: true });
}
