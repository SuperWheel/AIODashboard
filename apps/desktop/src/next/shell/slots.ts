import type { ReactNode } from "react";

/**
 * 助手挂载位。渲染在手机屏容器（position: relative，整屏大小）的最上层，
 * 在底栏之后，所以助手可以自己用 absolute 定位小球，也可以铺满整屏盖住底栏。
 */
export interface AssistantSlotProps {
  /** 打开应用内地址（见 next/links），认不出来返回 false */
  openLink: (url: string) => boolean;
  /** 助手写入或撤销之后调用：各页重新读取，设置也可能被它改了 */
  onDataChanged: () => void;
  /** 小球现在该不该露出来：子页面和面板打开时收起 */
  orb: boolean;
  /** 设置里的「长按小球说话」 */
  holdToTalk: () => boolean;
}

export type AssistantSlot = (props: AssistantSlotProps) => ReactNode;
