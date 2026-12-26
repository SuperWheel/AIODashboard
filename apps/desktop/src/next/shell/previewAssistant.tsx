import { useRef, useState, useSyncExternalStore } from "react";
import { Assistant, createAssistantController, type AssistantPage } from "../assistant";
import { createFakeClient } from "../assistant/fake/fakeClient";
import { createFakeSpeech } from "../assistant/fake/fakeSpeech";
import { showNotice } from "./Notice";
import type { PageKey } from "./pages";
import type { AssistantSlot, AssistantSlotProps } from "./slots";

const pageKey = (page: AssistantPage): PageKey => (page === "overview" ? "home" : page);

function PreviewAssistant(props: AssistantSlotProps) {
  const latest = useRef(props);
  latest.current = props;
  // 只建一次：切换页面时对话要留着
  const [controller] = useState(() =>
    createAssistantController({
      client: createFakeClient(),
      speech: createFakeSpeech(),
      onNavigate: (page) => latest.current.navigate(pageKey(page)),
      onDataChanged: () => latest.current.onDataChanged(),
    }),
  );
  const { surface, voice } = useSyncExternalStore(controller.subscribe, controller.getState);

  return (
    <>
      <Assistant
        controller={controller}
        orb={props.page === "home"}
        onAdd={() => showNotice("「+」要加什么还没定")}
      />
      {(surface !== "closed" || voice) && (
        <p className="pointer-events-none absolute inset-x-0 top-2 m-0 text-center text-[12px] text-[var(--nx-ink-3)]">
          示例回复，不会写入
        </p>
      )}
    </>
  );
}

/** 开发时用假后端把助手挂进外壳，用来看界面和流程。 */
export const previewAssistant: AssistantSlot = (props) => <PreviewAssistant {...props} />;
