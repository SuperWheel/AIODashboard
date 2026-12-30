import { useState } from "react";
import { CalendarIcon } from "../../home/icons";
import { GroupIcon } from "../../settings/icons";
import { iconFor, ICONS } from "../icons";

const SHADOW = "0 1px 2px rgb(24 39 75 / 0.1), 0 4px 10px rgb(24 39 75 / 0.06)";

let preloaded = false;
/** 打开设置页时先把图读进来，进连接页时不闪 */
export function preloadIcons() {
  if (preloaded || typeof Image === "undefined") return;
  preloaded = true;
  for (const { default: src } of Object.values(ICONS)) new Image().src = src;
}

function Glyph({ name, size }: { name: string; size: number }) {
  if (name === "calendar") return <CalendarIcon size={size} />;
  return <GroupIcon group={name === "todo" ? "todo" : "system"} size={size} />;
}

/** 连接对应的应用图标。没有图片或图片没读出来时，画灰底和底栏同款字形。 */
export function AppIcon({ id, glyph, size }: { id: string; glyph: string; size: number }) {
  const src = iconFor(id);
  const [broken, setBroken] = useState<string | null>(null);
  const image = src !== null && broken !== src;
  return (
    <span
      aria-hidden="true"
      className={`box-border flex flex-none items-center justify-center overflow-hidden ${
        image ? "border border-[rgb(20_24_33/0.06)] bg-white" : "bg-[rgb(120_128_140/0.14)] text-[#7b8494]"
      }`}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.27), boxShadow: SHADOW }}
    >
      {image ? (
        <img
          src={src} alt="" decoding="sync" draggable={false} onError={() => setBroken(src)}
          className="block size-full object-cover"
        />
      ) : (
        <Glyph name={glyph} size={Math.round((size * 24) / 44)} />
      )}
    </span>
  );
}
