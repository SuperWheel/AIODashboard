import type { ReactNode } from "react";
import { Check } from "../../home/icons";
import { GroupIcon } from "../../settings/icons";

/** 画板里的主按钮：整块匀净的青玉色。高度、圆角和字号由用的地方写。 */
export const PRIMARY =
  "flex flex-none items-center justify-center bg-[color-mix(in_srgb,var(--ac)_62%,#4a5a66)] font-semibold leading-none whitespace-nowrap text-white disabled:cursor-default disabled:opacity-55";

/** 行尾 36px 高的胶囊。做成按钮时点击区补到 44 */
export const PILL = "relative flex h-[36px] flex-none items-center rounded-[18px] px-[15px] text-[14px] leading-none whitespace-nowrap";
export const PILL_HIT = "after:absolute after:-inset-[4px] disabled:cursor-default disabled:opacity-55";
export const PILL_ON = "bg-[color-mix(in_srgb,var(--ac)_13%,#fff)] font-semibold text-[var(--aci)]";
export const PILL_IDLE = "bg-[rgb(20_24_33/0.06)] font-medium text-[var(--nx-ink-3)]";

/** 琥珀色的「去开启」 */
export function FixButton({ label, disabled, onClick }: {
  /** 读屏时说清楚开的是哪一项 */
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button" aria-label={`去开启${label}`} disabled={disabled} onClick={onClick}
      className={`${PILL} ${PILL_HIT} bg-[color-mix(in_srgb,#b8791f_13%,#fff)] font-semibold text-[#8a5a12]`}
    >
      去开启
    </button>
  );
}

export function Dot({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true" className="mr-[6px] mb-[2px] inline-block size-[6px] rounded-full align-middle"
      style={{ background: color }}
    />
  );
}

/** 开了是绿勾，没开是琥珀色的叹号 */
export function GrantMark({ on }: { on: boolean }) {
  return on ? (
    <span
      aria-hidden="true"
      className="flex size-[24px] flex-none items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--ac)_62%,#4a5a66)] text-white"
    >
      <Check size={13} />
    </span>
  ) : (
    <span
      aria-hidden="true"
      className="flex size-[24px] flex-none items-center justify-center rounded-full text-[14px] leading-none font-extrabold text-[#8a5a12] shadow-[inset_0_0_0_2px_#b8791f]"
    >
      !
    </span>
  );
}

const GRANT_ICONS: Record<string, string> = {
  eye: "M12 5.200c4.400 0 7.900 2.800 9.400 6.800-1.500 4-5 6.800-9.400 6.800S4.100 16 2.600 12C4.100 8 7.600 5.200 12 5.200zm0 3.200a3.600 3.600 0 1 0 0 7.200 3.600 3.600 0 0 0 0-7.200z",
  pencil: "M4.600 19.400v-3.700l9.800-9.800a2.600 2.600 0 0 1 3.700 3.700l-9.800 9.800z",
};
export function GrantIcon({ name }: { name: string }) {
  const shape = GRANT_ICONS[name];
  return (
    <span aria-hidden="true" className="flex flex-none text-[var(--nx-ink-3)]">
      {shape ? (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
          <path fillRule="evenodd" d={shape} />
        </svg>
      ) : <GroupIcon group="system" size={22} />}
    </span>
  );
}

/** 卡片最上面那一行小标题，右边可以带字或按钮 */
export function CardHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="box-border flex min-h-[34px] items-center gap-[6px] pt-[4px] pr-[6px] pl-[10px] text-[var(--nx-ink-3)]">
      <h2 className="m-0 flex-1 text-[14px] leading-[1.2] font-semibold tracking-[0.2px]">{title}</h2>
      {children}
    </div>
  );
}

/** 用 Manrope 的数字 */
export const Num = ({ children }: { children: ReactNode }) => <span className="nx-num">{children}</span>;
