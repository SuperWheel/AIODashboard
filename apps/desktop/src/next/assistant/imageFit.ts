/** 图片发送前要缩到多大：长边 2048 像素以内，768 KB 以内。后端按同样的数字检查。 */
export const MAX_SIDE = 2048;
export const MAX_IMAGE_BYTES = 768 * 1024;

const FIRST_QUALITY = 0.85;
const LOWEST_QUALITY = 0.45;
const QUALITY_STEP = 0.1;
/** 质量降到底还是太大，就把尺寸缩到这个比例再来 */
const SHRINK = 0.8;
/** 缩小以后不必再从最高质量试起，反正刚才已经超了 */
const QUALITY_AFTER_SHRINK = 0.65;
const SMALLEST_SIDE = 320;

export interface Attempt {
  width: number;
  height: number;
  quality: number;
}

const scaled = (width: number, height: number, ratio: number) => ({
  width: Math.max(1, Math.round(width * ratio)),
  height: Math.max(1, Math.round(height * ratio)),
});

/** 第一次导出用的尺寸和质量。小图不放大 */
export function firstAttempt(width: number, height: number): Attempt {
  return { ...scaled(width, height, Math.min(1, MAX_SIDE / Math.max(width, height))), quality: FIRST_QUALITY };
}

/** 上一次还是太大：先降质量，降到底再缩尺寸。返回 null 是缩到不能看了，放弃 */
export function nextAttempt({ width, height, quality }: Attempt): Attempt | null {
  const lower = Math.round((quality - QUALITY_STEP) * 100) / 100;
  if (lower >= LOWEST_QUALITY) return { width, height, quality: lower };
  if (Math.max(width, height) * SHRINK < SMALLEST_SIDE) return null;
  return { ...scaled(width, height, SHRINK), quality: QUALITY_AFTER_SHRINK };
}

/** 一直试到放得下为止。encode 是真正的画布导出 */
export async function encodeToFit<T extends { size: number }>(
  width: number,
  height: number,
  encode: (attempt: Attempt) => Promise<T>,
  limit = MAX_IMAGE_BYTES,
): Promise<T | null> {
  for (let attempt: Attempt | null = firstAttempt(width, height); attempt; attempt = nextAttempt(attempt)) {
    const result = await encode(attempt);
    if (result.size <= limit) return result;
  }
  return null;
}
