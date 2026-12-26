import { useEffect, useState } from "react";
import NextApp from "./NextApp";
import { tauriTodoSource, type TodoSource } from "./api/source";
import { localDay } from "./model/day";

const wantsDemo =
  import.meta.env.DEV && new URLSearchParams(window.location.search).has("demo");

/** 新外壳的启动点：开发时加 ?demo 用示例数据，正式构建里这条路径会被整段去掉。 */
export default function Boot() {
  const [source, setSource] = useState<TodoSource | null>(wantsDemo ? null : tauriTodoSource);

  useEffect(() => {
    if (!import.meta.env.DEV || !wantsDemo) return;
    void import("./api/demo").then((m) => setSource(m.createDemoSource(localDay(new Date()))));
  }, []);

  return source && <NextApp source={source} />;
}
