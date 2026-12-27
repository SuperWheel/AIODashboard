import { useCallback, useState } from "react";
import { Check } from "../../home/icons";
import { Presence } from "../../motion";
import { failureText } from "./logic";
import { focusSheet } from "./Sheet";
import type { ModelServiceSource, ServiceProbe } from "./types";

type Connection =
  | { state: "idle" }
  | { state: "testing" }
  | { state: "ok"; tools: boolean }
  | { state: "failed"; text: string };

/** 测试连接：内容一改，上一次的结果就作废。 */
export function useConnection(source: ModelServiceSource, turn: React.MutableRefObject<number>) {
  const [connection, setConnection] = useState<Connection>({ state: "idle" });

  const reset = useCallback(() => {
    turn.current++;
    setConnection({ state: "idle" });
  }, [turn]);
  const refuse = (text: string) => {
    turn.current++;
    setConnection({ state: "failed", text });
  };
  const run = async (probe: ServiceProbe) => {
    const mine = ++turn.current;
    setConnection({ state: "testing" });
    const result = await source
      .test(probe)
      .catch(() => ({ ok: false, failure: "unknown", http_status: null }) as const);
    if (mine !== turn.current) return;
    setConnection(
      result.ok
        ? { state: "ok", tools: result.tools_ok }
        : { state: "failed", text: failureText(result) },
    );
  };
  return { connection, reset, refuse, run };
}

export function ConnectionTest({
  connection,
  onTest,
}: {
  connection: Connection;
  onTest: () => void;
}) {
  const testing = connection.state === "testing";
  return (
    <div className="flex flex-none items-center gap-[12px]">
      <button
        type="button"
        disabled={testing}
        onClick={(event) => {
          focusSheet(event.currentTarget);
          onTest();
        }}
        className="h-[46px] flex-none rounded-[23px] bg-white px-[22px] text-[15px] font-semibold disabled:cursor-default disabled:text-[var(--nx-ink-3)]"
      >
        测试连接
      </button>
      <span role="status" className="min-w-0">
        <Presence
          as="span"
          key={connection.state}
          open={connection.state !== "idle"}
          appear
          className={`flex min-w-0 items-center gap-[6px] text-[14px] leading-[1.4] font-semibold ${
            connection.state === "ok"
              ? "text-[var(--aci)]"
              : connection.state === "failed"
                ? "text-[var(--nx-late)]"
                : "text-[var(--nx-ink-3)]"
          }`}
        >
          {testing && "正在连接"}
          {connection.state === "ok" && !connection.tools && (
            <span className="text-[var(--nx-ink-2)]">能连上，但可能出不了待办卡片</span>
          )}
          {connection.state === "ok" && connection.tools && (
            <>
              <Check size={15} strokeWidth={3} />
              连接正常
            </>
          )}
          {connection.state === "failed" && connection.text}
        </Presence>
      </span>
    </div>
  );
}
