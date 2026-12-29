import type { SettingsSource, SyncStatus } from "../settings/types";

/** 前台每隔多久同步一次 */
export const TICK_MS = 30_000;
/** 最后一次写入过多久才同步 */
export const WRITE_DELAY_MS = 2_000;
/** 连续失败时最长的间隔 */
export const MAX_BACKOFF_MS = 5 * 60_000;

export type SyncBackend = Pick<SettingsSource, "syncConfig" | "syncStatus" | "syncNow">;

export interface AutoSync {
  /** 进入前台马上同步并开始定时，退到后台停掉定时 */
  setForeground(on: boolean): void;
  /** 还在前台，但用户刚切回这个窗口：补一次，退避期间不补 */
  poke(): void;
  /** 本机写入成功后调用，停下来一会儿才同步 */
  noteWrite(): void;
  /** 换了服务器或令牌：之前的失败和进度都不算数，马上试一次 */
  configChanged(): void;
  /** 手动同步。排在正在跑的那次后面，报错交给调用方 */
  run(): Promise<SyncStatus>;
  /** 本机数据可能变了，页面要重新读取。返回取消订阅 */
  onChanged(listener: () => void): () => void;
  /** 每次同步结束后的状态，失败也有 */
  onStatus(listener: (status: SyncStatus) => void): () => void;
}

/**
 * 决定什么时候同步（变更包 010 的 ADDED-12）。同步本身在 core 的 sync_service。
 * 自动触发失败只退避，不提示；没传上去的留在本机，下次续传。
 */
export function createAutoSync(backend: SyncBackend): AutoSync {
  const changed = new Set<() => void>();
  const statuses = new Set<(status: SyncStatus) => void>();
  let foreground = false;
  let ticker: ReturnType<typeof setTimeout> | undefined;
  let writeTimer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let active = 0;
  let failures = 0;
  let retryAt = 0;
  /** 页面上次读数据时的游标和报错。别的进程（命令行）拉过，也会和它对不上 */
  let seen: Pick<SyncStatus, "cursor" | "last_error"> | null = null;

  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    active++;
    const mine = queue.then(job).finally(() => active--);
    queue = mine.catch(() => {});
    return mine;
  }

  function report(status: SyncStatus, recovered: boolean) {
    // 自己刚传上去的也会让游标前进，多读一次无妨。
    // 缺图不算同步失败，只写在 last_error 里。图片补齐时游标不动，所以报错变了也要通知
    const moved = status.cursor !== seen?.cursor || status.last_error !== seen.last_error;
    seen = status;
    statuses.forEach((listener) => listener(status));
    if (moved || recovered) changed.forEach((listener) => listener());
  }

  async function attempt(): Promise<SyncStatus> {
    seen ??= await backend.syncStatus();
    const status = await backend.syncNow();
    const recovered = failures > 0;
    failures = 0;
    retryAt = 0;
    report(status, recovered);
    return status;
  }

  async function failed() {
    failures++;
    retryAt = Date.now() + Math.min(TICK_MS * 2 ** failures, MAX_BACKOFF_MS);
    // 失败前可能已经拉到一部分
    const status = await backend.syncStatus().catch(() => null);
    if (status) report(status, false);
  }

  const run = () =>
    enqueue(async () => {
      try {
        return await attempt();
      } catch (e) {
        await failed();
        throw e;
      }
    });

  function arm() {
    clearTimeout(ticker);
    if (foreground) ticker = setTimeout(auto, Math.max(TICK_MS, retryAt - Date.now()));
  }

  function auto() {
    if (active > 0 || Date.now() < retryAt) return arm();
    void enqueue(async () => {
      try {
        const { url, token_set } = await backend.syncConfig();
        if (url && token_set) await attempt();
      } catch (e) {
        console.warn("[next] 自动同步没有成功", e);
        await failed();
      }
    }).then(arm);
  }

  function afterWrite() {
    // 正在跑的那次可能没带上刚写的，等它结束再来
    if (active > 0) return noteWrite();
    writeTimer = undefined;
    auto();
  }
  function noteWrite() {
    clearTimeout(writeTimer);
    writeTimer = setTimeout(afterWrite, WRITE_DELAY_MS);
  }

  const subscribe = <T>(set: Set<T>, listener: T) => {
    set.add(listener);
    return () => void set.delete(listener);
  };

  return {
    setForeground(on) {
      foreground = on;
      clearTimeout(ticker);
      if (on) {
        retryAt = 0;
        auto();
      } else if (writeTimer !== undefined) {
        // 手机上写完就切走很常见，趁进程还活着先送出去
        clearTimeout(writeTimer);
        writeTimer = undefined;
        auto();
      }
    },
    poke: auto,
    noteWrite,
    configChanged() {
      void enqueue(async () => {
        seen = null;
        failures = 0;
        retryAt = 0;
      }).then(auto);
    },
    run,
    onChanged: (listener) => subscribe(changed, listener),
    onStatus: (listener) => subscribe(statuses, listener),
  };
}

type Method = (...args: never[]) => Promise<unknown>;

/** 给数据来源包一层：methods 里的方法成功后调用 wrote。漏列的写入最迟 30 秒后也会同步。 */
export function afterWrites<T extends object>(
  source: T,
  methods: readonly (keyof T)[],
  wrote: () => void,
): T {
  const wrapped = { ...source };
  for (const name of methods) {
    const write = source[name] as Method;
    wrapped[name] = (async (...args: never[]) => {
      const result = await write.apply(source, args);
      wrote();
      return result;
    }) as T[typeof name];
  }
  return wrapped;
}

/** 把窗口的前后台变化接给同步。电脑上切到别的应用时窗口仍可见，回来只有 focus。返回解绑。 */
export function watchForeground(
  sync: Pick<AutoSync, "setForeground" | "poke">,
  doc: Pick<Document, "visibilityState"> & EventTarget = document,
  win: EventTarget = window,
): () => void {
  const onVisibility = () => sync.setForeground(doc.visibilityState === "visible");
  const onFocus = () => sync.poke();
  onVisibility();
  doc.addEventListener("visibilitychange", onVisibility);
  win.addEventListener("focus", onFocus);
  return () => {
    doc.removeEventListener("visibilitychange", onVisibility);
    win.removeEventListener("focus", onFocus);
    sync.setForeground(false);
  };
}
