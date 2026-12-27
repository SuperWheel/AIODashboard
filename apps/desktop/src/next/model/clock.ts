let read = () => new Date();

/** 现在几点。界面里要「现在」「今天」都从这里拿，示例数据才能整体停在画板那一天。 */
export function currentTime(): Date {
  return read();
}

/** 只在启动点调用，且要在首次渲染之前。 */
export function setClock(next: () => Date): void {
  read = next;
}
