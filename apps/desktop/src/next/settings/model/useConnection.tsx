import { useCallback, useEffect, useRef, useState } from "react";
import { Check } from "../../home/icons";
import { FAILURE_TEXT } from "./logic";
import type { ModelServiceSource, ServiceProbe } from "./types";

type Connection =
  | { state: "idle" }
  | { state: "testing" }
  | { state: "ok" }
  | { state: "failed"; text: string };

/** 测试连接：内容一改，上一次的结果就作废。 */
export function useConnection(source: ModelServiceSource) {
  const [connection, setConnection] = useState<Connection>({ state: "idle" });
  const turn = useRef(0);
  useEffect(
    () => () => {
      turn.current++;
    },
    [],
  );

  const reset = useCallback(() => {
    turn.current++;
    setConnection({ state: "idle" });
  }, []);
  const refuse = (text: string) => {
    turn.current++;
    setConnection({ state: "failed", text });
  };
  const run = async (probe: ServiceProbe) => {
    const mine = ++turn.current;
    setConnection({ state: "testing" });
    const result = await source
      .test(probe)
      .catch(() => ({ ok: false, failure: "unknown" }) as const);
    if (mine !== turn.current) return;
    setConnection(
      result.ok ? { state: "ok" } : { state: "failed", text: FAILURE_TEXT[result.failure] },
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
        onClick={onTest}
        className="h-[46px] flex-none rounded-[23px] bg-white px-[22px] text-[15px] font-semibold disabled:cursor-default disabled:text-[var(--nx-ink-3)]"
      >
        测试连接
      </button>
      <span
        role="status"
        className={`flex min-w-0 items-center gap-[6px] text-[14px] leading-[1.4] font-semibold ${
          connection.state === "ok"
            ? "text-[var(--aci)]"
            : connection.state === "failed"
              ? "text-[var(--nx-late)]"
              : "text-[var(--nx-ink-3)]"
        }`}
      >
        {testing && "正在连接"}
        {connection.state === "ok" && (
          <>
            <Check size={15} strokeWidth={3} />
            连接正常
          </>
        )}
        {connection.state === "failed" && connection.text}
      </span>
    </div>
  );
}
