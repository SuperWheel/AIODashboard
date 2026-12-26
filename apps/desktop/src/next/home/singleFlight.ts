/**
 * 同一时间只跑一次读取。轮询撞上还没结束的读取就跳过，不会把慢请求一轮轮作废；
 * force 表示「之前读到的可能已经过时」，等当前这次结束后再补一次。
 */
export function singleFlight(run: () => Promise<void>): (force: boolean) => void {
  let running = false;
  let again = false;
  return (force) => {
    if (running) {
      again ||= force;
      return;
    }
    running = true;
    void (async () => {
      try {
        do {
          again = false;
          await run();
        } while (again);
      } finally {
        running = false;
      }
    })();
  };
}
