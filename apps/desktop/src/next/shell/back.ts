import { useEffect, useRef } from "react";

declare global {
  interface Window {
    /** 安卓的返回键和返回手势由 MainActivity 调到这里。返回 false 时应用退到后台。 */
    __aioBack?: () => boolean;
  }
}

const handlers: (() => void)[] = [];

/** 弹窗、菜单和面板都认 Esc，处理后会 preventDefault。事件要从最上层弹窗里发出，有草稿的面板才认。 */
function closeOverlay(): boolean {
  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"], [role="menu"]')]
    .filter((el) => !el.closest("[inert]"));
  const top = dialogs[dialogs.length - 1];
  const focused = document.activeElement;
  const target = top && !top.contains(focused) ? top : focused ?? document.body;
  return !target.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
}

/** 先关弹窗，再退最近打开的一层。没有可退的返回 false。 */
export function goBack(): boolean {
  if (closeOverlay()) return true;
  const last = handlers[handlers.length - 1];
  last?.();
  return last !== undefined;
}

/** 登记一层可退的界面，返回值用来注销。组件里用 useBack。 */
export function pushBack(handler: () => void): () => void {
  handlers.push(handler);
  return () => {
    handlers.splice(handlers.indexOf(handler), 1);
  };
}

/** active 期间，返回键先交给这一层。后打开的先退。 */
export function useBack(active: boolean, onBack: () => void): void {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  });
  useEffect(() => {
    if (active) return pushBack(() => latest.current());
  }, [active]);
}
