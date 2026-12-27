export type FlipEntry<T> = { key: string; child: T; leaving?: boolean };

// 退场行留在原来的槽位，重新出现时直接接回同一个实例。
export function retainExits<T>(previous: FlipEntry<T>[], next: FlipEntry<T>[]) {
  const keys = new Set(next.map(row => row.key));
  const old = new Set(previous.map(row => row.key));
  if (previous.every(row => keys.has(row.key))) return next;
  // 忽略同帧新插入的行，避免把原有行误判为换位。
  const rows: FlipEntry<T>[] = [];
  let i = 0;
  for (const row of next) {
    if (old.has(row.key)) {
      while (i < previous.length && !keys.has(previous[i].key)) {
        rows.push({ ...previous[i++], leaving: true });
      }
      i++;
    }
    rows.push(row);
  }
  while (i < previous.length) rows.push({ ...previous[i++], leaving: true });
  return rows;
}

// 用同一帧的实际行高还原前后两种顺序，排除内部折叠、插入和退场引起的自然让位。
export function flipOffsets(previous: string[], next: string[], sizes: ReadonlyMap<string, number>) {
  const old = new Set(previous);
  const offsets = new Map<string, number>();
  let y = 0;
  for (const key of previous) {
    offsets.set(key, y);
    y += sizes.get(key) ?? 0;
  }
  y = 0;
  for (const key of next) {
    if (!old.has(key)) continue;
    offsets.set(key, (offsets.get(key) ?? 0) - y);
    y += sizes.get(key) ?? 0;
  }
  return offsets;
}
