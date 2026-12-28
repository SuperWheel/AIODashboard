import { useEffect, useRef, useState } from "react";
import { ARC_HEIGHT, BAR_HEIGHT, LOBE_THICKNESS, arcGeometry, type ArcGeometry } from "./arc";
import wave from "./assets/orb-wave.png";
import { bulgeOf, type Release } from "./gesture";
import { Icon } from "./icons";
import type { VoiceState } from "./state";

// 每项为画板上从左到右的高度（px）和动画延迟（秒）。
const ORB_BARS = [
  [6, 0.21], [6, 0.49], [6, 0.33], [6, 0.54], [44, 0.52], [34, 0.01],
  [52, 0.42], [34, 0.21], [44, 0.42], [52, 0.49], [26, 0.58], [12, 0.21],
  [12, 0.78], [34, 0.35], [8, 0.6], [8, 0.14], [34, 0.04], [52, 0.03],
  [52, 0.24], [34, 0.65], [26, 0.64], [26, 0.36], [52, 0.52], [12, 0.79],
  [8, 0.03], [26, 0.2],
] as const;

const COMPOSER_BARS = [
  [18, 0.78], [18, 0.41], [24, 0.17], [24, 0.43], [24, 0.71], [6, 0.4],
  [9, 0.08], [30, 0.57], [24, 0.88], [18, 0.59], [24, 0.59], [24, 0.01],
  [24, 0.06], [6, 0.17], [9, 0.54], [18, 0.29], [24, 0.76], [24, 0.21],
  [13, 0.45], [30, 0.08], [30, 0.25], [24, 0.9], [6, 0.64], [13, 0.68],
] as const;

export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function Timer({ started_at, finishing }: Pick<VoiceState, "started_at" | "finishing">) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    if (finishing) return;
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [started_at, finishing]);

  return (
    <span className="as-num flex-none text-[15px] font-bold">
      {formatElapsed(now - started_at)}
    </span>
  );
}

function Meter({ voice, orb = false }: { voice: VoiceState; orb?: boolean }) {
  const bars = orb ? ORB_BARS : COMPOSER_BARS;
  return (
    <>
      <Timer started_at={voice.started_at} finishing={voice.finishing} />
      <span
        aria-hidden="true"
        className={`flex min-w-0 flex-1 items-center justify-between overflow-hidden ${orb ? "h-[56px]" : "h-[40px]"}`}
      >
        {bars.map(([height, delay], index) => (
          <span
            key={index}
            className={`flex-none animate-[as-bar_0.9s_ease-in-out_infinite] bg-(--as-ac) ${orb ? "w-[4px] rounded-[2px]" : "w-[3px] rounded-[1.5px]"}`}
            style={{
              height,
              opacity: orb && index < 4 ? 0.45 : 1,
              animationDelay: `${delay}s`,
              animationPlayState: voice.finishing ? "paused" : undefined,
            }}
          />
        ))}
      </span>
    </>
  );
}

const STATUS = { send: "正在听", cancel: "松开取消", edit: "松开后编辑" };

function Dictation({
  voice,
  bottom,
  release = "send",
}: {
  voice: VoiceState;
  bottom: number;
  release?: Release;
}) {
  const { transcript, finishing } = voice;
  const cancel = !finishing && release === "cancel";
  return (
    <div className="absolute inset-x-[24px] flex flex-col gap-[10px]" style={{ bottom }}>
      <div
        role="status"
        className="flex items-center gap-[8px] text-[14px] leading-[1.3] font-semibold transition-colors duration-[160ms]"
        style={{ color: cancel ? "#B23A22" : "var(--as-aci)" }}
      >
        <span
          aria-hidden="true"
          className="size-[8px] animate-[as-dot_1.2s_ease-in-out_infinite] rounded-full transition-colors duration-[160ms]"
          style={{
            backgroundColor: cancel ? "#B23A22" : "var(--as-ac)",
            animationPlayState: finishing ? "paused" : undefined,
          }}
        />
        <span>{finishing ? "正在整理" : STATUS[release]}</span>
      </div>
      <div className="flex max-h-[5lh] min-h-[1lh] flex-col justify-end overflow-hidden text-[25px] leading-[1.42]">
        <p className="m-0 flex-none font-semibold whitespace-pre-wrap text-[#141821] [overflow-wrap:anywhere]">
          {transcript.stable}
          <span className="text-[#646B78]">{transcript.partial}</span>
        </p>
      </div>
    </div>
  );
}

const RINGS = [
  { size: 196, border: 20, fill: 2, delay: 0.8 },
  { size: 148, border: 32, fill: 4, delay: 0.4 },
  { size: 102, border: 48, fill: 5, delay: 0 },
];

export function OrbVoiceScreen({ voice }: { voice: VoiceState }) {
  const cancel = voice.release === "cancel";
  return (
    <div className="as-fade pointer-events-none absolute inset-x-0 top-0 bottom-[var(--as-lift)]">
      {RINGS.map(({ size, border, fill, delay }) => (
        <span
          key={size}
          aria-hidden="true"
          className="absolute box-border animate-[as-ring_2.4s_ease-out_infinite] rounded-full border-[1.5px]"
          style={{
            right: 46 - size / 2,
            bottom: 130 - size / 2,
            width: size,
            height: size,
            borderColor: `color-mix(in srgb, var(--as-ac) ${border}%, transparent)`,
            backgroundColor: `color-mix(in srgb, var(--as-ac) ${fill}%, transparent)`,
            animationDelay: `${delay}s`,
          }}
        />
      ))}
      <Dictation voice={voice} bottom={318} />
      <span
        aria-hidden="true"
        className="as-glass absolute right-[22px] bottom-[236px] flex size-[48px] items-center justify-center rounded-full text-[#4A5262] transition-[background-color,color,transform] duration-[160ms]"
        style={cancel ? { backgroundColor: "#FBEDE9", color: "#B23A22", transform: "scale(1.08)" } : undefined}
      >
        <Icon name="close" size={20} weight={2.2} />
      </span>
      <div className="absolute right-[98px] bottom-[102px] left-[24px] flex h-[56px] items-center gap-[12px] text-[#141821]">
        <Meter voice={voice} orb />
      </div>
      <p className="absolute inset-x-0 bottom-[40px] m-0 text-center text-[14px] leading-[1.4] text-[#4A5262]">
        {cancel ? "松开取消" : "松开发送 · 上滑到 × 取消"}
      </p>
    </div>
  );
}

function useSmoothedBulge(target: number) {
  const [bulge, setBulge] = useState(target);
  const motion = useRef({ value: target, target, frame: null as number | null });

  useEffect(() => {
    const state = motion.current;
    return () => {
      if (state.frame !== null) window.cancelAnimationFrame(state.frame);
      state.frame = null;
    };
  }, []);

  useEffect(() => {
    const state = motion.current;
    state.target = target;
    // 连续移动只更新目标，避免高频输入反复取消尚未执行的帧。
    if (state.frame !== null || state.value === target) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reduced.matches) {
      state.value = target;
      setBulge(target);
      return;
    }
    let previous = performance.now();
    function step() {
      const now = performance.now();
      const remaining = (state.value - state.target) * Math.exp(-(now - previous) / 70);
      previous = now;
      const done = reduced.matches || Math.abs(remaining) < 0.001;
      state.value = done ? state.target : state.target + remaining;
      setBulge(state.value);
      state.frame = done ? null : window.requestAnimationFrame(step);
    }
    state.frame = window.requestAnimationFrame(step);
  }, [target]);

  return bulge;
}

function SwipeOptions({
  arc,
  bulge,
  release,
}: {
  arc: ArcGeometry;
  bulge: number;
  release: Release;
}) {
  return (
    <div
      className="absolute inset-0 [filter:drop-shadow(0_8px_16px_rgba(24,39,75,0.1))_drop-shadow(0_1px_2px_rgba(24,39,75,0.06))]"
      style={{ opacity: bulge, transform: `translateY(${10 * (1 - bulge)}px)` }}
    >
      {(["cancel", "edit"] as const).map((action) => {
        const { path, label } = arc[action];
        const active = release === action;
        const cancel = action === "cancel";
        const highlight = cancel ? "#FBEDE9" : "color-mix(in srgb, var(--as-ac) 16%, #FFFFFF)";
        return (
          <div
            key={action}
            className="absolute inset-0 transition-[opacity,color] duration-[160ms]"
            style={{
              opacity: active || release === "send" ? 1 : 0.45,
              color: cancel ? "#B23A22" : active ? "var(--as-aci)" : "#141821",
            }}
          >
            <svg aria-hidden="true" width="100%" height="100%" className="absolute inset-0 overflow-visible">
              <path
                d={path}
                fill="none"
                stroke={active ? highlight : "#FFFFFF"}
                strokeOpacity={active ? 1 : 0.94}
                strokeWidth={LOBE_THICKNESS}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="transition-[stroke,stroke-opacity] duration-[160ms]"
              />
            </svg>
            <span
              className="absolute flex items-center gap-[8px] text-[16px] leading-none font-bold whitespace-nowrap"
              style={{
                left: label.x,
                top: label.y,
                transform: `translate(-50%, -50%) rotate(${label.angle}deg)`,
              }}
            >
              {cancel && <Icon name="upLeft" size={18} weight={2.4} />}
              <span>{cancel ? "取消" : "编辑"}</span>
              {!cancel && <Icon name="upRight" size={18} weight={2.4} />}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function ComposerVoiceScreen({ voice, width }: { voice: VoiceState; width: number }) {
  const bulge = useSmoothedBulge(bulgeOf(voice.dy));
  const barWidth = width - 32;
  const arc = arcGeometry(barWidth, bulge);
  const flat = 1 - bulge;
  return (
    <div className="as-fade pointer-events-none absolute inset-0">
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 bottom-[calc(-1*var(--as-lift))] bg-[rgba(244,246,248,0.78)] backdrop-blur-[14px] backdrop-saturate-[1.2]"
      />
      <Dictation voice={voice} bottom={136 + 64 * bulge} release={voice.release} />
      {bulge < 0.5 && (
        <p
          className="absolute inset-x-0 bottom-[92px] m-0 text-center text-[13px] leading-[1.4] text-[#4A5262]"
          style={{ opacity: 1 - 2 * bulge }}
        >
          松开发送 · 往左上滑取消 · 往右上滑编辑
        </p>
      )}
      <div className="absolute bottom-[28px] left-[16px]" style={{ width: barWidth, height: ARC_HEIGHT }}>
        {bulge >= 0.02 && <SwipeOptions arc={arc} bulge={bulge} release={voice.release} />}
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 rounded-[27px] shadow-[0_10px_30px_color-mix(in_srgb,var(--as-ac)_18%,transparent),0_1px_2px_rgba(24,39,75,0.05)]"
          style={{ height: BAR_HEIGHT, opacity: flat }}
        />
        <svg
          aria-hidden="true"
          width={barWidth}
          height={ARC_HEIGHT}
          viewBox={`0 0 ${barWidth} ${ARC_HEIGHT}`}
          className="absolute inset-0 overflow-visible"
        >
          <path
            d={arc.bar}
            stroke="#FFFFFF"
            strokeOpacity={0.95}
            strokeWidth={1}
            fill="color-mix(in srgb, var(--as-ac) 13%, #FFFFFF)"
            style={{
              filter: `drop-shadow(0 10px 20px color-mix(in srgb, var(--as-ac) ${18 * bulge}%, transparent))`,
            }}
          />
        </svg>
        {/* 平直态画板的 1px 内边框占据内容宽度，鼓起后边框只由 SVG 描绘。 */}
        <div
          className="absolute bottom-0 flex items-center gap-[12px] pr-[7px] pl-[18px] text-(--as-aci)"
          style={{ left: flat, right: flat, height: BAR_HEIGHT }}
        >
          <Meter voice={voice} />
          <img
            aria-hidden="true"
            src={wave}
            alt=""
            draggable={false}
            width={40}
            height={40}
            className="as-orb-tint block size-[40px] flex-none"
          />
        </div>
      </div>
    </div>
  );
}
