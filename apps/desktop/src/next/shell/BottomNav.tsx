import type { ReactNode } from "react";
import { NavIconMotion } from "../motion";
import { PAGES, type PageKey } from "./pages";

/** 五个实心字形图标，path 与画板一致。 */
const GLYPHS: Record<PageKey, ReactNode> = {
  home: (
    <path
      d="M4.2 10.7 12 4.2l7.8 6.5V18.6a1.6 1.6 0 0 1-1.6 1.6h-3.5v-5.4H9.3v5.4H5.8a1.6 1.6 0 0 1-1.6-1.6z"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
  ),
  todo: (
    <path
      fillRule="evenodd"
      d="M7 3.600h10a3.400 3.400 0 0 1 3.400 3.400v10a3.400 3.400 0 0 1-3.400 3.400H7a3.400 3.400 0 0 1-3.400-3.400V7A3.400 3.400 0 0 1 7 3.600zM6.600 12.400l1.500-1.500 2.500 2.500 4.900-5.200 1.500 1.400-6.300 6.800z"
    />
  ),
  calendar: (
    <>
      <rect x="7.1" y="2.6" width="2.2" height="4.6" rx="1.1" />
      <rect x="14.7" y="2.6" width="2.2" height="4.6" rx="1.1" />
      <path
        fillRule="evenodd"
        d="M6.6 4.9h10.8A3.4 3.4 0 0 1 20.8 8.3v9.3a3.4 3.4 0 0 1-3.4 3.4H6.6a3.4 3.4 0 0 1-3.4-3.4V8.3a3.4 3.4 0 0 1 3.4-3.4zM6 10.2a.8.8 0 0 0 0 1.6h12a.8.8 0 0 0 0-1.6z"
      />
    </>
  ),
  stats: (
    <>
      <rect x="3.6" y="12" width="4.6" height="8.6" rx="1.8" />
      <rect x="9.7" y="4.2" width="4.6" height="16.4" rx="1.8" />
      <rect x="15.8" y="8.6" width="4.6" height="12" rx="1.8" />
    </>
  ),
  settings: (
    <path
      fillRule="evenodd"
      d="M10.3 2.9h3.4l.5 2.5 1.7.9 2.4-.9 1.7 2.9-1.9 1.7v2l1.9 1.7-1.7 2.9-2.4-.9-1.7.9-.5 2.5h-3.4l-.5-2.5-1.7-.9-2.4.9-1.7-2.9 1.9-1.7v-2L4 8.3l1.7-2.9 2.4.9 1.7-.9zM12 8.9a3.1 3.1 0 1 0 0 6.2 3.1 3.1 0 0 0 0-6.2z"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinejoin="round"
    />
  ),
};

export default function BottomNav({
  page,
  onNavigate,
}: {
  page: PageKey;
  onNavigate: (page: PageKey) => void;
}) {
  return (
    <nav
      aria-label="主导航"
      data-hide-on-keyboard
      className="absolute inset-x-0 bottom-0 box-border flex h-[var(--nx-nav-h)] items-start border-t border-white/95 bg-white/[0.76] px-[14px] pt-2 shadow-[0_-10px_30px_rgb(24_39_75/0.08)] backdrop-blur-[24px] backdrop-saturate-[1.6]"
    >
      {PAGES.map(({ key, label }) => {
        const active = key === page;
        return (
          <button
            key={key}
            data-press="icon"
            type="button"
            aria-label={label}
            aria-current={active ? "page" : undefined}
            onClick={() => onNavigate(key)}
            className="flex h-[58px] flex-1 items-center justify-center rounded-2xl"
            style={{ color: active ? "var(--ac)" : "var(--nx-idle)" }}
          >
            <NavIconMotion active={active}>
              <svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="currentColor">
                {GLYPHS[key]}
              </svg>
            </NavIconMotion>
          </button>
        );
      })}
    </nav>
  );
}
