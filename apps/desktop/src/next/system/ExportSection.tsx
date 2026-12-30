import type { ReactNode } from "react";
import { Collapse } from "../motion";
import { Section } from "../settings/model/choices";
import type { RowKey } from "../settings/catalog";
import { LinkRow, Row, RowValue } from "../settings/rows";
import type { Exporting, ExportView } from "./exporting";
import { accountText, countText, pauseText, ringText } from "./exportText";
import { Remark } from "./Remark";

/** 系统日历详情里的「写入」：写到哪、写了多少、要处理的事。写入关着时不出现，开关在「设置」那张卡里。 */
export function ExportSection({ exporting, view, flash }: {
  exporting: Exporting;
  view: ExportView;
  flash: RowKey | null;
}) {
  const { status, refused } = view;
  if (!status) return null;
  const on = status.state !== "off" && status.state !== "mobile_only";
  const { calendar, linked, missing, deletes, conflicts, notes } = status;

  const pause = pauseText(status);
  let remark: ReactNode = null;
  // 刚被拒过的，原因写在开关下面了
  if (pause && !refused) {
    const run = {
      authorize: () => void exporting.reauthorize(),
      rewrite: () => exporting.show("rewrite"),
      retry: exporting.sync,
    }[pause.action];
    remark = <Remark action={pause.label} onAction={run}>{pause.text}</Remark>;
  }
  const todo = (row: RowKey, name: string, count: number, kind: Parameters<Exporting["show"]>[0], detail?: string) =>
    count > 0 && (
      <LinkRow key={row} row={row} name={name} detail={detail} value={`${count} 条`} flash={flash} onOpen={() => exporting.show(kind)} />
    );

  return (
    <Section title="写入" open={on}>
      <Collapse open={remark !== null}>{remark}</Collapse>
      {todo("system_export_missing", "系统日历里不见了", missing.length, "missing", "要你决定删掉还是重新写")}
      {todo("system_export_deletes", "等你确认删除", deletes.length, "deletes", "系统日历里原来的日程")}
      {todo("system_export_conflicts", "两边都改过", conflicts.length, "conflicts", "现在用的是 AIOlist 的")}
      {calendar && (
        <Row row="system_export_calendar" name="写到" detail={accountText(calendar)} flash={flash}>
          <span className="mr-[6px] flex-none"><RowValue>{calendar.name}</RowValue></span>
        </Row>
      )}
      <Row row="system_export_count" name="已写好" detail={countText(status) || undefined} flash={flash}>
        <span className="mr-[6px] flex-none"><RowValue>{linked} 条</RowValue></span>
      </Row>
      {todo("system_export_notes", "有问题的", notes.length, "notes")}
      <Remark>{ringText(status)}</Remark>
    </Section>
  );
}
