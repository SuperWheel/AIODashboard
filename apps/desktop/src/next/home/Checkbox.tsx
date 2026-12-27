import { CheckDraw } from "../motion";

interface CheckboxProps {
  done: boolean;
  late?: boolean;
  size: "card" | "sub" | "detail";
  onToggle: (done: boolean) => void;
  label: string;
}

export function Checkbox({ done, late, size, onToggle, label }: CheckboxProps) {
  return (
    <button
      type="button"
      role="checkbox"
      data-press="icon"
      aria-checked={done}
      aria-label={`${done ? "取消完成" : "完成"}：${label}`}
      className={`flex size-[44px] flex-none items-center justify-center border-0 bg-transparent p-0 ${size === "detail" ? "-mt-[7px]" : ""}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle(!done);
      }}
    >
      <CheckDraw checked={done} size={size} tone={late ? "late" : "theme"} />
    </button>
  );
}

export default Checkbox;
