import type { AssistantError } from "./client";
import { encodeToFit, type Attempt } from "./imageFit";

const failure = (code: string, message: string): AssistantError => ({ code, message });

/** 浏览器按拍摄时的方向摆正后再给出宽高和像素 */
async function decode(file: Blob): Promise<{ image: HTMLImageElement; release(): void }> {
  const url = URL.createObjectURL(file);
  const release = () => URL.revokeObjectURL(url);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("empty");
    return { image, release };
  } catch {
    release();
    throw failure("attachment_invalid", "读不出来");
  }
}

/** 用画布重画成 JPEG：缩小、摆正方向，拍摄地点等信息不会带过来。动图只留第一帧，透明处填白。 */
export async function prepareImage(file: Blob): Promise<Uint8Array> {
  const { image, release } = await decode(file);
  const canvas = document.createElement("canvas");
  try {
    const brush = canvas.getContext("2d");
    if (!brush) throw failure("attachment_invalid", "读不出来");
    const draw = ({ width, height, quality }: Attempt) => {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        brush.imageSmoothingQuality = "high";
        brush.fillStyle = "#fff";
        brush.fillRect(0, 0, width, height);
        brush.drawImage(image, 0, 0, width, height);
      }
      return new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(failure("attachment_invalid", "读不出来"))),
          "image/jpeg",
          quality,
        ),
      );
    };
    const blob = await encodeToFit(image.naturalWidth, image.naturalHeight, draw);
    if (!blob) throw failure("attachment_too_large", "图太大了");
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    // 手机上几张大图的像素能占几百 MB，不等垃圾回收
    canvas.width = canvas.height = 0;
    release();
  }
}
