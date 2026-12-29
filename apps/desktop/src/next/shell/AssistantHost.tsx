import { useRef, useState } from "react";
import {
  Assistant, createAssistantController, SpeechError, type AssistantClient, type SpeechRecognizer,
} from "../assistant";
import { browse } from "../assistant/tauri/browse";
import { tauriAssistantClient } from "../assistant/tauri/client";
import { useClock } from "../home/useClock";
import type { AssistantSlot, AssistantSlotProps } from "./slots";

/** 还没有接语音识别：长按时说明一声，退回打字。 */
const noSpeech: SpeechRecognizer = {
  start({ onError }) {
    onError(new SpeechError("unavailable"));
    return { stop: async () => "", cancel() {} };
  },
};

/** 把助手挂进外壳。真实后端和示例后端用的是同一个组件。 */
export function AssistantHost({ client, speech, openLink, onDataChanged, orb, holdToTalk }: AssistantSlotProps & {
  client: AssistantClient;
  speech: SpeechRecognizer;
}) {
  const latest = useRef({ openLink, onDataChanged });
  latest.current = { openLink, onDataChanged };
  // 只建一次：切换页面时对话要留着
  const [controller] = useState(() =>
    createAssistantController({
      client,
      speech,
      onOpen: (url) => latest.current.openLink(url),
      onBrowse: browse,
      onDataChanged: () => latest.current.onDataChanged(),
    }),
  );
  return (
    <Assistant
      controller={controller}
      orb={orb}
      holdToTalk={holdToTalk}
      now={useClock()}
      onNewTodo={() => controller.follow("aiolist://new/todo")}
    />
  );
}

export const realAssistant: AssistantSlot = (props) => (
  <AssistantHost {...props} client={tauriAssistantClient} speech={noSpeech} />
);
