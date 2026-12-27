import { useEffect, useState } from "react";
import NextApp from "./NextApp";
import { tauriSources, type AppSources } from "./api/sources";
import type { AssistantSlot } from "./shell/slots";

const wantsDemo =
  import.meta.env.DEV && new URLSearchParams(window.location.search).has("demo");

/** 新外壳的启动点：开发时加 ?demo 全部页面用示例数据，正式构建里这条路径会被整段去掉。 */
export default function Boot() {
  const [sources, setSources] = useState<AppSources | null>(wantsDemo ? null : tauriSources);
  const [assistant, setAssistant] = useState<AssistantSlot>();

  // 助手还只有假后端，确认后不会真的写入，所以只在开发时挂上。真后端见 openspec 011 切片 3。
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    void import("./shell/previewAssistant").then((m) => setAssistant(() => m.previewAssistant));
  }, []);

  useEffect(() => {
    if (!import.meta.env.DEV || !wantsDemo) return;
    void import("./api/demoSources").then((m) => setSources(m.createDemoSources()));
  }, []);

  return sources && <NextApp sources={sources} assistant={assistant} />;
}
