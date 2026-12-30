import type { GroupKey } from "./catalog";

/** 分组图标：实心字形，和底部导航同一种画法，path 与画板一致。 */
const SHAPES: Record<GroupKey, string | string[]> = {
  sync: "M7 19.800a5 5 0 0 1-.900-9.920 6.400 6.400 0 0 1 12.300 1.100A4.500 4.500 0 0 1 17.500 19.800zM8.300 13.600l1.400-1.400 1.900 1.900 3.600-3.800 1.400 1.300-4.950 5.300z",
  appearance:
    "M12 3.400a8.600 8.600 0 1 0 0 17.200 8.600 8.600 0 0 0 0-17.200zM12 6.200v11.600a5.800 5.800 0 0 0 0-11.600z",
  assistant:
    "M12 2.800c.750 5.400 3.800 8.450 9.200 9.200-5.400.750-8.450 3.800-9.200 9.200-.750-5.400-3.800-8.450-9.200-9.200 5.400-.750 8.450-3.800 9.200-9.200z",
  todo: "M7 3.600h10a3.400 3.400 0 0 1 3.400 3.400v10a3.400 3.400 0 0 1-3.400 3.400H7a3.400 3.400 0 0 1-3.400-3.400V7A3.400 3.400 0 0 1 7 3.600zM6.600 12.400l1.500-1.500 2.500 2.500 4.900-5.200 1.500 1.400-6.300 6.800z",
  system: [
    "M13.900 4.300a4.100 4.100 0 0 1 5.800 5.800l-2.700 2.700a4.100 4.100 0 0 1-5.800 0 1.200 1.200 0 0 1 1.700-1.700 1.700 1.700 0 0 0 2.400 0l2.700-2.700a1.700 1.700 0 0 0-2.400-2.400l-.900.900a1.200 1.200 0 0 1-1.700-1.700z",
    "M10.100 19.700a4.100 4.100 0 0 1-5.800-5.800l2.700-2.700a4.100 4.100 0 0 1 5.800 0 1.200 1.200 0 0 1-1.700 1.700 1.700 1.700 0 0 0-2.400 0L6 15.600a1.700 1.700 0 0 0 2.400 2.400l.900-.900a1.200 1.200 0 0 1 1.700 1.700z",
  ],
  reminder: [
    "M12 3.200a6.100 6.100 0 0 0-6.100 6.100v3.300l-1.500 2.900a1.100 1.100 0 0 0 1 1.600h13.200a1.100 1.100 0 0 0 1-1.600l-1.500-2.900V9.300A6.100 6.100 0 0 0 12 3.200z",
    "M9.600 18.600h4.800a2.400 2.400 0 0 1-4.800 0z",
  ],
  about:
    "M12 3.400a8.600 8.600 0 1 0 0 17.200 8.600 8.600 0 0 0 0-17.200zM10.900 10.700h2.200v6.300h-2.200zM12 6.800a1.350 1.350 0 1 0 0 2.700 1.350 1.350 0 0 0 0-2.700z",
};

export function GroupIcon({ group, size }: { group: GroupKey; size: number }) {
  const star = group === "assistant";
  return (
    <svg
      aria-hidden="true"
      className="flex-none"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
    >
      {[SHAPES[group]].flat().map((d) => (
        <path
          key={d}
          fillRule="evenodd"
          d={d}
          stroke={star ? "currentColor" : undefined}
          strokeWidth={star ? 1.2 : undefined}
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}

export function SearchIcon() {
  return (
    <svg
      aria-hidden="true"
      className="flex-none"
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
    >
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4 4" />
    </svg>
  );
}
