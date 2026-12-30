import { useCallback, useRef, useSyncExternalStore } from "react";
import { PageStack } from "../../motion";
import { AskDialog } from "../../settings/Dialog";
import { inCalendarDetail } from "../../settings/catalog";
import { SYSTEM_CALENDAR } from "../types";
import { entryOf } from "./controller";
import { DetailPage, type DetailProps } from "./DetailPage";
import { clearText, hasDetail, stopText } from "./grants";
import { GrantSheet } from "./GrantSheet";
import { HubPage } from "./HubPage";
import { syncedStore } from "./synced";

/** 连接页和盖在它上面的详情，以及两页共用的抽屉和确认。返回键由设置页统一接。 */
export function HubStack({ onBack, ...props }: DetailProps & { onBack: () => void }) {
  const { hub, hubView, view, exportView, flash, onFlashed } = props;
  useSyncExternalStore(syncedStore.subscribe, syncedStore.getSnapshot, syncedStore.getSnapshot);
  const box = useRef<HTMLDivElement>(null);
  const entry = entryOf(hubView, hubView.detail);
  const open = !!entry && hasDetail(entry.phase);
  const ask = hubView.ask;
  const asked = entryOf(hubView, ask?.id);

  // 从详情回来，焦点回到刚才那一行。推完了连接页才能接焦点
  const refocus = useCallback((id: string) => {
    box.current?.querySelector<HTMLElement>(`[data-setting="connector_${id}"]`)?.focus({ preventScroll: true });
  }, []);

  // 详情里的行：没连过就没有详情，改成亮连接页里那一行
  const deep = !!flash && inCalendarDetail(flash);
  const outer = !deep ? flash : hubView.entries && !hubView.detail ? `connector_${SYSTEM_CALENDAR}` as const : null;

  return (
    <div ref={box} className="contents">
      <PageStack
        open={open}
        onBack={hub.closeDetail}
        base={
          <HubPage
            hub={hub} view={hubView} system={view} exportView={exportView}
            flash={outer} onFlashed={onFlashed} onBack={onBack}
          />
        }
      >
        {entry && (
          <DetailPage key={entry.id} {...props} entry={entry} flash={deep ? flash : null} onLeft={refocus} />
        )}
      </PageStack>
      <GrantSheet hub={hub} view={hubView} />
      <AskDialog
        open={ask?.kind === "stop"} title={`停用${asked?.name ?? ""}`} confirm="停用"
        onConfirm={() => void hub.confirmAsk()} onClose={hub.cancelAsk}
      >
        {asked && stopText(asked)}
      </AskDialog>
      <AskDialog
        open={ask?.kind === "clear"} title="断开并清除" confirm="断开并清除" danger
        onConfirm={() => void hub.confirmAsk()} onClose={hub.cancelAsk}
      >
        {ask && asked && clearText(asked, ask.writing)}
      </AskDialog>
    </div>
  );
}
