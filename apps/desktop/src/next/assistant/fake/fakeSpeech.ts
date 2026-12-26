import { SpeechError, type SpeechErrorCode, type SpeechRecognizer } from "../client";
import { revisionText, sampleText } from "./samples";

export function createFakeSpeech(options: {
  script?: () => string;
  stepMs?: number;
  fail?: () => SpeechErrorCode | null;
} = {}): SpeechRecognizer {
  let count = 0;
  const script = options.script ?? (() => count++ === 0 ? sampleText : revisionText);
  const step = options.stepMs ?? 130;

  return {
    start({ onTranscript, onError }) {
      const error = options.fail?.();
      const chars = Array.from(error ? "" : script());
      let heard = "";
      let index = 0;
      let stopped: Promise<string> | undefined;
      let finish: ((text: string) => void) | undefined;

      function tick() {
        if (error) {
          onError(new SpeechError(error));
          return;
        }
        heard += chars.slice(index, index + 2).join("");
        index += 2;
        if (index >= chars.length) {
          onTranscript({ stable: heard, partial: "" });
          return;
        }
        timer = setTimeout(tick, step);
        const split = heard.search(/[^，。；、！？,.!?;\n]*$/);
        onTranscript({ stable: heard.slice(0, split), partial: heard.slice(split) });
      }

      let timer = setTimeout(tick, error ? 0 : step);
      return {
        stop() {
          if (!stopped) {
            clearTimeout(timer);
            const text = heard.trim().replace(/[,，]+$/, "").trimEnd();
            stopped = new Promise<string>(resolve => {
              finish = resolve;
              timer = setTimeout(() => resolve(text), 120);
            });
          }
          return stopped;
        },
        cancel() {
          clearTimeout(timer);
          finish?.("");
          stopped = Promise.resolve("");
        },
      };
    },
  };
}
