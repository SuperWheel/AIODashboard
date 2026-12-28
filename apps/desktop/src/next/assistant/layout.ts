/** 一行能放下几个建议按钮。放不下的不显示，不换行也不压缩。 */
export function fitCount(widths: number[], available: number, gap: number): number {
  let used = 0;
  for (let i = 0; i < widths.length; i++) {
    used += widths[i] + (i > 0 ? gap : 0);
    if (used > available) return i;
  }
  return widths.length;
}

/** 输入框每行的高度 */
export const LINE = 21;
/** 最高 6.5 行：露出半行，看得出上面还有 */
const MAX_HEIGHT = LINE * 6.5;
/** 超过最高高度后上边距从 15.5px 收成 8px，文字一直排到「展开」下面 */
const OVER_PADDING = 7.5;

export interface ComposerFit {
  /** 文字区域的高度 */
  height: number;
  /** 超过了最高高度：出现「展开」，顶上的文字渐隐 */
  over: boolean;
  /** 整个输入框比一行时高出多少，上面的内容让出这么多 */
  grow: number;
}

/** 按文字的实际高度定输入框的高度 */
export function fitComposer(contentHeight: number): ComposerFit {
  if (contentHeight <= MAX_HEIGHT) {
    const height = Math.max(LINE, contentHeight);
    return { height, over: false, grow: height - LINE };
  }
  return { height: MAX_HEIGHT, over: true, grow: MAX_HEIGHT - LINE - OVER_PADDING };
}
