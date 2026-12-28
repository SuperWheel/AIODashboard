/** 标准界面字形，路径与设计稿画板一致。插画和小球素材在 ./assets。 */
const PATHS = {
  history: ["M4.5 12a7.5 7.5 0 1 0 2.4-5.5", "M4 4.5v3.5h3.5", "M12 8.5V12l2.5 1.7"],
  plus: ["M12 5v14M5 12h14"],
  enter: ["M19 5v6a3 3 0 0 1-3 3H6", "M10 10l-4 4 4 4"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  arrow: ["M5 12h14M13 6l6 6-6 6"],
  chevron: ["M9 6l6 6-6 6"],
  lock: [
    "M7.5 10.5h9A2.5 2.5 0 0 1 19 13v4.500A2.5 2.5 0 0 1 16.500 20h-9A2.5 2.5 0 0 1 5 17.500V13a2.5 2.5 0 0 1 2.5-2.500z",
    "M8 10.500V8a4 4 0 0 1 8 0v2.500",
  ],
  close: ["M6.5 6.5l11 11M17.5 6.5l-11 11"],
  up: ["M6 15l6-6 6 6"],
  down: ["M6.5 9.5L12 15l5.5-5.5"],
  copy: [
    "M11 8.500h6A2.500 2.500 0 0 1 19.500 11v6A2.500 2.500 0 0 1 17 19.500h-6A2.500 2.500 0 0 1 8.500 17v-6A2.500 2.500 0 0 1 11 8.500z",
    "M15.500 8.500V7a2.500 2.500 0 0 0-2.500-2.500H7A2.500 2.500 0 0 0 4.500 7v6A2.500 2.500 0 0 0 7 15.500h1.500",
  ],
  text: ["M5.500 7.500V5.500h13v2", "M12 5.500v13", "M9.500 18.500h5"],
  upLeft: ["M17 17L7 7", "M7 15V7h8"],
  upRight: ["M7 17L17 7", "M9 7h8v8"],
} as const;

export function Icon({
  name,
  size,
  weight,
}: {
  name: keyof typeof PATHS;
  size: number;
  weight: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={weight}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="flex-none"
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
