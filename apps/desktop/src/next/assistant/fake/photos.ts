import type { RecentPhoto } from "../client";

/** 相册里的几张示例照片：上下两色的渐变，加几块像字的横条。内容不要紧，能分清是哪一张就行 */
const PHOTOS = [
  { width: 1536, height: 2048, from: "#D7F0E5", to: "#6DBE9C", bars: 6 },
  { width: 2048, height: 1536, from: "#DCEBFA", to: "#5E9FDB", bars: 0 },
  { width: 1536, height: 2048, from: "#FBE9D2", to: "#E0A25C", bars: 4 },
  { width: 2048, height: 1365, from: "#E9E3FA", to: "#8F79D6", bars: 0 },
  { width: 1200, height: 2048, from: "#F3F4F6", to: "#AEB6C2", bars: 9 },
  { width: 2048, height: 1536, from: "#FADFE3", to: "#D97386", bars: 3 },
  { width: 1536, height: 2048, from: "#E4F2D8", to: "#87B35B", bars: 5 },
];

function draw(index: number, longest: number): HTMLCanvasElement {
  const { width, height, from, to, bars } = PHOTOS[index];
  const scale = longest / Math.max(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const brush = canvas.getContext("2d")!;
  brush.scale(scale, scale);
  const sky = brush.createLinearGradient(0, 0, width * 0.3, height);
  sky.addColorStop(0, from);
  sky.addColorStop(1, to);
  brush.fillStyle = sky;
  brush.fillRect(0, 0, width, height);
  brush.fillStyle = "rgb(255 255 255 / 0.72)";
  if (bars === 0) {
    brush.beginPath();
    brush.arc(width * 0.68, height * 0.34, height * 0.13, 0, Math.PI * 2);
    brush.fill();
  }
  for (let i = 0; i < bars; i++) {
    brush.fillRect(width * 0.14, height * (0.2 + i * 0.075), width * (i % 3 === 2 ? 0.44 : 0.7), height * 0.034);
  }
  return canvas;
}

export const samplePhotos = (limit: number): RecentPhoto[] =>
  PHOTOS.slice(0, limit).map(({ width, height }, i) => ({
    photo_id: `photo${i + 1}`, width, height, thumbnail: draw(i, 256).toDataURL("image/jpeg", 0.8),
  }));

export async function samplePhoto(photo_id: string): Promise<Uint8Array> {
  const canvas = draw(Number(photo_id.slice("photo".length)) - 1, 2048);
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.9));
  return new Uint8Array(await blob.arrayBuffer());
}
