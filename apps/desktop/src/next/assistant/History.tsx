import type { CSSProperties } from "react";
import type { SessionSummary } from "./client";
import { groupSessions, sessionTime } from "./format";
import { Icon } from "./icons";

interface HistoryProps {
  sessions: SessionSummary[] | null;
  current: string | null;
  now: Date;
  /** 输入框比一行高出多少，底部让出这么多 */
  grow?: number;
  onPick(session_id: string): void;
  onNew(): void;
}

const mask = "linear-gradient(180deg, transparent 0, #000 70px)";

// 列表有数据时才挂载，保持 ref 稳定，避免重新渲染打断用户向上翻阅。
function scrollToLatest(list: HTMLDivElement | null) {
  if (list) list.scrollTop = list.scrollHeight;
}

function SessionRow({
  session,
  active,
  now,
  order,
  onPick,
}: {
  session: SessionSummary;
  active: boolean;
  now: Date;
  order: number;
  onPick(session_id: string): void;
}) {
  return (
    <button
      type="button"
      onClick={() => onPick(session.session_id)}
      aria-current={active || undefined}
      className={`${order <= 8 ? "as-rise " : ""}flex min-h-[66px] flex-none flex-col justify-center gap-[7px] rounded-[16px] bg-white px-[14px] py-[11px] text-left text-[#141821] -outline-offset-2! shadow-[inset_0_0_0_1px_rgba(20,24,33,0.07)]`}
      style={{ "--i": Math.min(order, 8) } as CSSProperties}
    >
      <span className="flex w-full items-baseline gap-[10px]">
        <span className="min-w-0 flex-1 truncate text-[16px] leading-[1.35] font-semibold">{session.title}</span>
        {active ? (
          <span className="flex-none text-[12px] font-bold text-[var(--as-aci)]">正在聊</span>
        ) : (
          <span className="as-num flex-none text-[12px] text-[#646B78]">{sessionTime(session.updated_at, now)}</span>
        )}
      </span>
      {session.tags.length > 0 && (
        <span className="flex flex-wrap gap-[6px]">
          {session.tags.map((tag, i) => (
            <span
              key={i}
              className={`inline-flex h-[22px] items-center rounded-[11px] px-[8px] text-[12px] leading-none font-semibold ${
                tag.tone === "result"
                  ? "bg-[color-mix(in_srgb,var(--as-ac)_12%,#fff)] text-[var(--as-aci)]"
                  : "bg-[#141821]/6 text-[#4A5262]"
              }`}
            >
              {tag.label}
            </span>
          ))}
        </span>
      )}
    </button>
  );
}

export function History({ sessions, current, now, grow = 0, onPick, onNew }: HistoryProps) {
  let order = (sessions?.length ?? 0) - 1;
  return (
    <div className="absolute inset-x-[16px] top-[120px] flex flex-col gap-[8px]" style={{ bottom: 100 + grow }}>
      {sessions && sessions.length > 0 && (
        <div
          ref={scrollToLatest}
          className="as-scroll flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pt-[70px]"
          style={{ WebkitMaskImage: mask, maskImage: mask }}
        >
          <div className="mt-auto flex flex-none flex-col gap-[8px]">
            {groupSessions(sessions, now).map((group) => (
              <div key={group.label} className="flex flex-col gap-[8px]">
                <div className="px-[8px] pt-[6px] text-[13px] leading-[1.3] font-semibold text-[#4A5262]">
                  {group.label}
                </div>
                {group.sessions.map((session) => (
                  <SessionRow
                    key={session.session_id}
                    session={session}
                    active={session.session_id === current}
                    now={now}
                    order={order--}
                    onPick={onPick}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
      {sessions?.length === 0 && (
        <p className="mt-auto px-[8px] text-[14px] text-[#646B78]">还没有会话</p>
      )}
      <div className="flex flex-none items-center justify-between px-[6px] pt-[8px] first:mt-auto">
        <h2 className="m-0 text-[20px] leading-[1.2] font-bold">以前的会话</h2>
        <button
          type="button"
          onClick={onNew}
          className="inline-flex h-[44px] items-center gap-[6px] rounded-[22px] border border-white/95 bg-white/92 pr-[14px] pl-[12px] text-[15px] font-semibold text-[#141821] shadow-[0_10px_30px_rgba(24,39,75,0.09),0_1px_2px_rgba(24,39,75,0.05)]"
        >
          <Icon name="plus" size={18} weight={2.4} />
          <span>新会话</span>
        </button>
      </div>
    </div>
  );
}
