import type { AssistantError } from "./client";

export const MAX_TEXT_BYTES = 256 * 1024;
export const TEXT_ACCEPT =
  ".txt,.md,.csv,.json,.ics,text/plain,text/markdown,text/csv,application/json,text/calendar";

const EXTENSION = /\.(txt|md|csv|json|ics)$/i;
const TYPES = ["text/plain", "text/markdown", "text/csv", "application/json", "text/calendar"];

const failure = (code: string, message: string): AssistantError => ({ code, message });

function decode(bytes: Uint8Array, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** 按文件头和内容认编码：带标记的按标记，否则先试 UTF-8 再试 GB18030。认不出来返回 null */
export function decodeText(bytes: Uint8Array): string | null {
  const [a, b] = bytes;
  // Windows 记事本的「Unicode」
  const marked = a === 0xff && b === 0xfe ? "utf-16le" : a === 0xfe && b === 0xff ? "utf-16be" : null;
  const text = marked ? decode(bytes, marked) : decode(bytes, "utf-8") ?? decode(bytes, "gb18030");
  // 图片、压缩包改了扩展名，也可能碰巧解得开，但里面总有空字符
  return text === null || text.includes("\0") ? null : text;
}

/** 读出文本文件里的字。类型由扩展名或系统给的类型认，两样都不对就不收 */
export async function readTextFile(file: File): Promise<string> {
  if (!EXTENSION.test(file.name) && !TYPES.includes(file.type.split(";")[0])) {
    throw failure("attachment_invalid", "不支持这种文件");
  }
  if (file.size > MAX_TEXT_BYTES) throw failure("attachment_too_large", "超过 256 KB");
  const text = decodeText(new Uint8Array(await file.arrayBuffer()));
  if (text === null) throw failure("attachment_invalid", "认不出里面的文字");
  if (!text.trim()) throw failure("attachment_invalid", "文件是空的");
  return text;
}
