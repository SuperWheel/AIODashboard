import type { ReactNode } from "react";
import type { PageKey } from "./pages";

/**
 * 助手挂载位。渲染在手机屏容器（position: relative，整屏大小）的最上层，
 * 在底栏之后，所以助手可以自己用 absolute 定位小球，也可以铺满整屏盖住底栏。
 */
export interface AssistantSlotProps {
  page: PageKey;
  /** 助手「跳转到指定页面」 */
  navigate: (page: PageKey) => void;
  /** 助手写入待办之后调用，各页立即重新读取 */
  onDataChanged: () => void;
  /** 小球现在该不该露出来：子页面和面板打开时收起 */
  orb: boolean;
}

export type AssistantSlot = (props: AssistantSlotProps) => ReactNode;
