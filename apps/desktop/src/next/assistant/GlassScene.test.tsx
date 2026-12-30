import { act, useLayoutEffect, type RefObject } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { Assistant } from "./Assistant";
import type { AssistantController } from "./controller";
import { GlassScene } from "./GlassVeil";
import { INITIAL_STATE, type AssistantState } from "./state";

let grow: (height: number) => void;
vi.mock("./Composer", () => ({
  Composer: ({ onGrow }: { onGrow: typeof grow }) => { grow = onGrow; return <div />; },
}));
vi.mock("./Conversation", () => ({
  Conversation: () => <div />,
  Intro: ({ introRef, grow }: { introRef: RefObject<HTMLDivElement>; grow: number }) =>
    <div ref={introRef} data-grow={grow} />,
}));
vi.mock("./AttachMenu", () => ({
  AttachMenu: ({ onHeight }: { onHeight(height: number): void }) => {
    useLayoutEffect(() => onHeight(240), [onHeight]);
    return null;
  },
}));
vi.mock("./ConsentDialog", () => ({ ConsentDialog: () => null }));
vi.mock("./History", () => ({ History: () => <div /> }));
vi.mock("./VoiceScreens", () => ({ OrbVoiceScreen: () => <div /> }));

// Node 只替身宿主节点，Portal 和节点复用走 ReactDOM。
class Host extends EventTarget {
  nodeType = 1;
  tagName = "DIV";
  ownerDocument = document;
  clientWidth = 390;
  style = { setProperty: vi.fn(), top: "" };
  dataset: { ready?: string; snap?: string } = {};
  offsetParent?: Host;
  clientHeight = 914;
  get offsetHeight(): number { return this.clientHeight - this.offsetTop; }
  get offsetTop(): number {
    const room = this.attributes.get("data-grow");
    return room ? this.offsetParent!.offsetHeight - 326 - Number(room) : parseFloat(this.style.top) || 0;
  }
  resize = () => {};
  animate?: () => { finished: Promise<void>; cancel(): void };
  querySelector() { return null; }
  width = 32;
  paint = vi.fn();
  getContext() {
    return { createLinearGradient: () => ({ addColorStop: vi.fn() }), fillRect: this.paint };
  }
  children: Host[] = [];
  attributes = new Map<string, string>();
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  appendChild(child: Host) { child.offsetParent = this; this.children.push(child); }
  insertBefore(child: Host, next: Host) {
    child.offsetParent = this;
    this.children.splice(this.children.indexOf(next), 0, child);
  }
  removeChild(child: Host) { this.children.splice(this.children.indexOf(child), 1); }
}

afterEach(() => vi.unstubAllGlobals());

it("玻璃跟页面同层，开场跟随布局，开关、历史、换会话和流式出字都复用三层玻璃", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { createElement: () => new Host() }));
  vi.stubGlobal("ResizeObserver", class {
    constructor(private measure: () => void) {}
    observe(node: Host) { node.resize = this.measure; }
    disconnect() {}
  });
  let firstFrame = () => {};
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => { firstFrame = fn; return 1; });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("getComputedStyle", () => ({ height: `${2400 / 2.625}px` }));
  vi.stubGlobal("devicePixelRatio", 2.625);
  const container = new Host();
  const root = createRoot(container as unknown as HTMLElement);
  let state = INITIAL_STATE;
  let notify = () => {};
  const controller = {
    attachable: true,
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
    const tints = [...layers[2].children[0].children];
    const calls = () => veil.style.setProperty.mock.calls;
    const value = (name: string) => [...calls()].reverse().find(([key]) => key === name)?.[1];
    expect(layers.map(node => node.attributes.get("class"))).toEqual([
      "as-veil-light", "as-veil-medium", "as-veil-heavy",
    ]);
    const variables = () => Object.fromEntries(calls());
    function update(patch: Partial<AssistantState>, view: "intro" | "chat" | "history" | "voice") {
      act(() => { state = { ...state, ...patch }; notify(); });
      expect(current()).toBe(veil);
      layers.forEach((node, i) => expect(veil.children[i]).toBe(node));
      expect(veil.attributes.get("data-open")).toBe(String(state.surface !== "closed" || !!state.voice));
      expect(veil.attributes.has("data-intro")).toBe(view === "intro");
      if (view !== "intro") {
        const coords = {
          chat: [0, 5, 3, 10, 6, 16],
          history: [0, 6, 4, 12, 9, 20],
          voice: [16, 25.6, 22.4, 35.2, 30.4, 48],
        }[view];
        const keys = ["l0", "l1", "m0", "m1", "h0", "h1"];
        expect(variables()).toEqual(Object.fromEntries(keys.map((key, i) => [`--as-${key}`, `${coords[i]}%`])));
      }
    }
    update({ surface: "chat" }, "intro");
    const panel = foreground.children[0].children[0];
    function checkTop(top: number) {
      expect(variables()).toMatchObject({ "--as-l1": "5%", "--as-m1": "7%", "--as-h1": "8%" });
      for (const [key, percent] of [["l0", 16], ["m0", 13], ["h0", 8]] as const) {
        const shift = value(`--as-${key}`);
        expect(shift).toMatch(/px$/);
        expect(parseFloat(shift)).toBeCloseTo(Math.max(0, top - 14 - 914 * percent / 100));
      }
      layers.forEach((node, i) => expect(veil.children[i]).toBe(node));
      tints.forEach((tint, i) => {
        expect(layers[2].children[0].children[i]).toBe(tint);
        expect(tint.paint).toHaveBeenCalledTimes(1);
      });
    }
    expect(veil.dataset.snap).toBe("true");
    checkTop(588);
    firstFrame();
    expect(veil.dataset.snap).toBeUndefined();
    const before = calls().length;
    const nodes = [veil, ...layers, layers[2].children[0], ...tints];
    const styleWrites = () => nodes.map(node => node.style.setProperty.mock.calls.length);
    const initial = styleWrites();
    update({ composer: "同一行" }, "intro");
    update({ composer: "同一行再输入" }, "intro");
    expect(styleWrites()).toEqual(initial);
    act(() => { panel.clientHeight = 564; panel.resize(); });
    checkTop(238);
    act(() => grow(42));
    checkTop(196);
    act(() => grow(108));
    checkTop(130);
    act(() => { panel.clientHeight = 511; panel.resize(); });
    checkTop(77);
    const clamped = styleWrites();
    act(() => { panel.clientHeight = 454; panel.resize(); });
    checkTop(20);
    expect(styleWrites()).toEqual(clamped);
    act(() => { panel.clientHeight = 914; panel.resize(); });
    checkTop(480);
    act(() => grow(0));
    update({ notice: { text: "提示", fix: { label: "设置", url: "/" } } }, "intro");
    checkTop(532);
    let finish!: () => void;
    panel.animate = () => ({ finished: new Promise<void>(resolve => { finish = resolve; }), cancel() {} });
    update({ notice: null, menu: true }, "intro");
    expect(panel.style.top).toBe("");
    checkTop(364);
    const moving = styleWrites();
    await act(async () => finish());
    panel.animate = undefined;
    expect(panel.style.top).toBe("224px");
    act(() => panel.resize());
    checkTop(364);
    expect(styleWrites()).toEqual(moving);
    expect(new Set(calls().slice(before).map(([key]) => key))).toEqual(new Set(["--as-l0", "--as-m0", "--as-h0"]));
    expect(veil.attributes.has("data-stagger")).toBe(false);
    update({ menu: false, messages: [{ role: "user", id: "a", text: "你好" }] }, "chat");
    update({ surface: "history" }, "history");
    expect(veil.attributes.get("data-stagger")).toBe("true");
    update({ surface: "chat", messages: [{ role: "user", id: "b", text: "再问" }] }, "chat");
    expect(veil.attributes.get("data-stagger")).toBe("true");
    const writes = veil.style.setProperty.mock.calls.length;
    update({ messages: [...state.messages, { role: "assistant", id: "c", text: "好", status: "streaming", results: [] }] }, "chat");
    update({ composer: "输入中", menu: true }, "chat");
    expect(veil.style.setProperty).toHaveBeenCalledTimes(writes);
    update({ menu: false, messages: [] }, "intro");
    expect(veil.attributes.has("data-stagger")).toBe(false);
    checkTop(588);
    update({ surface: "closed" }, "intro");
    checkTop(588);
    update({ surface: "chat" }, "intro");
    act(() => grow(84));
    expect(veil.dataset.snap).toBe("true");
    checkTop(504);
    firstFrame();
    update({ surface: "closed" }, "intro");
    checkTop(504);
    update({ voice: {
      origin: "orb", started_at: 1000, transcript: { stable: "", partial: "" },
      dy: 0, release: "send", finishing: false,
    } }, "voice");
    update({ voice: null }, "voice");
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
  const intro = styles.match(/\.as-veil\[data-intro\] > div \{[^}]*\}/)?.[0];
  expect(intro).toContain("--as-shift: var(--as-from)");
  expect(intro).toContain("mask-image: linear-gradient(180deg, transparent 0%, #000 var(--as-to))");
  expect(intro).not.toContain("calc(");
  expect(styles).toMatch(/\.as-veil-tint:not\(\.as-veil-smooth\) \{\s*transform: translateY\(calc\(-1 \* var\(--as-shift\)\)\)/);
  expect(styles).not.toMatch(/scaleY|--as-extent|--as-stretch/);
  expect(styles).toMatch(/\.as-veil\[data-snap\] > div,[^{]+\{\s*transition: opacity 340ms ease;/);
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
