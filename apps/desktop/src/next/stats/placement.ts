/** 小窗的横向位置：尽量居中对着目标，靠边时整个往里收，尖角仍指着目标。 */
export function placePopover(
  anchor: number,
  popWidth: number,
  boundsWidth: number,
  overflow = 8,
): { left: number; arrow: number } {
  const min = popWidth / 2 - overflow;
  const max = boundsWidth - popWidth / 2 + overflow;
  const left = max < min ? boundsWidth / 2 : Math.min(max, Math.max(min, anchor));
  // 尖角不能跑到圆角外面
  const reach = popWidth / 2 - 18;
  return { left, arrow: Math.min(reach, Math.max(-reach, anchor - left)) };
}
