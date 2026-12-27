import { expect, it, vi } from "vitest";
import { bytesOf, holdBytes } from "./fileBytes";

const picked = () => new File([new Uint8Array([1, 2])], "票.png");

it("选中后文件失效了，仍用当时读到的内容", async () => {
  const file = picked();
  holdBytes(file);
  file.arrayBuffer = () => Promise.reject(new Error("文件已失效"));
  expect(await bytesOf(file)).toEqual(new Uint8Array([1, 2]));
});

it("选中时没读成，保存时再读一次", async () => {
  const file = picked();
  const read = file.arrayBuffer.bind(file);
  file.arrayBuffer = vi.fn(read).mockRejectedValueOnce(new Error("还没下载好"));
  holdBytes(file);
  expect(await bytesOf(file)).toEqual(new Uint8Array([1, 2]));
});

it("两次都读不到就报错，不会存成空图片", async () => {
  const file = picked();
  file.arrayBuffer = () => Promise.reject(new Error("文件已失效"));
  holdBytes(file);
  await expect(bytesOf(file)).rejects.toThrow("文件已失效");
});
