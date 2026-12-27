import type { ComponentPropsWithoutRef, ReactNode } from "react";

type DivProps = ComponentPropsWithoutRef<"div">;
type ButtonProps = ComponentPropsWithoutRef<"button">;

export function GlassCard({ className = "", ...props }: DivProps) {
  return <div className={"nx-glass rounded-[28px] p-[10px] " + className} {...props} />;
}

export function TaskShell({ className = "", style, ...props }: DivProps) {
  return (
    <div className={"flex min-h-[66px] items-center gap-[2px] rounded-[14px] bg-white py-[9px] pr-[14px] pl-1 " + className}
      style={{ boxShadow: "inset 0 0 0 1px rgb(20 24 33 / 0.07)", ...style }} {...props} />
  );
}

export function TaskText({ title, time, tag, color = "#4999DC", children }: {
  title: ReactNode; time?: string; tag?: string; color?: string; children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-[5px]">
      <div className="truncate text-[16px] leading-[1.35]">{title}</div>
      <div className="flex gap-[6px] overflow-hidden text-[12px] leading-none font-semibold whitespace-nowrap">
        {time && <span className="nx-num flex h-[22px] items-center rounded-full bg-[rgb(20_24_33/0.065)] px-2 text-[#3D4553]">{time}</span>}
        {tag && (
          <span className="flex h-[22px] items-center gap-[5px] rounded-full px-2 text-[var(--nx-ink-2)]"
            style={{ background: "color-mix(in srgb, " + color + " 10%, white)" }}>
            <span className="size-[6px] rounded-full" style={{ background: color }} />{tag}
          </span>
        )}
        {children}
      </div>
    </div>
  );
}

export function CheckBox({ checked = false, children, className = "", ...props }: ButtonProps & { checked?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label="完成" data-press="icon"
      className={"grid size-11 shrink-0 place-items-center " + className} {...props}>
      <span className="grid size-[22px] place-items-center rounded-[7px] border-2 border-[var(--nx-box)] text-white"
        style={checked ? { background: "var(--ac)", borderColor: "var(--ac)" } : undefined}>
        {children ?? (checked && <Glyph name="check" size={16} />)}
      </span>
    </button>
  );
}

export function RoundButton({ className = "", ...props }: ButtonProps) {
  return <button type="button" data-press="icon"
    className={"nx-glass grid size-[46px] shrink-0 place-items-center rounded-full " + className} {...props} />;
}

export function Pill({ active, className = "", ...props }: ButtonProps & { active?: boolean }) {
  return (
    <button type="button" aria-pressed={active}
      className={"inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded-full px-[14px] text-[15px] font-semibold " +
        (active ? "nx-btn-primary " : "border border-white/90 bg-white/[0.62] ") + className}
      {...props} />
  );
}

const paths = {
  trash: "M9 5V4a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 4v1h4a1.25 1.25 0 1 1 0 2.5H5A1.25 1.25 0 1 1 5 5zM6 9h12l-.8 10a2.4 2.4 0 0 1-2.4 2.2H9.2A2.4 2.4 0 0 1 6.8 19zm3.2 2.5v6h1.6v-6zm4 0v6h1.6v-6z",
  plus: "M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z",
  check: "M3 12l2-2 5 5 9-10 2 2-11 12z",
  chevron: "M5 10l1.8-1.8L12 13.4l5.2-5.2L19 10l-7 7z",
};

export function Glyph({ name, size = 22 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d={paths[name]} fillRule="evenodd" />
    </svg>
  );
}
