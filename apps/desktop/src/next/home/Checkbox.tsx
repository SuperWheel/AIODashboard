import { Check } from "./icons";

interface CheckboxProps {
  done: boolean;
  late?: boolean;
  size: "card" | "sub" | "detail";
  onToggle: (done: boolean) => void;
  label: string;
}

const sizes = {
  card: "size-[22px] rounded-[7px]",
  sub: "size-[20px] rounded-[6px]",
  detail: "size-[24px] rounded-[8px]",
};

export function Checkbox({ done, late, size, onToggle, label }: CheckboxProps) {
  const box = done
    ? "bg-[color-mix(in_srgb,var(--ac)_40%,#fff)] text-white"
    : [
        "border-2",
        late ? "border-[var(--nx-late-box)]" : "border-[var(--nx-box)]",
        size === "detail" ? "bg-white/85" : "bg-white",
      ].join(" ");

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={`${done ? "取消完成" : "完成"}：${label}`}
      className={`flex size-[44px] flex-none items-center justify-center border-0 bg-transparent p-0 ${size === "detail" ? "-mt-[7px]" : ""}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle(!done);
      }}
    >
      <span className={`flex items-center justify-center ${sizes[size]} ${box}`}>
        {done && <Check size={13} />}
      </span>
    </button>
  );
}

export default Checkbox;
