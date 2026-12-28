import { invoke, isTauri } from "@tauri-apps/api/core";

/**
 * 用系统浏览器打开网址。命令只收 https；http 交给链接自己跳转，
 * 安卓端会拦下跳转、转给系统浏览器，应用里的页面不动。
 */
export function browse(url: string): Promise<void> | null {
  return isTauri() && url.startsWith("https:") ? invoke("open_external", { url }) : null;
}
