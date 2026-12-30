import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PageStack, PinHeader, PinPart, useOverlayHost } from "../motion";
import { useClock } from "../home/useClock";
import { useBack } from "../shell/back";
import { showNotice } from "../shell/Notice";
import { PIN_BLEED, PIN_ROW_OUT, PinCorner, PinTitle } from "../shell/PinTitle";
import { systemItems } from "../system/describe";
import { exportItems } from "../system/exportText";
import { groupEntries, hubValue } from "../system/hub/grants";
import { HubStack } from "../system/hub/HubStack";
import { ReminderGroup } from "../system/ReminderGroup";
import { SYSTEM_CALENDAR, type SystemSource } from "../system/types";
import { useSystem } from "../system/useSystem";
import {
  APP_NAME,
  ASSISTANT_RUNS_ON,
  THEMES,
  WEEK_STARTS,
  buildCatalog,
  inCalendarDetail,
  inHubPage,
  nameOf,
  type RowKey,
} from "./catalog";
import { ChoiceDialog } from "./Dialog";
import { SearchIcon } from "./icons";
import { describeModel } from "./model/logic";
import ModelPage from "./model/ModelPage";
import type { ModelServiceSource } from "./model/types";
import { useModelSettings } from "./model/useModelSettings";
import { ACCENTS, applyAccent } from "./preferences";
import { Group, LinkRow, Row, RowButton, RowValue, Segments, Swatches, Switch } from "./rows";
import { SearchBox, SearchResults } from "./Search";
import { searchSettings } from "./match";
import { describeSync, serverHost } from "./sync";
import { SyncDialog } from "./SyncDialog";
import type { Preferences, SettingsSource, SyncConfig, SyncStatus } from "./types";

type OpenDialog = "server" | "token" | "week_start";

/** 打开着的子页，from 是从哪一行进的，关上后焦点回到那里 */
interface Sub {
  page: "model" | "system";
  from: RowKey;
}

const TONE = { ok: "var(--ac)", bad: "var(--nx-late-box)", idle: "var(--nx-idle)" };

const messageOf = (reason: unknown, fallback: string) =>
  typeof reason === "string" && reason ? reason : fallback;

export interface SettingsPageProps {
  source: SettingsSource;
  /** 桌面上才给，点了切回经典界面 */
  onOpenClassic?: () => void;
  /** 立即同步成功后调用，其他页面据此重新读取 */
  onSynced?: () => void;
  modelSource: ModelServiceSource;
  systemSource: SystemSource;
  /** 变了就重新读设置：助手可能改过 */
  refreshKey?: number;
  /** 打开时跳到哪一行，「模型服务」「连接」和里面的行直接打开子页。每次跳转传新的对象 */
  focus?: { row?: RowKey } | null;
  /** 子页打开和关上时调用，外壳据此收起助手小球 */
  onSubpage?: (open: boolean) => void;
}

export default function SettingsPage({
  source,
  onOpenClassic,
  onSynced,
  modelSource,
  systemSource,
  refreshKey = 0,
  focus,
  onSubpage,
}: SettingsPageProps) {
  const now = useClock();
  const [preferences, setPreferences] = useState(() => source.readPreferences());
  const [config, setConfig] = useState<SyncConfig | null>(null);
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [version, setVersion] = useState("");
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [flash, setFlash] = useState<RowKey | null>(null);
  const page = useRef<HTMLElement>(null);
  const host = useOverlayHost();
  const modelState = useModelSettings(modelSource);
  const modelText = useMemo(() => describeModel(modelState.settings), [modelState.settings]);
  const system = useSystem(systemSource);
  const [sub, setSub] = useState<Sub | null>(null);
  const openModel = (from: RowKey) => setSub({ page: "model", from });
  const { hub, hubView } = system;
  /** 详情里的行要把详情也打开 */
  const openHub = useCallback((row?: RowKey) => {
    if (row && inCalendarDetail(row)) hub.openDetail(SYSTEM_CALENDAR);
    else hub.closeDetail();
    setSub({ page: "system", from: "system" });
  }, [hub]);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    Promise.all([source.syncConfig(), source.syncStatus()]).then(
      ([nextConfig, nextStatus]) => {
        if (!live) return;
        setConfig(nextConfig);
        setStatus(nextStatus);
      },
      (reason) => live && showNotice(messageOf(reason, "同步设置没读出来")),
    );
    source.version().then(
      (text) => live && setVersion(text),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [source]);

  useEffect(() => source.onSyncStatus?.(setStatus), [source]);

  useEffect(() => setPreferences(source.readPreferences()), [source, refreshKey]);

  const change = (patch: Partial<Preferences>) => {
    const next = { ...source.readPreferences(), ...patch };
    setPreferences(next);
    source.savePreferences(next);
    if (patch.accent) applyAccent(patch.accent);
    if (patch.theme && patch.theme !== "light") showNotice("深色还没做好，先记下你的选择");
    if (patch.reminder_show_title !== undefined) {
      // 通知上写什么是登记时定的。等偏好存进后端再重新登记
      source.pullPreferences().then(() => systemSource.refreshReminders()).catch(() => {});
    }
  };

  const syncNow = async () => {
    setSyncing(true);
    try {
      setStatus(await source.syncNow());
      onSynced?.();
    } catch (reason) {
      showNotice(messageOf(reason, "同步没有成功"));
      // 失败原因也写在状态里，重新读一次
      await source.syncStatus().then(setStatus, () => {});
    }
    setSyncing(false);
  };

  const saveSync = async (url: string, token: string) => {
    setConfig(await source.saveSyncConfig(url, token));
    await source.syncStatus().then(setStatus, () => {});
  };

  const exportData = async () => {
    try {
      await source.exportData?.();
      showNotice("已导出");
    } catch (reason) {
      showNotice(messageOf(reason, "没有导出成功"));
    }
  };

  const sync = describeSync(config, status, now.getTime());
  const server = config ? serverHost(config.url) : "";
  const classic = onOpenClassic !== undefined;
  const exports = source.exportData !== undefined;
  const calendarOn = groupEntries(hubView.entries ?? []).connected.some(({ id }) => id === SYSTEM_CALENDAR);
  const items = useMemo(
    () =>
      buildCatalog({
        preferences,
        accentName: nameOf(ACCENTS, preferences.accent),
        syncValue: sync.value,
        server,
        tokenSet: config?.token_set ?? false,
        version,
        classic,
        exports,
        model: modelText,
        system: [
          ...systemItems(system.view, hubView.entries, preferences.reminder_show_title),
          // 没连接时详情里没有这一行
          ...(calendarOn ? exportItems(system.exportView.status) : []),
        ],
      }),
    [preferences, sync.value, server, config, version, classic, exports, modelText, system.view, system.exportView.status, hubView.entries, calendarOn],
  );
  const searching = query.trim() !== "";
  const hits = useMemo(() => searchSettings(items, query), [items, query]);

  const exitSearch = useCallback(() => {
    setQuery("");
    input.current?.blur();
  }, []);
  // 置顶后点搜索圆钮：回到顶上，把光标放进搜索框
  const openSearch = () => {
    page.current?.scrollTo({ top: 0 });
    // 滚动事件下一帧才到，得先解开才能在这次点击里聚焦，不然手机不弹键盘
    input.current?.closest("[inert]")?.removeAttribute("inert");
    input.current?.focus({ preventScroll: true });
  };
  const jump = (row: RowKey) => {
    exitSearch();
    if (inHubPage(row)) openHub(row);
    setFlash(row);
  };
  const clearFlash = useCallback(() => setFlash(null), []);
  useEffect(() => {
    // 子页里的几行由子页自己亮
    if (!flash || inHubPage(flash)) return;
    page.current
      ?.querySelector(`[data-setting="${flash}"]`)
      ?.scrollIntoView({ block: "center" });
    const timer = window.setTimeout(() => setFlash(null), 1400);
    return () => window.clearTimeout(timer);
  }, [flash]);

  useEffect(() => {
    if (!focus) return;
    const { row } = focus;
    setQuery("");
    if (row === "model_service") setSub({ page: "model", from: row });
    else if (row === "system" || (row && inHubPage(row))) openHub(row);
    else setSub(null);
    if (row && row !== "model_service" && row !== "system") setFlash(row);
  }, [focus, openHub]);

  const closeSub = useCallback(() => {
    setSub(null);
    hub.closeSheet();
  }, [hub]);
  useBack(searching, exitSearch);
  // 详情开着时先回到连接页
  useBack(!!sub, () => (sub?.page === "system" && hub.getSnapshot().detail ? hub.closeDetail() : closeSub()));
  const subpage = useRef(onSubpage);
  subpage.current = onSubpage;
  const subFrom = sub?.from;
  useEffect(() => {
    const main = page.current;
    if (!subFrom || !main) return;
    // 盖在子页下面时不能被点到、也不能用 Tab 走到
    main.inert = true;
    subpage.current?.(true);
    return () => {
      main.inert = false;
      main
        .querySelector<HTMLElement>(`[data-setting="${subFrom}"]`)
        ?.focus({ preventScroll: true });
      subpage.current?.(false);
    };
  }, [subFrom]);

  const closeDialog = useCallback(() => setDialog(null), []);
  const openSync = (which: "server" | "token") => config && setDialog(which);
  // PageSwitch 切页时会形成层叠上下文，子页和弹层共用外壳挂载点。
  // swipe：盖着第二层子页时，左缘右滑归那一层
  const stack = (page: Sub["page"], children: ReactNode, swipe = true) => (
    <PageStack open={sub?.page === page} base={null} onBack={swipe ? closeSub : undefined} className="pointer-events-auto z-30">
      {children}
    </PageStack>
  );
  const subpages = (
    <div className="pointer-events-none contents">
      {stack("model", <ModelPage source={modelSource} state={modelState} onBack={closeSub} />)}
      {stack("system", (
        <HubStack {...system} flash={flash} onFlashed={clearFlash} onBack={closeSub} />
      ), !hubView.detail)}
    </div>
  );

  return (
    <>
      <main
        ref={page}
        data-keyboard-scroll
        className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-y-auto overscroll-contain scroll-pt-[calc(var(--nx-top)+48px)] px-[22px] pb-[calc(var(--nx-nav-h)+24px)]"
      >
        <PinHeader className={`${PIN_BLEED} gap-[18px]`}>
          <div className="relative flex min-h-[46px] items-center">
            <PinTitle>设置</PinTitle>
            <PinCorner>
              <button
                type="button"
                data-press="icon"
                aria-label="搜索设置"
                onClick={openSearch}
                className="nx-glass flex size-[38px] items-center justify-center rounded-full"
              >
                <SearchIcon />
              </button>
            </PinCorner>
          </div>
          <PinPart {...PIN_ROW_OUT}>
            <SearchBox query={query} inputRef={input} onChange={setQuery} onExit={exitSearch} />
          </PinPart>
        </PinHeader>
        {searching ? (
          <SearchResults query={query} hits={hits} onJump={jump} />
        ) : (
          <>
            <Group group="sync">
              <Row
                row="status"
                name="状态"
                flash={flash}
                detail={
                  <>
                    <span
                      aria-hidden="true"
                      className="mr-[6px] mb-[2px] inline-block size-[6px] rounded-full align-middle"
                      style={{ background: TONE[sync.tone] }}
                    />
                    {sync.detail}
                  </>
                }
              >
                <RowButton disabled={!sync.ready || syncing} onClick={() => void syncNow()}>
                  {syncing ? "正在同步" : "立即同步"}
                </RowButton>
              </Row>
              <LinkRow
                row="server"
                name="同步服务器"
                value={server}
                flash={flash}
                onOpen={() => openSync("server")}
              />
              <LinkRow
                row="token"
                name="访问令牌"
                value={config ? (config.token_set ? "已保存" : "未设置") : ""}
                flash={flash}
                onOpen={() => openSync("token")}
              />
            </Group>

            <Group group="system">
              <LinkRow
                row="system"
                name="管理连接"
                value={hubValue(hubView.entries).split(/(\d+)/).map((part, i) =>
                  i % 2 ? <span key={i} className="nx-num">{part}</span> : part)}
                flash={flash}
                onOpen={() => openHub()}
              />
            </Group>
            <ReminderGroup
              controller={system.controller}
              view={system.view}
              flash={flash}
              showTitle={preferences.reminder_show_title}
              onShowTitle={(reminder_show_title) => change({ reminder_show_title })}
            />

            <Group group="appearance">
              <Row row="accent" name="主题色" flash={flash}>
                <Swatches
                  label="主题色"
                  options={ACCENTS}
                  value={preferences.accent}
                  onChange={(accent) => change({ accent })}
                />
              </Row>
              <Row row="theme" name="明暗" flash={flash}>
                <Segments
                  label="明暗"
                  options={THEMES}
                  value={preferences.theme}
                  onChange={(theme) => change({ theme })}
                />
              </Row>
            </Group>

            <Group group="assistant">
              <LinkRow
                row="model_service"
                name="模型服务"
                value={modelText.service}
                flash={flash}
                onOpen={() => openModel("model_service")}
              />
              <LinkRow
                row="model"
                name="模型"
                value={modelText.model}
                flash={flash}
                onOpen={() => openModel("model")}
              />
              <LinkRow
                row="thinking"
                name="思考强度"
                value={modelText.thinking}
                flash={flash}
                onOpen={() => openModel("thinking")}
              />
              <Row row="hold_to_talk" name="长按小球说话" flash={flash}>
                <Switch
                  label="长按小球说话"
                  on={preferences.hold_to_talk}
                  onChange={(hold_to_talk) => change({ hold_to_talk })}
                />
              </Row>
              <Row row="confirm" name="动手前先让我确认" flash={flash}>
                <span className="mr-[6px] flex-none">
                  <RowValue>始终开启</RowValue>
                </span>
              </Row>
              {/* 在同步服务器上运行还没有做，先不给选 */}
              <Row row="assistant_host" name="助手在哪里运行" flash={flash}>
                <span className="mr-[6px] flex-none">
                  <RowValue>{ASSISTANT_RUNS_ON}</RowValue>
                </span>
              </Row>
            </Group>

            <Group group="todo">
              <LinkRow
                row="week_start"
                name="每周第一天"
                value={nameOf(WEEK_STARTS, preferences.week_start)}
                flash={flash}
                onOpen={() => setDialog("week_start")}
              />
              <Row
                row="late_reminder"
                name="顺延提醒"
                detail="有顺延的待办时，早上提醒一次"
                flash={flash}
              >
                <Switch
                  label="顺延提醒"
                  on={preferences.late_reminder}
                  onChange={(late_reminder) => change({ late_reminder })}
                />
              </Row>
            </Group>

            <Group group="about">
              <Row row="app" name="应用" flash={flash}>
                <span className="mr-[6px] flex-none">
                  <RowValue wide>{APP_NAME}</RowValue>
                </span>
              </Row>
              <Row row="version" name="版本" flash={flash}>
                <span className="mr-[6px] flex-none">
                  <RowValue>{version}</RowValue>
                </span>
              </Row>
              {source.exportData && (
                <LinkRow
                  row="export"
                  name="导出我的数据"
                  flash={flash}
                  onOpen={() => void exportData()}
                />
              )}
              {onOpenClassic && (
                <LinkRow row="classic" name="回到经典界面" flash={flash} onOpen={onOpenClassic} />
              )}
            </Group>
          </>
        )}
      </main>

      {host ? createPortal(subpages, host) : subpages}
      <SyncDialog
        config={config}
        focus={dialog === "server" || dialog === "token" ? dialog : null}
        onSave={saveSync}
        onClose={closeDialog}
      />
      <ChoiceDialog
        open={dialog === "week_start"}
        title="每周第一天"
        options={WEEK_STARTS}
        value={preferences.week_start}
        onChoose={(week_start) => change({ week_start })}
        onClose={closeDialog}
      />
    </>
  );
}
