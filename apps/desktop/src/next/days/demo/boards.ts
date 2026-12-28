import { LONG_PRESS_MS } from "../../motion";
import { PULL_THRESHOLD } from "../../motion/pull";

/** 停在某块画板的状态：打开哪个页面、哪一天，再像用户一样点几下。 */
export interface Board {
  name: string;
  screen: "home" | "all" | "spec";
  today?: string;
  play?(phone: HTMLElement): Promise<void>;
}

const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function click(phone: HTMLElement, ...labels: string[]) {
  for (const label of labels) {
    // 全部特殊日页盖在总览上面时，两边都有同名卡片，取上面那张
    Array.from(phone.querySelectorAll<HTMLElement>(`[aria-label^="${label}"]`)).pop()!.click();
    await frame();
    await frame();
  }
}

export const BOARDS: Record<string, Board> = {
  GlassDays: { name: "卡片规格", screen: "spec" },
  GlassHome: { name: "总览里的一排", screen: "home" },
  GlassHomeDaysEnd: {
    name: "拉到最右",
    screen: "home",
    async play(phone) {
      // 入口要拉过末尾才出现，这里停在手指按住不放的样子
      const row = phone.querySelector<HTMLElement>(".mo-pullrow-viewport")!;
      const fire = (type: string, target: EventTarget, x: number) =>
        target.dispatchEvent(new PointerEvent(type, {
          bubbles: true, isPrimary: true, pointerId: 7, pointerType: "touch", clientX: x, clientY: 0,
        }));
      const capture = row.setPointerCapture;
      row.setPointerCapture = (id) => { if (id !== 7) capture.call(row, id); };
      fire("pointerdown", row, 999);
      for (const x of [900, 999 - (row.scrollWidth - row.clientWidth) - PULL_THRESHOLD]) fire("pointermove", window, x);
    },
  },
  GlassDaysAll: { name: "全部特殊日", screen: "all" },
  GlassDaysNew: { name: "新建菜单", screen: "all", play: (p) => click(p, "新建特殊日") },
  GlassDaysSort: {
    name: "拖动排序",
    screen: "all",
    async play(phone) {
      const tile = phone.querySelector('[data-day-id="spring"]')!;
      await Promise.allSettled(tile.getAnimations().map((animation) => animation.finished));
      const from = tile.getBoundingClientRect();
      const fire = (type: string, target: EventTarget, x: number, y: number) =>
        target.dispatchEvent(new PointerEvent(type, {
          bubbles: true, isPrimary: true, pointerId: 7, pointerType: "touch", clientX: x, clientY: y,
        }));
      // 合成指针不能被浏览器捕获，只在这块静态画板上跳过它。
      const grid = tile.closest<HTMLElement>(".mo-sort")!;
      const capture = grid.setPointerCapture;
      grid.setPointerCapture = (id) => { if (id !== 7) capture.call(grid, id); };
      try {
        fire("pointerdown", tile, from.left + 80, from.top + 60);
        await wait(LONG_PRESS_MS);
        await frame();
      } finally {
        grid.setPointerCapture = capture;
      }
      // 画板里的卡片比第 2 格偏左 14、偏上 16
      fire("pointermove", window, from.left + 80 - 14, from.top + 60 - 142 - 16);
    },
  },
  GlassDaysPick: {
    name: "选首页卡片",
    screen: "all",
    play: (p) =>
      click(p, "选择显示在首页的卡片", "生日：妈妈生日", "倒数日：开题答辩", "倒数日：开题答辩", "生日：妈妈生日", "倒数日：CPA"),
  },
  GlassDaysDelete: {
    name: "选择删除",
    screen: "all",
    play: (p) => click(p, "删除特殊日", "倒数日：开题答辩", "生日：奶奶生日"),
  },
  GlassDayCard: { name: "贺卡 · 纪念日", screen: "home", play: (p) => click(p, "纪念日：在一起") },
  GlassDayCardBirthday: { name: "贺卡 · 生日", screen: "home", play: (p) => click(p, "生日：妈妈生日") },
  GlassDayCardCountdown: { name: "贺卡 · 倒数日", screen: "home", play: (p) => click(p, "倒数日：开题答辩") },
};
