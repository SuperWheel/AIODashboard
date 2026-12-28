import { TrashIcon } from "../home/icons";
import { FloatBar, FloatCount } from "../motion/FloatBar";
import { DANGER } from "../todo/danger";

type DeleteBarProps = {
  count: number;
  unit: "项" | "个";
  label: string;
  onClick: () => void;
  className?: string;
};

export default function DeleteBar({ count, unit, label, onClick, className }: DeleteBarProps) {
  return (
    <FloatBar open={count > 0} className={className}>
      <button
        type="button"
        data-press="button"
        aria-label={label}
        onClick={onClick}
        className="box-border flex h-[52px] items-center gap-[8px] rounded-[26px] pr-[24px] pl-[20px] text-[16px] leading-none font-semibold whitespace-nowrap"
        style={DANGER}
      >
        <TrashIcon size={22} />
        <span>删除</span>
        <FloatCount value={count} />
        <span>{unit}</span>
      </button>
    </FloatBar>
  );
}
