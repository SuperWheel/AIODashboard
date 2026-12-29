import type { WordStat } from "./types";

export const CLOUD_WIDTH = 312;
export const CLOUD_HEIGHT = 158;

const MAX_SIZE = 34;
const MIN_SIZE = 10;
/** 空隙用重复的小词填满，从大到小一轮轮试 */
const FILL_SIZES = [13, 11, 10, 9, 8, 7];
const FILL_TRIES = 900;
const MAX_REPEATS = 5;
const MAX_WORDS = 40;

export type WordTone = "deep" | "ink" | "accent" | "slate" | "soft" | "pale";

const STRONG: WordTone[] = ["deep", "ink", "accent", "slate"];
const ALL: WordTone[] = ["deep", "ink", "accent", "slate", "accent", "deep", "soft", "pale"];

export interface PlacedWord {
  text: string;
  x: number;
  y: number;
  size: number;
  rotate: 0 | -90 | 45 | -45;
  tone: WordTone;
}

interface Box {
  x: number;
  y: number;
  halfW: number;
  halfH: number;
  cos: number;
  sin: number;
  /** 半对角线，离得够远时不用细算 */
  reach: number;
}

/** 固定种子的随机数：同样的词每次排出来都一样。 */
function seeded(text: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 估算文字宽度：汉字一个字宽，拉丁字母和数字大约 0.66。 */
export function textWidth(text: string, size: number): number {
  let em = 0;
  for (const char of text) em += char.charCodeAt(0) < 0x2e80 ? 0.66 : 1;
  return em * size;
}

export function wordSize(count: number, min: number, max: number): number {
  if (max <= min) return Math.round((MAX_SIZE + MIN_SIZE) / 2);
  return Math.round(MIN_SIZE + (MAX_SIZE - MIN_SIZE) * Math.sqrt((count - min) / (max - min)));
}

export function wordBox(word: Pick<PlacedWord, "text" | "x" | "y" | "size" | "rotate">): Box {
  const angle = (word.rotate * Math.PI) / 180;
  const halfW = textWidth(word.text, word.size) / 2 + 0.5;
  const halfH = word.size * 0.49 + 0.5;
  return {
    x: word.x,
    y: word.y,
    halfW,
    halfH,
    cos: Math.cos(angle),
    sin: Math.sin(angle),
    reach: Math.hypot(halfW, halfH),
  };
}

/** 两个转过角度的矩形是否重叠（分离轴）。 */
function projection(box: Box, ax: number, ay: number) {
  return box.halfW * Math.abs(box.cos * ax + box.sin * ay) +
    box.halfH * Math.abs(-box.sin * ax + box.cos * ay);
}

export function overlaps(a: Box, b: Box): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const reach = a.reach + b.reach;
  if (dx * dx + dy * dy >= reach * reach) return false;
  // 碰撞检测在最内层，避免为每次试排分配四组轴和闭包。
  return Math.abs(dx * a.cos + dy * a.sin) < projection(a, a.cos, a.sin) + projection(b, a.cos, a.sin) &&
    Math.abs(-dx * a.sin + dy * a.cos) < projection(a, -a.sin, a.cos) + projection(b, -a.sin, a.cos) &&
    Math.abs(dx * b.cos + dy * b.sin) < projection(a, b.cos, b.sin) + projection(b, b.cos, b.sin) &&
    Math.abs(-dx * b.sin + dy * b.cos) < projection(a, -b.sin, b.cos) + projection(b, -b.sin, b.cos);
}

function inside(box: Box): boolean {
  const w = box.halfW * Math.abs(box.cos) + box.halfH * Math.abs(box.sin);
  const h = box.halfW * Math.abs(box.sin) + box.halfH * Math.abs(box.cos);
  return (
    box.x - w >= 0 && box.x + w <= CLOUD_WIDTH && box.y - h >= 0 && box.y + h <= CLOUD_HEIGHT
  );
}

function pickRotation(roll: number): PlacedWord["rotate"] {
  if (roll < 0.58) return 0;
  if (roll < 0.78) return -90;
  return roll < 0.92 ? -45 : 45;
}

/**
 * 横向矩形词云。先把每个词按次数定大小，从中心沿椭圆螺旋往外找空位；
 * 再用重复的小词填满剩下的空隙，边上的允许被裁掉一部分。
 */
function* placeWords(words: WordStat[]): Generator<void, PlacedWord[]> {
  const sorted = words
    .filter((w) => w.text.trim() !== "" && w.count > 0)
    .sort((a, b) => b.count - a.count || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0))
    .slice(0, MAX_WORDS);
  if (sorted.length === 0) return [];

  const random = seeded(sorted.map((w) => `${w.text}:${w.count}`).join("|"));
  const max = sorted[0].count;
  const min = sorted[sorted.length - 1].count;
  const placed: PlacedWord[] = [];
  const boxes: Box[] = [];
  const tryPlace = (word: PlacedWord, whole: boolean) => {
    const box = wordBox(word);
    if (whole && !inside(box)) return false;
    for (const other of boxes) if (overlaps(box, other)) return false;
    placed.push(word);
    boxes.push(box);
    return true;
  };

  let tries = 0;
  words: for (const [i, { text, count }] of sorted.entries()) {
    let size = wordSize(count, min, max);
    // 最大的几个词横着放，一眼能读
    let rotate = i < 4 ? 0 : pickRotation(random());
    const tones = size >= 15 ? STRONG : ALL;
    const tone = i === 0 ? "deep" : i === 1 ? "ink" : tones[Math.floor(random() * tones.length)];
    const turn = random() * Math.PI * 2;
    for (; size >= 7; size -= 2, rotate = 0) {
      for (let step = 0; step < 900; step++) {
        if (++tries % 256 === 0) yield;
        const angle = turn + step * 0.31;
        const radius = step * 0.105;
        const x = CLOUD_WIDTH / 2 + radius * Math.cos(angle) * 1.75;
        const y = CLOUD_HEIGHT / 2 + radius * Math.sin(angle) * 0.88;
        if (tryPlace({ text, x, y, size, rotate, tone }, true)) continue words;
      }
    }
  }

  const repeats = new Map<string, number>();
  for (const size of FILL_SIZES) {
    for (let i = 0; i < FILL_TRIES; i++) {
      if (++tries % 256 === 0) yield;
      const { text } = sorted[Math.floor(random() * sorted.length)];
      const x = Math.round(random() * CLOUD_WIDTH * 2) / 2;
      const y = Math.round(random() * CLOUD_HEIGHT * 2) / 2;
      const rotate = pickRotation(random());
      const tone = ALL[Math.floor(random() * ALL.length)];
      const used = repeats.get(text) ?? 0;
      if (used >= MAX_REPEATS) continue;
      if (tryPlace({ text, x, y, size, rotate, tone }, false)) repeats.set(text, used + 1);
    }
  }
  return placed;
}

// 报告刷新会替换词数组，旧布局随旧数据回收。
const layouts = new WeakMap<WordStat[], PlacedWord[]>();

export function prepareWords(words: WordStat[]) {
  const work = placeWords(words);
  return (budget = Infinity) => {
    if (layouts.has(words)) return true;
    const start = performance.now();
    do {
      const result = work.next();
      if (result.done) {
        layouts.set(words, result.value);
        return true;
      }
    } while (performance.now() - start < budget);
    return false;
  };
}

export function layoutWords(words: WordStat[]): PlacedWord[] {
  if (!layouts.has(words)) prepareWords(words)();
  return layouts.get(words)!;
}
