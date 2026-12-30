import { singleFlight } from "../home/singleFlight";
import { hideNotice, showNotice, type NoticeAction } from "../shell/Notice";
import { feedOf } from "./feed";
import {
  itemKey, itemRef, type DaysPreview, type ExportItem, type ExportPreview, type ExportStatus, type WithdrawPreview,
} from "./exportTypes";
import { deletedText, hasCode, pendingMark, pendingText, withdrawHint, withdrawnText } from "./exportText";
import { noteSynced } from "./hub/synced";
import type { SystemCalendar, SystemSource } from "./types";

/** 正在等用户决定的那一步 */
export type ExportStep =
  /** 默认日历定不下来，或者是钉钉的写不了，先选一个 */
  | { kind: "calendar"; choices: SystemCalendar[]; blocked: ExportPreview["blocked"]; picked: string | null }
  /** included 是勾上的可能重复的几条；changed：刚才的清单已经过时，这是重新取的 */
  | { kind: "preview"; preview: ExportPreview; included: string[]; changed: boolean }
  | { kind: "close"; clear: boolean }
  | { kind: "rewrite" }
  | { kind: "missing" }
  | { kind: "deletes"; picked: string[] }
  | { kind: "conflicts" }
  | { kind: "notes" }
  /** 以前写进去的待办 */
  | { kind: "withdraw"; preview: WithdrawPreview; changed: boolean }
  /** skipped 是去掉勾选的 */
  | { kind: "days"; preview: DaysPreview; skipped: string[]; changed: boolean }
  | { kind: "daysClose"; remove: boolean };

export interface ExportView {
  status: ExportStatus | null;
  /** 从没读出来过 */
  failed: boolean;
  step: ExportStep | null;
  /** 刚才没拿到写日历的权限。blocked 要去系统设置里开 */
  refused: "denied" | "blocked" | null;
  /** 打开「读入特殊日」时没拿到日历权限 */
  daysRefused: "denied" | "blocked" | null;
  busy: boolean;
}

type Notify = (text: string, action?: NoticeAction) => void;

const START: ExportView = { status: null, failed: false, step: null, refused: null, daysRefused: null, busy: false };
/** 提示过哪一批等决定的事。只存编号 */
const HINTED_KEY = "aio-next-export-hinted";
/** 旧待办只提示一次，条数变了也不再提 */
const WITHDRAW_KEY = "aio-next-export-withdraw-hinted";

function hinted(key = HINTED_KEY): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
function noteHinted(mark: string, key = HINTED_KEY) {
  try {
    if (mark) localStorage.setItem(key, mark);
    else localStorage.removeItem(key);
  } catch {
    // 记不住就下次再提示
  }
}

/** 写进系统日历的全部流程。不依赖 React，方便测；同一个来源只有一份，见 exportingOf。 */
export function createExporting(source: SystemSource, notice: Notify = showNotice) {
  let view = START;
  let reads = 0;
  let writes = 0;
  /** 用户选过的日历，重新取清单时接着用 */
  let calendar: string | undefined;
  const listeners = new Set<() => void>();
  const changed = new Set<() => void>();
  const set = (patch: Partial<ExportView>) => {
    view = { ...view, ...patch };
    listeners.forEach((listener) => listener());
  };
  /** AIOlist 里的条目，或日历页该显示哪些系统日程可能变了 */
  const dataChanged = () => {
    feedOf(source).refresh();
    changed.forEach((listener) => listener());
  };

  async function busy(sorry: string, run: () => Promise<void>) {
    if (view.busy) return;
    set({ busy: true });
    try {
      await run();
    } catch {
      // 报错里可能带着标题，不写日志
      notice(sorry);
    } finally {
      set({ busy: false });
    }
  }
  /** 换上新读到的状态；正开着的那件事已经没有了，抽屉也关上 */
  const accept = (status: ExportStatus) => {
    const { step } = view;
    const gone = (step?.kind === "missing" && status.missing.length === 0)
      || (step?.kind === "deletes" && status.deletes.length === 0)
      || (step?.kind === "conflicts" && status.conflicts.length === 0)
      || (step?.kind === "notes" && status.notes.length === 0);
    set({ status, failed: false, ...(gone && { step: null }) });
  };
  const settle = (status: ExportStatus) => {
    writes++;
    accept(status);
  };

  async function load() {
    const mine = ++reads;
    const seen = writes;
    try {
      const status = await source.exportStatus();
      if (mine === reads && seen === writes) accept(status);
    } catch {
      if (mine === reads) set({ failed: view.status === null });
    }
  }

  async function preview(changed: boolean, keep: string[] = []) {
    const next = await source.previewExport(calendar);
    if (next.token === null) {
      calendar = undefined;
      return set({ step: { kind: "calendar", choices: next.choices, blocked: next.blocked, picked: null } });
    }
    const known = next.duplicates.map(({ item }) => itemKey(item));
    set({ step: { kind: "preview", preview: next, included: keep.filter((key) => known.includes(key)), changed } });
  }

  async function previewDays(changed: boolean, skipped: string[] = []) {
    const next = await source.previewDays();
    if (next.access !== "granted") {
      return set({ step: null, daysRefused: next.access === "blocked" ? "blocked" : "denied" });
    }
    const known = next.items.map(({ key }) => key);
    set({ daysRefused: null, step: { kind: "days", preview: next, skipped: skipped.filter((key) => known.includes(key)), changed } });
  }

  const showWithdraw = (changed = false) =>
    busy("清单没有取出来，再试一次", async () => {
      set({ step: { kind: "withdraw", preview: await source.previewWithdraw(), changed } });
    });

  async function authorize(): Promise<boolean> {
    const { access, write } = await source.requestExport();
    if (access === "granted" && write === "granted") {
      set({ refused: null });
      return true;
    }
    set({ refused: access === "blocked" || write === "blocked" ? "blocked" : "denied" });
    return false;
  }

  /** 做完一件要决定的事：关上抽屉、换成新状态，各页重读 */
  const resolve = (sorry: string, run: () => Promise<ExportStatus>, done?: string) =>
    busy(sorry, async () => {
      settle(await run());
      set({ step: null });
      dataChanged();
      if (done) notice(done);
    });

  function restore(items: ExportItem[]) {
    return busy("没有恢复成，可以到连接页再看", async () => {
      settle(await source.restoreDeleted(items.map(itemRef)));
      dataChanged();
      notice(`已恢复 ${items.length} 条`);
    });
  }

  let openPage: () => void = () => {};
  /** 系统日历的详情开着，要决定的事就在眼前，不用再提示 */
  let onPage = false;
  /** 等着知道成没成的「立即同步」 */
  let askers: ((ok: boolean) => void)[] = [];
  /** 点了旧待办的提示，页面打开后接着打开那个抽屉 */
  let toWithdraw = false;
  function hintWithdraw(status: ExportStatus) {
    if (status.withdraw === 0 || hinted(WITHDRAW_KEY)) return;
    noteHinted("1", WITHDRAW_KEY);
    if (onPage) return;
    notice(withdrawHint(status.withdraw), {
      label: "去看看",
      run: () => {
        toWithdraw = true;
        openPage();
      },
    });
  }
  const sync = singleFlight(async () => {
    const asked = askers;
    askers = [];
    const answer = (ok: boolean) => asked.forEach((done) => done(ok));
    try {
      const seen = writes;
      const { deleted, changed, status } = await source.syncExport();
      if (seen === writes) accept(status);
      if (status.state === "on" || (status.state === "off" && status.days.on && !status.paused)) noteSynced();
      answer(true);
      if (status.state === "mobile_only") return;
      // 写入和读入都没开，就只剩旧待办要提示
      if (status.state === "off" && !status.days.on) return hintWithdraw(status);
      // 系统日程那份自己听着日历变化，这里只管 AIOlist 的条目有没有变
      if (changed || deleted.length > 0) dataChanged();
      if (deleted.length > 0) {
        return notice(deletedText(deleted.length), { label: "恢复", run: () => void restore(deleted) });
      }
      const mark = pendingMark(status);
      if (mark !== hinted()) {
        noteHinted(mark);
        if (mark && !onPage) return notice(pendingText(status), { label: "去处理", run: () => openPage() });
      }
      hintWithdraw(status);
    } catch {
      answer(false);
      console.warn("[next] 系统日历没有同步成");
    }
  });

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => view,
    /** 条目可能变了，各页要重读。返回解绑 */
    onChanged(listener: () => void) {
      changed.add(listener);
      return () => void changed.delete(listener);
    },
    /** 提示里的「去处理」打开哪里 */
    setOpenPage(open: () => void) {
      openPage = open;
    },
    /** 系统日历的详情打开时调用，返回关上时要调用的 */
    enterPage() {
      onPage = true;
      if (toWithdraw) void showWithdraw().then(() => { toWithdraw = false; });
      if (view.status) {
        if (pendingText(view.status)) hideNotice(pendingText(view.status));
        hideNotice(withdrawHint(view.status.withdraw));
      }
      return () => {
        onPage = false;
        set({ step: null, refused: null, daysRefused: null });
      };
    },
    load,
    /** 别处做完了会改变状态的事，比如删掉了原日程 */
    accept(status: ExportStatus) {
      settle(status);
      dataChanged();
    },
    dataChanged,
    /** 启动、回到前台、系统日历有变化时调用。同时来几次只跑一次 */
    sync: () => sync(true),
    /** 同步完才返回，返回成没成 */
    syncNow: () => new Promise<boolean>((done) => {
      askers.push(done);
      sync(true);
    }),
    cancel: () => set({ step: null }),

    /** 打开只是取清单，点「确认写入」才写；关闭先问留不留 */
    setOn(on: boolean) {
      if (!on) return set({ refused: null, step: { kind: "close", clear: false } });
      calendar = undefined;
      return busy("清单没有取出来，再试一次", async () => {
        if (await authorize()) await preview(false);
      });
    },
    /** 「还没写进去」的，走同一张清单，写到现在的日历 */
    writeRest() {
      calendar = view.status?.calendar?.id;
      return busy("清单没有取出来，再试一次", async () => {
        if (await authorize()) await preview(false);
      });
    },
    pickCalendar(id: string) {
      if (view.step?.kind === "calendar") set({ step: { ...view.step, picked: id } });
    },
    finishCalendar() {
      const { step } = view;
      if (step?.kind !== "calendar" || !step.picked) return Promise.resolve();
      calendar = step.picked;
      return busy("清单没有取出来，再试一次", () => preview(false));
    },
    toggleDuplicate(key: string) {
      const { step } = view;
      if (step?.kind !== "preview") return;
      const included = step.included.includes(key)
        ? step.included.filter((k) => k !== key) : [...step.included, key];
      set({ step: { ...step, included } });
    },
    confirm() {
      const { step } = view;
      if (step?.kind !== "preview" || step.preview.token === null) return Promise.resolve();
      const { preview: seen, included } = step;
      const include = seen.duplicates.map(({ item }) => item).filter((item) => included.includes(itemKey(item)));
      return busy("没有写成，再试一次", async () => {
        try {
          settle(await source.confirmExport(seen.token!, include.map(itemRef)));
        } catch (error) {
          if (!hasCode(error, "preview_changed")) throw error;
          return preview(true, included);
        }
        set({ step: null });
        dataChanged();
      });
    },

    setClear(clear: boolean) {
      if (view.step?.kind === "close") set({ step: { kind: "close", clear } });
    },
    close() {
      const { step } = view;
      if (step?.kind !== "close") return Promise.resolve();
      return resolve(
        step.clear ? "没有清除成，系统日历读不到时只能选「保留」" : "没有关掉，再试一次",
        () => source.disableExport(step.clear ? "clear" : "keep"),
      );
    },

    /** 权限中途被撤回，拿回来以后接着写 */
    reauthorize() {
      return busy("没能请求权限，再试一次", async () => {
        if (await authorize()) sync(true);
      });
    },

    show(kind: "rewrite" | "missing" | "conflicts" | "notes" | "deletes") {
      set({ step: kind === "deletes" ? { kind, picked: [] } : { kind } });
    },
    decide(choice: "delete" | "rewrite") {
      const items = view.status?.missing ?? [];
      return resolve("没有处理成，再试一次", () => source.decideMissing(items.map(itemRef), choice));
    },
    rewrite: () => resolve("没有写成，再试一次", source.rewriteExport),
    toggleDelete(key: string) {
      const { step } = view;
      if (step?.kind !== "deletes") return;
      set({ step: { ...step, picked: step.picked.includes(key) ? step.picked.filter((k) => k !== key) : [...step.picked, key] } });
    },
    /** 勾上的从系统日历里删掉；keep 是保留原日程，只解除关联 */
    settleDeletes(keep: boolean) {
      const { step, status } = view;
      if (step?.kind !== "deletes" || !status) return Promise.resolve();
      const items = status.deletes.filter((item) => step.picked.includes(itemKey(item))).map(itemRef);
      if (items.length === 0) return Promise.resolve();
      return busy(keep ? "没有处理成，再试一次" : "没有删成，再试一次", async () => {
        settle(await (keep ? source.keepOriginals(items) : source.confirmDeletes(items)));
        // 还有没处理的，抽屉留着，接着选
        if (view.step?.kind === "deletes") set({ step: { kind: "deletes", picked: [] } });
        dataChanged();
      });
    },
    /** 换回系统那边的值。还有别的冲突时抽屉留着 */
    revert(id: string) {
      return busy("没有换成，再试一次", async () => {
        settle(await source.revertConflict(id));
        dataChanged();
      });
    },
    restore,

    showWithdraw: () => showWithdraw(),
    withdraw() {
      const { step } = view;
      if (step?.kind !== "withdraw" || step.preview.token === null) return Promise.resolve();
      const { token } = step.preview;
      return busy("没有撤回成，再试一次", async () => {
        try {
          const { removed, failed, status } = await source.withdrawTodos(token);
          settle(status);
          notice(withdrawnText(removed, failed));
        } catch (error) {
          if (!hasCode(error, "preview_changed")) throw error;
          return set({ step: { kind: "withdraw", preview: await source.previewWithdraw(), changed: true } });
        }
        set({ step: null });
        dataChanged();
      });
    },

    /** 打开时先列出找到的，确认了才读入；关闭先问已经读入的怎么办 */
    setDays(on: boolean) {
      if (!on) return set({ daysRefused: null, step: { kind: "daysClose", remove: false } });
      return busy("系统日历没有读出来，再试一次", () => previewDays(false));
    },
    toggleDay(key: string) {
      const { step } = view;
      if (step?.kind !== "days") return;
      set({ step: { ...step, skipped: step.skipped.includes(key) ? step.skipped.filter((k) => k !== key) : [...step.skipped, key] } });
    },
    confirmDays() {
      const { step } = view;
      if (step?.kind !== "days" || step.preview.token === null) return Promise.resolve();
      const { preview: { token, items }, skipped } = step;
      return busy("没有读入成，再试一次", async () => {
        try {
          settle(await source.confirmDays(token, skipped));
        } catch (error) {
          if (!hasCode(error, "preview_changed")) throw error;
          return previewDays(true, skipped);
        }
        set({ step: null });
        dataChanged();
        const count = items.length - skipped.length;
        notice(count > 0 ? `已读入 ${count} 个特殊日` : "已打开，以后加的会自动读进来");
      });
    },
    setRemoveDays(remove: boolean) {
      if (view.step?.kind === "daysClose") set({ step: { kind: "daysClose", remove } });
    },
    closeDays() {
      const { step } = view;
      if (step?.kind !== "daysClose") return Promise.resolve();
      return resolve("没有关掉，再试一次", () => source.disableDays(step.remove ? "remove" : "keep"));
    },
  };
}

export type Exporting = ReturnType<typeof createExporting>;

const all = new WeakMap<SystemSource, Exporting>();

/** 设置页和外壳里的自动比对共用一份，比对完设置页跟着变。 */
export function exportingOf(source: SystemSource): Exporting {
  let mine = all.get(source);
  if (!mine) {
    mine = createExporting(source);
    all.set(source, mine);
  }
  return mine;
}
