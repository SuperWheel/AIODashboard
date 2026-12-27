import { useCallback, useEffect, useRef, useState } from "react";
import type { ModelServiceSource, ModelSettings } from "./types";

/** 设置页的三行和子页共用这一份。 */
export function useModelSettings(source: ModelServiceSource) {
  const [settings, setSettings] = useState<ModelSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const asked = useRef(0);
  const shown = useRef(0);

  /** 连着点几下时，晚到的旧结果不盖掉新的。失败会照样抛出，由调用的地方提示。 */
  const apply = useCallback(async (request: Promise<ModelSettings>) => {
    const turn = ++asked.current;
    const next = await request;
    if (turn > shown.current) {
      shown.current = turn;
      setSettings(next);
    }
    return next;
  }, []);

  const reload = useCallback(() => {
    setFailed(false);
    apply(source.load()).catch(() => setFailed(true));
  }, [apply, source]);

  useEffect(reload, [reload]);

  return { settings, failed, apply, reload };
}

export type ModelSettingsState = ReturnType<typeof useModelSettings>;
