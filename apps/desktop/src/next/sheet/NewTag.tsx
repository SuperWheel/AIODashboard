import { useState } from "react";
import type { SheetTag } from "./types";
import { LineField } from "./ui";
import { TAG_NAME_MAX } from "./value";

/** 新标签可选的颜色，取设计稿里六个示例标签的配色。 */
export const TAG_COLORS = ["#4C97D8", "#C7772B", "#6A4FBE", "#C4588F", "#A3912C", "#109E94"];

/** 新标签填到一半的内容。放在外面，输入收起再展开时还在。重名时直接用已有的那个。 */
export function useNewTag(
  tags: readonly SheetTag[],
  onCreate: ((input: { name: string; color: string }) => Promise<SheetTag>) | undefined,
  onDone: (tag: SheetTag) => void,
) {
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const color = picked ?? TAG_COLORS.find((c) => !tags.some((t) => t.color === c)) ?? TAG_COLORS[0];

  const create = async () => {
    const text = name.trim();
    if (!text || state === "busy" || !onCreate) return;
    let tag = tags.find((t) => t.name === text);
    if (!tag) {
      setState("busy");
      try {
        tag = await onCreate({ name: text, color });
      } catch {
        setState("failed");
        return;
      }
    }
    setState("idle");
    setName("");
    setPicked(null);
    onDone(tag);
  };
  const rename = (text: string) => {
    setName(text);
    setState("idle");
  };
  return { name, color, state, rename, setColor: setPicked, create };
}

/** 名字和颜色。新建面板的「+ 新标签」和待办页的「添加标签」共用。 */
export function NewTagFields({ tag }: { tag: ReturnType<typeof useNewTag> }) {
  return (
    <div className="flex flex-col gap-[10px] px-[14px] py-[12px]">
      <LineField
        label="新标签的名字"
        placeholder="新标签叫什么"
        value={tag.name}
        maxLength={TAG_NAME_MAX}
        autoFocus
        onChange={tag.rename}
        onSubmit={() => void tag.create()}
        action="添加"
        disabled={!tag.name.trim() || tag.state === "busy"}
      />
      <div role="group" aria-label="新标签的颜色" className="flex pl-[1px]">
        {TAG_COLORS.map((c, i) => (
          <button
            key={c}
            type="button"
            data-press="icon"
            aria-label={`颜色 ${i + 1}`}
            aria-pressed={c === tag.color}
            onClick={() => tag.setColor(c)}
            className="flex h-[36px] w-[36px] items-center justify-center"
          >
            <span
              className="size-[20px] rounded-full"
              style={{ background: c, boxShadow: c === tag.color ? `0 0 0 2px #fff, 0 0 0 4px ${c}` : undefined }}
            />
          </button>
        ))}
      </div>
      {tag.state === "failed" && (
        <p role="alert" className="m-0 pl-[4px] text-[13px] text-[var(--nx-late)]">没建成，再试一次</p>
      )}
    </div>
  );
}
