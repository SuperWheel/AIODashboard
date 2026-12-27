const held = new WeakMap<File, Promise<ArrayBuffer>>();

/** 选中时就开始读进内存。手机相册给的文件，到保存时可能已经读不到了。 */
export function holdBytes(file: File): void {
  const reading = file.arrayBuffer();
  reading.catch(() => {});
  held.set(file, reading);
}

/** 用提前读好的内容；当时没读成就现在再读一次。 */
export async function bytesOf(file: File): Promise<Uint8Array> {
  const buffer = await (held.get(file)?.catch(() => file.arrayBuffer()) ?? file.arrayBuffer());
  return new Uint8Array(buffer);
}
