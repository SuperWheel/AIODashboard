import type { AppSources } from "../api/sources";
import { createFakeClient } from "../assistant/fake/fakeClient";
import { createFakeSpeech } from "../assistant/fake/fakeSpeech";
import { sourceStore } from "../assistant/fake/store";
import { currentTime } from "../model/clock";
import { AssistantHost } from "./AssistantHost";
import type { AssistantSlot } from "./slots";

/** 浏览器里看界面用：示例后端和示例语音，确认后写进 ?demo 的示例数据，刷新就没了。 */
export function createPreviewAssistant({ todo, days, settings }: AppSources): AssistantSlot {
  const client = createFakeClient({
    now: currentTime,
    store: sourceStore({
      todo,
      days,
      preferences: settings.readPreferences,
      savePreferences: settings.savePreferences,
    }),
  });
  const speech = createFakeSpeech();
  return (props) => <AssistantHost {...props} client={client} speech={speech} />;
}
