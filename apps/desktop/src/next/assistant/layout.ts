/** 一行能放下几个建议按钮。放不下的不显示，不换行也不压缩。 */
export function fitCount(widths: number[], available: number, gap: number): number {
  let used = 0;
  for (let i = 0; i < widths.length; i++) {
    used += widths[i] + (i > 0 ? gap : 0);
    if (used > available) return i;
  }
  return widths.length;
}
