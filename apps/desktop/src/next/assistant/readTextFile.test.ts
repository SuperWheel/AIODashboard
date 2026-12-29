import { describe, expect, it } from "vitest";
import { decodeText, MAX_TEXT_BYTES, readTextFile } from "./readTextFile";

const utf8 = (text: string) => new TextEncoder().encode(text);
/** 「课表」的 GB18030 */
const GB = [0xbf, 0xce, 0xb1, 0xed];

describe("认编码", () => {
  it.each<[string, Uint8Array, string | null]>([
    ["UTF-8", utf8("课表"), "课表"],
    ["UTF-8 带标记，标记不留在文字里", new Uint8Array([0xef, 0xbb, 0xbf, ...utf8("课表")]), "课表"],
    ["GB18030", new Uint8Array(GB), "课表"],
    ["UTF-16 小端", new Uint8Array([0xff, 0xfe, 0xfe, 0x8b, 0x68, 0x88]), "课表"],
    ["UTF-16 大端", new Uint8Array([0xfe, 0xff, 0x8b, 0xfe, 0x88, 0x68]), "课表"],
    ["改了扩展名的图片", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), null],
    ["解得开但有空字符", new Uint8Array([0x41, 0, 0x42]), null],
    ["空的", new Uint8Array(), ""],
  ])("%s", (_, bytes, text) => expect(decodeText(bytes)).toBe(text));
});

describe("读文件", () => {
  const file = (body: BlobPart, name: string, type = "") => new File([body], name, { type });

  it("扩展名或系统给的类型有一样对就收", async () => {
    expect(await readTextFile(file(new Uint8Array(GB), "课表.CSV"))).toBe("课表");
    expect(await readTextFile(file("{}", "没有扩展名", "application/json;charset=utf-8"))).toBe("{}");
  });

  it.each([
    ["别的类型", file("x", "a.pdf", "application/pdf"), "attachment_invalid", "不支持这种文件"],
    ["超过 256 KB", file("x".repeat(MAX_TEXT_BYTES + 1), "a.txt"), "attachment_too_large", "超过 256 KB"],
    ["认不出的编码", file(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]), "a.txt"), "attachment_invalid", "认不出里面的文字"],
    ["空文件", file(" \n", "a.txt"), "attachment_invalid", "文件是空的"],
  ])("%s：拒绝并说明", async (_, bad, code, message) => {
    await expect(readTextFile(bad)).rejects.toEqual({ code, message });
  });

  it("正好 256 KB 能收", async () => {
    expect(await readTextFile(file("x".repeat(MAX_TEXT_BYTES), "a.txt"))).toHaveLength(MAX_TEXT_BYTES);
  });
});
