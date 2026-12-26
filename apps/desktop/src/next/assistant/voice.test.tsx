import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { arcGeometry } from "./arc";
import { bulgeOf } from "./gesture";
import type { VoiceState } from "./state";
import { ComposerVoiceScreen, formatElapsed, OrbVoiceScreen } from "./VoiceScreens";

const voice: VoiceState = {
  origin: "orb",
  started_at: 1000,
  transcript: { stable: "明天下午三点", partial: "跟导师开会" },
  dy: 0,
  release: "send",
  finishing: false,
};

function orb(overrides: Partial<VoiceState> = {}) {
  return renderToStaticMarkup(<OrbVoiceScreen voice={{ ...voice, ...overrides }} />);
}

function composer(overrides: Partial<VoiceState> = {}, width = 390) {
  return renderToStaticMarkup(
    <ComposerVoiceScreen voice={{ ...voice, origin: "composer", ...overrides }} width={width} />
  );
}

describe("formatElapsed", () => {
  it.each([
    [-1, "0:00"],
    [0, "0:00"],
    [6999, "0:06"],
    [59999, "0:59"],
    [60000, "1:00"],
    [125250, "2:05"],
    [3600000, "60:00"],
  ] as const)("将 %i 毫秒显示成 %s", (ms, expected) => {
    expect(formatElapsed(ms)).toBe(expected);
  });
});

describe("小球语音", () => {
  it("显示三圈波纹、26 根音量条和上滑提示", () => {
    const html = orb();
    expect(html.match(/as-ring/g)).toHaveLength(3);
    expect(html.match(/as-bar/g)).toHaveLength(26);
    expect(html).toContain("松开发送 · 上滑到 × 取消");
    expect(html).not.toContain("<img");
  });

  it("上滑取消只改变圆钮和底部提示", () => {
    const html = orb({ release: "cancel", dy: -90 });
    expect(html).toContain("正在听");
    expect(html).toContain("松开取消");
    expect(html).not.toContain("松开发送");
    expect(html).toContain("#FBEDE9");
    expect(html).toContain("scale(1.08)");
  });
});

describe("对话语音", () => {
  const hint = "松开发送 · 往左上滑取消 · 往右上滑编辑";

  it("平直时显示提示和 24 根音量条，取消和编辑两段均未挂载", () => {
    const html = composer();
    const arc = arcGeometry(358, 0);
    expect(html).toContain(hint);
    expect(html.match(/as-bar/g)).toHaveLength(24);
    expect(html).toContain(`d="${arc.bar}"`);
    expect(html).not.toContain(arc.cancel.path);
    expect(html).not.toContain(arc.edit.path);
    expect(html).not.toMatch(/>(取消|编辑)</);
    expect(html).toContain("bottom:136px");
  });

  it.each([-8.5, -16, -24, -36])("dy 为 %d 时提示、听写位置和弧线跟随鼓起进度", (dy) => {
    const bulge = bulgeOf(dy);
    const html = composer({ dy }, 360);
    const arc = arcGeometry(328, bulge);
    expect(html.includes(hint)).toBe(bulge < 0.5);
    expect(html.includes(arc.cancel.path)).toBe(bulge >= 0.02);
    expect(html.includes(arc.edit.path)).toBe(bulge >= 0.02);
    expect(html).toContain(`bottom:${136 + 64 * bulge}px`);
    expect(html).toContain(`d="${arc.bar}"`);
  });

  it("完全鼓起时使用画板宽度的三条路径，仍保留 24 根音量条", () => {
    const html = composer({ dy: -60 });
    const arc = arcGeometry(358, 1);
    expect(html).toContain(`d="${arc.bar}"`);
    expect(html).toContain(`d="${arc.cancel.path}"`);
    expect(html).toContain(`d="${arc.edit.path}"`);
    expect(html).toContain(">取消<");
    expect(html).toContain(">编辑<");
    expect(html.match(/as-bar/g)).toHaveLength(24);
    expect(html).toContain("bottom:200px");
    expect(html).not.toContain(hint);
  });

  it.each([
    ["send", "正在听", "#FFFFFF"],
    ["cancel", "松开取消", "#FBEDE9"],
    ["edit", "松开后编辑", "color-mix(in srgb, var(--as-ac) 16%, #FFFFFF)"],
  ] as const)("松手动作 %s 对应状态和高亮", (release, label, stroke) => {
    const html = composer({ dy: -60, release });
    expect(html).toContain(`>${label}<`);
    expect(html).toContain(`stroke="${stroke}"`);
    expect(html.includes("opacity:0.45")).toBe(release !== "send");
  });
});

describe.each([
  ["小球", orb],
  ["对话", composer],
] as const)("%s听写", (_, render) => {
  it("显示状态、两段文字和从开始时间算起的时长", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(65000);
    try {
      const html = render();
      expect(html).toContain('role="status"');
      expect(html).toContain("正在听");
      expect(html).toContain("明天下午三点");
      expect(html).toContain("跟导师开会");
      expect(html).toContain(">1:04<");
    } finally {
      clock.mockRestore();
    }
  });

  it("松手整理时停止圆点和全部音量条，整理文案优先", () => {
    const html = render({ finishing: true, release: "edit", dy: -60 });
    expect(html).toContain("正在整理");
    expect(html).not.toMatch(/正在听|松开后编辑/);
    expect(html.match(/animation-play-state:paused/g)).toHaveLength(
      (html.match(/as-bar/g) ?? []).length + 1
    );
  });
});
