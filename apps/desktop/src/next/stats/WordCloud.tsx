import { useMemo } from "react";
import { AreaFade } from "../motion";
import { usePlayKey } from "./playback";
import type { WordStat } from "./types";
import { CLOUD_HEIGHT, CLOUD_WIDTH, layoutWords, type WordTone } from "./cloud";

const TONES: Record<WordTone, string> = {
  deep: "var(--aci)",
  ink: "var(--nx-ink)",
  accent: "var(--ac)",
  slate: "color-mix(in srgb, var(--ac) 62%, #4a5a66)",
  soft: "color-mix(in srgb, var(--ac) 44%, #fff)",
  pale: "color-mix(in srgb, var(--ac) 24%, #dde3e8)",
};

export function WordCloud({ words }: { words: WordStat[] }) {
  const placed = useMemo(() => layoutWords(words), [words]);
  const top = [...words].sort((a, b) => b.count - a.count).slice(0, 7);
  return (
    <svg
      role="img"
      aria-label={`出现最多的词：${top.map((w) => w.text).join("、")}`}
      viewBox={`0 0 ${CLOUD_WIDTH} ${CLOUD_HEIGHT}`}
      width="100%"
      className="block overflow-hidden rounded-[14px]"
    >
      <AreaFade playKey={usePlayKey()} inView aria-hidden="true">
        {placed.map((word, i) => (
          <text
            key={i}
            transform={`translate(${word.x.toFixed(1)} ${word.y.toFixed(1)}) rotate(${word.rotate})`}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={word.size}
            fontWeight={word.size > 10 ? 800 : 700}
            fill={TONES[word.tone]}
          >
            {word.text}
          </text>
        ))}
      </AreaFade>
    </svg>
  );
}
