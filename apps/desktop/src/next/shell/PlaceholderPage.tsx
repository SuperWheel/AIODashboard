import type { ReactNode } from "react";

/** 四个还没评审的页面先占位，不照画板实现。 */
export default function PlaceholderPage({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <main className="nx-scroll absolute inset-0 flex flex-col items-start gap-3 overflow-y-auto px-[22px] pb-[110px] pt-[var(--nx-top)]">
      <h1 className="m-0 text-[28px] font-bold leading-[1.2]">{title}</h1>
      <p className="m-0 text-[15px] leading-[1.6] text-[var(--nx-ink-3)]">这一页还在设计。</p>
      {children}
    </main>
  );
}
