import type { ReactNode } from "react";
import { Collapse } from "../motion";
import { Section } from "../settings/model/choices";
import type { RowKey } from "../settings/catalog";
import { LinkRow, Row, RowValue, Switch } from "../settings/rows";
import type { Exporting, ExportView } from "./exporting";
import { calendarLabel } from "./events";
import { accountText, countText, DAYS, EXPORT, pauseText, ringText } from "./exportText";
import { Remark } from "./Remark";
import type { SettingsKind } from "./types";

/** 「系统连接」页里「写进系统日历」和「读入特殊日」两组：开关、写到哪、写了多少、要处理的事。 */
export function ExportSection({ exporting, view, flash, onOpenSettings }: {
  exporting: Exporting;
  view: ExportView;
  flash: RowKey | null;
  onOpenSettings: (kind: SettingsKind) => void;
}) {
  const { status, failed, refused, daysRefused, busy } = view;
  if (!status) {
    return (
      <Section title="写入" open={failed}>
        <Remark action="重试" onAction={() => void exporting.load()}>写进系统日历的情况没有读出来。</Remark>
      </Section>
    );
  }
  if (status.state === "mobile_only") return null;
  const on = status.state !== "off";
  const { calendar, linked, missing, deletes, conflicts, notes, unwritten, withdraw, days } = status;

  const pause = pauseText(status);
  let remark: ReactNode = null;
  const blocked = (
    <Remark action="去系统设置打开" onAction={() => onOpenSettings("app")}>
      没有日历权限，手机也不会再问了。请在系统设置里允许 AIOlist 使用日历。
    </Remark>
  );
  if (refused === "blocked") {
    remark = blocked;
  } else if (refused === "denied") {
    remark = <Remark>没有允许使用日历，所以没有写。其他功能照常。</Remark>;
  } else if (pause) {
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

  let daysRemark: ReactNode = null;
  if (daysRefused === "blocked") daysRemark = blocked;
  else if (daysRefused === "denied") daysRemark = <Remark>没有允许使用日历，所以没有读入。其他功能照常。</Remark>;
  else if (!on && days.on && status.paused) {
    daysRemark = <Remark action="重试" onAction={exporting.sync}>系统日历没有读出来，读入的特殊日先不更新。</Remark>;
  }

  return (<>
    <Section title="写入">
      <Row row="system_export" name={EXPORT} detail="今天及以后的日程和特殊日" flash={flash}>
        <Switch label={EXPORT} on={on} disabled={busy} onChange={(next) => void exporting.setOn(next)} />
      </Row>
      <Collapse open={remark !== null}>{remark}</Collapse>
      <Collapse open={on}>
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
      </Collapse>
      <Collapse open={!on && !refused}>
        <Remark>写进手机的默认日历，之后两边互相同步。打开后先给你看清单，确认了才写。</Remark>
      </Collapse>
      {withdraw > 0 && (
        <LinkRow
          row="system_export_withdraw" name="系统日历里的旧待办" detail="以前写进去的，可以撤回" value={`${withdraw} 条`}
          flash={flash} onOpen={() => void exporting.showWithdraw()}
        />
      )}
    </Section>
    <Section title="特殊日">
      <Row row="system_days" name={DAYS} detail="系统日历里的生日和纪念日，读入后会同步到你的其他设备" flash={flash}>
        <Switch label={DAYS} on={days.on} disabled={busy} onChange={(next) => void exporting.setDays(next)} />
      </Row>
      <Collapse open={daysRemark !== null}>{daysRemark}</Collapse>
      <Collapse open={days.on}>
        {!on && decisions}
        <Row row="system_days_count" name="已读入" flash={flash}>
          <span className="mr-[6px] flex-none"><RowValue>{days.count} 个</RowValue></span>
        </Row>
        {!on && problems}
      </Collapse>
    </Section>
  </>);
}
