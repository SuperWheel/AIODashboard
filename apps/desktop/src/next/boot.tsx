import { useEffect, useState } from "react";
import NextApp from "./NextApp";
import { tauriSources, type AppSources } from "./api/sources";
import { realAssistant } from "./shell/AssistantHost";
import type { AssistantSlot } from "./shell/slots";

const wantsDemo =
  import.meta.env.DEV && new URLSearchParams(window.location.search).has("demo");

interface Setup {
  sources: AppSources;
  assistant: AssistantSlot;
}

/** 新外壳的启动点：开发时加 ?demo 全部页面和助手用示例数据，正式构建里这条路径会被整段去掉。 */
export default function Boot() {
  const [setup, setSetup] = useState<Setup | null>(
    wantsDemo ? null : { sources: tauriSources, assistant: realAssistant },
  );

  useEffect(() => {
    if (!import.meta.env.DEV || !wantsDemo) return;
    // 严格模式会跑两遍：只留最后一份，否则助手和页面可能各拿一份示例数据
    let live = true;
    void Promise.all([import("./api/demoSources"), import("./shell/previewAssistant")]).then(
      ([demo, preview]) => {
        if (!live) return;
        const sources = demo.createDemoSources();
        setSetup({ sources, assistant: preview.createPreviewAssistant(sources) });
      },
    );
    return () => {
      live = false;
    };
  }, []);

  return setup && <NextApp {...setup} />;
}
