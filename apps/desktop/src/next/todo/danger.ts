import type { CSSProperties } from "react";

/** 删除按钮的红：整块匀净的颜色、顶边一丝高光、中性柔和投影，和选中的「全部」胶囊同一种画法。 */
export const DANGER: CSSProperties = {
  background: "#C64F3F",
  border: "1px solid transparent",
  boxShadow: "0 6px 14px rgb(24 39 75 / 0.12), inset 0 1px 0 rgb(255 255 255 / 0.3)",
  color: "#fff",
};
