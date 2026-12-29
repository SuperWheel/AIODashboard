import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { Assistant } from "./Assistant";
import type { AssistantController } from "./controller";
import { GlassScene } from "./GlassVeil";
import { INITIAL_STATE, type AssistantState } from "./state";

vi.mock("./Composer", () => ({ Composer: () => <div /> }));
vi.mock("./Conversation", () => ({ Conversation: () => <div />, Intro: () => <div /> }));
vi.mock("./History", () => ({ History: () => <div /> }));

// Node 只替身宿主节点，Portal 和节点复用走 ReactDOM。
class Host extends EventTarget {
  nodeType = 1;
  tagName = "DIV";
  ownerDocument = document;
  clientWidth = 390;
  style = { setProperty: vi.fn() };
  dataset: { ready?: string } = {};
  width = 32;
  paint = vi.fn();
  getBoundingClientRect() { return { height: 2400 / 2.625 }; }
  getContext() {
    return { createLinearGradient: () => ({ addColorStop: vi.fn() }), fillRect: this.paint };
  }
  children: Host[] = [];
  attributes = new Map<string, string>();
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  appendChild(child: Host) { this.children.push(child); }
  insertBefore(child: Host, next: Host) { this.children.splice(this.children.indexOf(next), 0, child); }
  removeChild(child: Host) { this.children.splice(this.children.indexOf(child), 1); }
}

afterEach(() => vi.unstubAllGlobals());

it("玻璃跟页面同层，开关、历史、换会话和流式出字都复用三层玻璃", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { createElement: () => new Host() }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("devicePixelRatio", 2.625);
  const container = new Host();
  const root = createRoot(container as unknown as HTMLElement);
  let state = INITIAL_STATE;
  let notify = () => {};
  const controller = {
    getState: () => state,
    subscribe(fn: () => void) { notify = fn; return () => {}; },
  } as AssistantController;
  try {
    act(() => root.render(
      <GlassScene background={<div className="page" />} themed>
        <Assistant controller={controller} orb={false} />
      </GlassScene>
    ));
    const [scene, foreground] = container.children;
    expect(scene.attributes.get("class")).toBe("as-scene nx");
    expect(scene.children[0].attributes.get("class")).toBe("page");
    expect(foreground.attributes.get("class")).toContain("as-root");
    const current = () => scene.children[1].children[0];
    const veil = current();
    expect(veil.attributes.get("class")).toBe("as-veil");
    const layers = [...veil.children];
    expect(layers.map(node => node.attributes.get("class"))).toEqual([
      "as-veil-light", "as-veil-medium", "as-veil-heavy",
    ]);
    function update(patch: Partial<AssistantState>, end: string) {
      act(() => { state = { ...state, ...patch }; notify(); });
      expect(current()).toBe(veil);
      layers.forEach((node, i) => expect(veil.children[i]).toBe(node));
      expect(veil.attributes.get("data-open")).toBe(String(state.surface !== "closed"));
      expect(veil.style.setProperty).toHaveBeenLastCalledWith("--as-h1", end);
    }
    update({ surface: "chat" }, "56%");
    update({ menu: true }, "20%");
    expect(veil.attributes.has("data-stagger")).toBe(false);
    update({ menu: false, messages: [{ role: "user", id: "a", text: "你好" }] }, "16%");
    update({ surface: "history" }, "20%");
    expect(veil.attributes.get("data-stagger")).toBe("true");
    update({ surface: "chat", messages: [{ role: "user", id: "b", text: "再问" }] }, "16%");
    expect(veil.attributes.get("data-stagger")).toBe("true");
    const writes = veil.style.setProperty.mock.calls.length;
    update({ messages: [...state.messages, { role: "assistant", id: "c", text: "好", status: "streaming", results: [] }] }, "16%");
    update({ composer: "输入中", menu: true }, "16%");
    expect(veil.style.setProperty).toHaveBeenCalledTimes(writes);
    update({ menu: false, messages: [] }, "56%");
    expect(veil.attributes.has("data-stagger")).toBe(false);
    update({ surface: "closed" }, "56%");
    const tints = layers[2].children[0].children;
    expect(tints).toHaveLength(4);
    for (const tint of tints) {
      expect(tint.paint).toHaveBeenCalledExactlyOnceWith(0, 0, 32, 2400);
      tint.dispatchEvent(new Event("contextlost"));
      expect(tint.dataset.ready).toBeUndefined();
      tint.dispatchEvent(new Event("contextrestored"));
      expect(tint.dataset.ready).toBe("true");
      expect(tint.paint).toHaveBeenCalledTimes(2);
    }
  } finally {
    act(() => root.unmount());
  }
});

it("整屏蒙版不逐帧插值，开关透明度只放在各层自己身上", async () => {
  const { readFileSync } = await vi.importActual<{
    readFileSync(path: URL, encoding: "utf8"): string;
  }>("node:fs");
  const css = readFileSync(new URL("./assistant.css", import.meta.url), "utf8");
  const styles = css.slice(css.indexOf(".as-scene {"), css.indexOf(".as-scroll {"));
  expect(styles).toContain("background: inherit");
  expect(styles).toContain("filter: opacity(1)");
  expect(styles).not.toMatch(/@property|transition:[^;]*(?:--as-[lmh]\d|background|\ball\b)/);
  expect(styles).toContain("mask-image 0s var(--as-delay) allow-discrete");
  expect(styles.match(/--as-delay: \d+ms/g)).toEqual(["--as-delay: 102ms", "--as-delay: 68ms", "--as-delay: 34ms"]);
  const tokens = readFileSync(new URL("../tokens.css", import.meta.url), "utf8");
  expect(tokens).toContain(".nx[data-next-shell]:has(> .as-scene.nx)");
  expect(styles.match(/\.as-veil(?:\[.*?\])? \{[^}]*\}/g)?.join("")).not.toContain("opacity");
  expect(styles).toMatch(/\.as-veil > div \{[^}]*transition: opacity [^;]*transform/);
});

it("加号菜单从全高开始，开合和中途反向都抵消渐隐线的位移", async () => {
  const { useRaise } = await import("./useRaise");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", { HTMLIFrameElement: class {} });
  vi.stubGlobal("document", Object.assign(new EventTarget(), { createElement: () => new Host() }));
  const root = createRoot(new Host() as unknown as HTMLElement);
  const track = () => vi.fn((_frames: Keyframe[]) => ({
    currentTime: 70, finished: new Promise<void>(() => {}), cancel: vi.fn(),
  }));
  const clip = { animate: track() };
  const log = { animate: track(), parentElement: clip, scrollHeight: 1000, scrollTop: 400, clientHeight: 600 };
  const el = {
    animate: track(), style: { top: "" }, offsetTop: 0, offsetHeight: 800, offsetParent: { clientHeight: 800 },
    querySelector: () => log,
  };
  const layer = { current: el as unknown as HTMLElement };
  function Probe({ open }: { open: boolean }) {
    useRaise(layer, open, 240);
    return null;
  }
  try {
    for (const open of [true, false, true]) {
      act(() => root.render(<Probe open={open} />));
      expect(el.style.top).toBe("");
      const frames = el.animate.mock.lastCall![0];
      const dy = (frame: Keyframe) => parseFloat(String(frame.translate).split(" ")[1]);
      expect(frames.length).toBeGreaterThan(1);
      frames.forEach((frame, i) => {
        expect(dy(frame) + dy(clip.animate.mock.lastCall![0][i])).toBe(0);
        expect(dy(log.animate.mock.lastCall![0][i])).toBe(dy(frame));
      });
    }
    expect(el.animate).toHaveBeenCalledTimes(3);
  } finally {
    act(() => root.unmount());
  }
});
