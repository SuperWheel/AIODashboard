import type { ReactNode } from "react";
import { Collapse } from "../motion";
import { Section } from "../settings/model/choices";
import type { RowKey } from "../settings/catalog";
import { LinkRow, Row, RowValue, Switch } from "../settings/rows";
import type { Exporting, ExportView } from "./exporting";
import { accountText, countText, EXPORT, pauseText } from "./exportText";
import { Remark } from "./Remark";
import type { SettingsKind } from "./types";

/** 「系统连接」页里「写进系统日历」那一组：开关、写到哪、写了多少、要处理的事。 */
export function ExportSection({ exporting, view, flash, onOpenSettings }: {
  exporting: Exporting;
  view: ExportView;
  flash: RowKey | null;
  onOpenSettings: (kind: SettingsKind) => void;
}) {
  const { status, failed, refused, busy } = view;
  if (!status) {
    return (
      <Section title="写入" open={failed}>
        <Remark action="重试" onAction={() => void exporting.load()}>写进系统日历的情况没有读出来。</Remark>
      </Section>
    );
  }
  if (status.state === "mobile_only") return null;
  const on = status.state !== "off";
  const { calendar, linked, missing, deletes, conflicts, notes } = status;

  const pause = pauseText(status);
  let remark: ReactNode = null;
  if (refused === "blocked") {
    remark = (
      <Remark action="去系统设置打开" onAction={() => onOpenSettings("app")}>
        没有日历权限，手机也不会再问了。请在系统设置里允许 AIOlist 使用日历。
      </Remark>
    );
  } else if (refused === "denied") {
    remark = <Remark>没有允许使用日历，所以没有写。其他功能照常。</Remark>;
  } else if (pause) {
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
    <Section title="写入">
      <Row row="system_export" name={EXPORT} detail="今天及以后有日期的待办和日程" flash={flash}>
        <Switch label={EXPORT} on={on} disabled={busy} onChange={(next) => void exporting.setOn(next)} />
      </Row>
      <Collapse open={remark !== null}>{remark}</Collapse>
      <Collapse open={on}>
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
        <Remark>接上以后，提醒由系统日历弹。两台手机登同一个账号时，两台都会提醒。</Remark>
      </Collapse>
      <Collapse open={!on && !refused}>
        <Remark>写进手机的默认日历，之后两边互相同步。打开后先给你看清单，确认了才写。</Remark>
      </Collapse>
    </Section>
  );
}
