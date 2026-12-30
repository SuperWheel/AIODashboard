import type { ReactNode } from "react";
import { Collapse } from "../motion";
import { Section } from "../settings/model/choices";
import type { RowKey } from "../settings/catalog";
import { LinkRow, Row, RowValue } from "../settings/rows";
import { calendarLabel } from "./events";
import type { Exporting, ExportView } from "./exporting";
import { accountText, countText, pauseText, ringText } from "./exportText";
import { Remark } from "./Remark";

/**
 * 系统日历详情里的「写入」和「特殊日」：写到哪、写了和读入了多少、要处理的事。
 * 哪个关着哪个就不出现，开关在「设置」那张卡里。
 */
export function ExportSection({ exporting, view, flash }: {
  exporting: Exporting;
  view: ExportView;
  flash: RowKey | null;
}) {
  const { status, refused, daysRefused } = view;
  if (!status) return null;
  const on = status.state !== "off" && status.state !== "mobile_only";
  const { calendar, linked, missing, deletes, conflicts, notes, unwritten, days } = status;

  const pause = pauseText(status);
  let remark: ReactNode = null;
  // 刚被拒过的，原因写在开关下面了
  if (pause && !refused) {
    const run = {
      authorize: () => void exporting.reauthorize(),
      rewrite: () => exporting.show("rewrite"),
      retry: exporting.sync,
    };
    remark = <Remark action={pause.label} onAction={pause.action ? run[pause.action] : undefined}>{pause.text}</Remark>;
  }
  const todo = (row: RowKey, name: string, count: number, kind: Parameters<Exporting["show"]>[0], detail?: string) =>
    count > 0 && (
      <LinkRow key={row} row={row} name={name} detail={detail} value={`${count} 条`} flash={flash} onOpen={() => exporting.show(kind)} />
    );
  /** 要用户决定的事。只开了读入时放在「特殊日」那一组 */
  const decisions = (
    <>
      {todo("system_export_missing", "系统日历里不见了", missing.length, "missing", "要你决定删掉还是重新写")}
      {todo("system_export_deletes", "等你确认删除", deletes.length, "deletes", "系统日历里原来的日程")}
      {todo("system_export_conflicts", "两边都改过", conflicts.length, "conflicts", "现在用的是 AIOlist 的")}
    </>
  );
  const problems = todo("system_export_notes", "有问题的", notes.length, "notes");

  return (
    <>
      <Section title="写入" open={on}>
        <Collapse open={remark !== null}>{remark}</Collapse>
        {decisions}
        {calendar && (
          <Row row="system_export_calendar" name="写到" detail={accountText(calendar)} flash={flash}>
            <span className="mr-[6px] flex-none"><RowValue>{calendarLabel(calendar.name)}</RowValue></span>
          </Row>
        )}
        <Row row="system_export_count" name="已写好" detail={countText(status) || undefined} flash={flash}>
          <span className="mr-[6px] flex-none"><RowValue>{linked} 条</RowValue></span>
        </Row>
        {/* 写到钉钉的日历时要先关掉再打开，从这里进去写不成 */}
        {unwritten > 0 && status.paused !== "dingtalk" && (
          <LinkRow
            row="system_export_unwritten" name="还没写进去" detail="点开看清单，确认了才写" value={`${unwritten} 条`}
            flash={flash} onOpen={() => void exporting.writeRest()}
          />
        )}
        {problems}
        <Remark>{ringText(status)}</Remark>
      </Section>
      <Section title="特殊日" open={days.on}>
        <Collapse open={!on && !!status.paused && !daysRefused}>
          <Remark action="重试" onAction={exporting.sync}>系统日历没有读出来，读入的特殊日先不更新。</Remark>
        </Collapse>
        {!on && decisions}
        <Row row="system_days_count" name="已读入" flash={flash}>
          <span className="mr-[6px] flex-none"><RowValue>{days.count} 个</RowValue></span>
        </Row>
        {!on && problems}
      </Section>
    </>
  );
}
