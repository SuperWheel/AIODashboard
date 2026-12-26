/** 决定启动时进哪套界面。规则见 docs/plans/2026-12-26-mobile-home-shell.md。 */
export type ShellKind = "next" | "classic";

const STORAGE_KEY = "aio-shell";

export function isMobileUserAgent(ua: string): boolean {
  return /Android|iPhone|iPad|iPod/i.test(ua);
}

export function resolveShell(input: {
  mobile: boolean;
  /** 地址栏 ?shell=，开发和截图用 */
  query: string | null;
  stored: string | null;
}): ShellKind {
  // 手机端没有经典界面，任何设置都不能把人带过去
  if (input.mobile) return "next";
  if (input.query === "next" || input.query === "classic") return input.query;
  if (input.stored === "next" || input.stored === "classic") return input.stored;
  return "classic";
}

export function currentShell(): ShellKind {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    // 存储不可用时按缺省处理
  }
  return resolveShell({
    mobile: isMobileUserAgent(navigator.userAgent),
    query: new URLSearchParams(window.location.search).get("shell"),
    stored,
  });
}

/** 两套界面互不引用，整页重载最干净：旧界面的插件与定时器会一起停掉。 */
export function switchShell(kind: ShellKind): void {
  localStorage.setItem(STORAGE_KEY, kind);
  const url = new URL(window.location.href);
  url.searchParams.delete("shell");
  window.location.replace(url);
}
