import { clamp, rubberBand } from "../motion/physics";

/**
 * 小球沿右边上下停在哪里。lift 是比默认位置（底栏上方）高出多少 px，默认位置就是最低处。
 * 只记在这台设备上：它跟屏幕有关，不和其他设置一起存到后端，后端也不认识这一项。
 */
const STORAGE_KEY = "aio-next-orb-lift";

/** 小球按钮的边长，里面看得见的小球是 52px */
export const ORB_BOX = 64;
/** 最高处离状态栏多远 */
const TOP_GAP = 8;
export const ORB_LIMIT_TOP = `calc(var(--nx-safe-t, 0px) + ${ORB_BOX + TOP_GAP}px)`;

/** 屏幕变矮、转向或状态栏变高时由样式兜底，记住的位置不变，变回来还在原处 */
export function orbBottom(lift: number): string {
  return `min(calc(98px + var(--as-lift, 0px) + ${lift}px), calc(100% - var(--nx-safe-t, 0px) - ${ORB_BOX + TOP_GAP}px))`;
}

export function dragLift(lift: number, dy: number, limit: number) {
  // 屏幕变矮后，手指抓到的是 CSS 夹住的位置。
  const raw = clamp(lift, 0, limit) - dy;
  const edge = clamp(raw, 0, limit);
  return edge + rubberBand(raw - edge, ORB_BOX / 2);
}

export function dropLift(position: number, limit: number, velocity: number) {
  // 速度只给收尾弹簧，避免快甩改变记住的位置或把球甩出边界。
  const lift = clamp(Math.round(position), 0, limit);
  return { lift, velocity: lift === 0 || lift === limit ? 0 : clamp(velocity, -200, 200) };
}

export function parseLift(text: string | null): number {
  const lift = text === null ? 0 : Number(text);
  return Number.isFinite(lift) && lift > 0 ? Math.round(lift) : 0;
}

export function readLift(): number {
  try {
    return parseLift(localStorage.getItem(STORAGE_KEY));
  } catch {
    return 0;
  }
}

export function saveLift(lift: number): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(Math.round(lift)));
  } catch {
    // 存不进去时只在这次打开期间有效
  }
}

/** 上滑多少算取消，见 gesture.ts 的 ORB_CANCEL_ON */
const CANCEL_TRAVEL = 84;
const EDGE = 12;

/**
 * 小球停得很高时，手指上面不够滑出取消的距离。按能滑的距离放大上滑量，滑到屏幕边之前一定够得着。
 * room 是按下点离屏幕上沿多远。
 */
export function swipeGain(room: number): number {
  return CANCEL_TRAVEL / Math.min(CANCEL_TRAVEL, Math.max(24, room - EDGE));
}
