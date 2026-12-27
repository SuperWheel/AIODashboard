import type { AccentKey, Preferences } from "./types";

const STORAGE_KEY = "aio-next-preferences";

export const DEFAULTS: Preferences = {
  accent: "green",
  theme: "light",
  hold_to_talk: true,
  assistant_host: "server",
  week_start: 0,
  late_reminder: true,
};

const ALLOWED: { [K in keyof Preferences]: readonly Preferences[K][] } = {
  accent: ["green", "blue", "amber", "graphite"],
  theme: ["light", "dark", "system"],
  hold_to_talk: [true, false],
  assistant_host: ["server", "device"],
  week_start: [0, 6],
  late_reminder: [true, false],
};

/** 存的内容可能来自旧版本或被改坏，不认识的取值一律回到默认。 */
export function parsePreferences(text: string | null): Preferences {
  let stored: unknown = null;
  try {
    stored = text ? JSON.parse(text) : null;
  } catch {
    // 当作没存过
  }
  const values = (typeof stored === "object" && stored !== null ? stored : {}) as Partial<
    Record<keyof Preferences, unknown>
  >;
  const pick = <K extends keyof Preferences>(key: K): Preferences[K] =>
    ALLOWED[key].find((v) => v === values[key]) ?? DEFAULTS[key];
  return {
    accent: pick("accent"),
    theme: pick("theme"),
    hold_to_talk: pick("hold_to_talk"),
    assistant_host: pick("assistant_host"),
    week_start: pick("week_start"),
    late_reminder: pick("late_reminder"),
  };
}

export function readPreferences(): Preferences {
  try {
    return parsePreferences(localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULTS;
  }
}

export function savePreferences(preferences: Preferences): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // 存不进去时只在这次打开期间有效
  }
}

export const ACCENTS: { key: AccentKey; name: string; color: string }[] = [
  { key: "green", name: "翠绿", color: "#059669" },
  { key: "blue", name: "湖蓝", color: "#2F7FD8" },
  { key: "amber", name: "琥珀", color: "#C7772B" },
  { key: "graphite", name: "石墨", color: "#4A5262" },
];

/** 换主题色时要跟着变的令牌，算法和设计画布一致；翠绿就是 tokens.css 里的原值。 */
export function accentCss(accent: AccentKey): string {
  const color = ACCENTS.find((a) => a.key === accent)?.color;
  if (!color || accent === "green") return "";
  const channels = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const mix = (to: number, ratio: number) =>
    `rgb(${channels.map((v) => Math.round(v + (to - v) * ratio)).join(" ")})`;
  // 选择器写两遍，优先级盖过 tokens.css，和样式表的加载先后无关
  return `.nx.nx {
  --ac: ${color};
  --aci: ${mix(0, 0.26)};
  --nx-bg-top: ${mix(255, 0.86)};
  background:
    radial-gradient(70% 34% at 92% 0%, rgb(${channels.join(" ")} / 0.154) 0%, transparent 100%),
    radial-gradient(60% 30% at 0% 12%, rgb(56 152 236 / 0.098) 0%, transparent 100%),
    linear-gradient(180deg, var(--nx-bg-top) 0%, var(--nx-bg) 56%);
}`;
}

/** 启动时和换颜色时调用。 */
export function applyAccent(accent: AccentKey = readPreferences().accent): void {
  const id = "nx-accent";
  let style = document.getElementById(id);
  if (!style) {
    style = document.createElement("style");
    style.id = id;
    document.head.append(style);
  }
  style.textContent = accentCss(accent);
}
