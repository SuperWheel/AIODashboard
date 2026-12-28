export const DURATION = {
  instant: 0, press: 90, fast: 140, base: 220, slow: 320, push: 400, reducedFade: 120,
  pressDelay: 50, clickGuard: 400, velocityWindow: 80, projection: 180,
} as const;

export const EASE = {
  out: "cubic-bezier(0.2, 0.8, 0.2, 1)",
  inOut: "cubic-bezier(0.4, 0, 0.2, 1)",
  in: "cubic-bezier(0.4, 0, 1, 1)",
  emphasized: "cubic-bezier(0.32, 0.72, 0, 1)",
} as const;

export type Spring = { stiffness: number; damping: number; mass: number };

export const SPRING = {
  gentle: { stiffness: 280, damping: 30, mass: 1 },
  snappy: { stiffness: 540, damping: 39, mass: 1 },
  sheet: { stiffness: 420, damping: 40, mass: 1.1 },
  press: { stiffness: 840, damping: 42, mass: 0.8 },
} as const satisfies Record<string, Spring>;

export const PAGE_SHIFT = 24;
export const STAGGER = { step: 28, maxTotal: 240 } as const;
export const SWIPE = {
  reveal: 120, full: 190, buttonSize: 48, inset: 8,
  single: { reveal: 64, full: 170 },
} as const;
export const LONG_PRESS_MS = 350;
export const DRAG_SLOP = 8;
export const PRESS_SLOP = 10;
