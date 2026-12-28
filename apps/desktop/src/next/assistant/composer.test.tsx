import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DURATION, EASE } from "../motion";
import { Composer } from "./Composer";
import { ComposerAction } from "./ComposerAction";
import { ComposerSheet } from "./ComposerSheet";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

function elements(node: ReactNode): ReactElement[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<{ children?: ReactNode }>(child) ? [child, ...elements(child.props.children)] : []
  );
}

/** 没有 DOM 环境：取出渲染结果里的处理函数直接调用，输入框换成只记录调用的替身 */
function setup(value: string, historyOpen = false, replying = false) {
  const calls: string[] = [];
  const call = (name: string) => () => void calls.push(name);
  let tree: ReactNode;
  let action: ReactNode;
  function Probe() {
    tree = Composer({
      value,
      replying,
      focus: false,
      historyOpen,
      hidden: false,
      onFocused: call("focused"),
      onGrow: () => {},
      onChange: call("change"),
      onSubmit: call("submit"),
      onStop: call("stop"),
      onHistory: call("history"),
      onAdd: call("add"),
      onVoice: call("voice"),
    });
    action = ComposerAction(elements(tree).find((e) => e.type === ComposerAction)!.props);
    return null;
  }
  renderToStaticMarkup(<Probe />);
  const all = [...elements(tree), ...elements(action)];
  const textarea = all.find((e) => e.type === "textarea" && !e.props.readOnly) as ReactElement & { ref: { current: unknown } };
  const selection = vi.fn();
  textarea.ref.current = { blur: call("blur"), focus: call("focus"), setSelectionRange: selection };
  const button = (label: string) => all.find((e) => e.type === "button" && e.props["aria-label"] === label);
  const preventDefault = vi.fn();
  const enter = ({ isComposing = false, ...over }: { isComposing?: boolean; keyCode?: number; shiftKey?: boolean } = {}) =>
    textarea.props.onKeyDown({ key: "Enter", keyCode: 13, shiftKey: false, nativeEvent: { isComposing }, preventDefault, ...over });
  const root = tree as ReactElement;
  return { calls, button, enter, preventDefault, root, all, selection };
}

describe("发送后收起键盘", () => {
  it("点发送：先失焦，再发送", () => {
    const { calls, button } = setup("买牛奶");
    button("发送")!.props.onClick();
    expect(calls).toEqual(["blur", "submit"]);
  });

  it("按下发送按钮的那一刻还不失焦", () => {
    const { calls, button, preventDefault } = setup("买牛奶");
    button("发送")!.props.onMouseDown({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(calls).toEqual([]);
  });

  it("回车和点发送一样", () => {
    const { calls, enter, preventDefault } = setup("买牛奶");
    enter();
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(calls).toEqual(["blur", "submit"]);
  });

  it.each([
    ["组字中", { isComposing: true }],
    ["229", { keyCode: 229 }],
    ["Shift+回车", { shiftKey: true }],
  ])("%s 不发送，也不失焦", (_, event) => {
    const { calls, enter, preventDefault } = setup("买牛奶");
    enter(event);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it.each(["", "  "])("没有文字时（%j）右边是加号，点它不失焦；回车什么也不做", (value) => {
    const { calls, button, enter } = setup(value);
    expect(button("发送")).toBeUndefined();
    enter();
    expect(calls).toEqual([]);
    button("添加图片或链接")!.props.onClick();
    expect(calls).toEqual(["add"]);
  });
});

describe("助手正在回复", () => {
  it("输入框空着时右边是停止，点它不失焦；回车什么也不做", () => {
    const { calls, button, enter } = setup("", false, true);
    expect(button("添加图片或链接")).toBeUndefined();
    enter();
    expect(calls).toEqual([]);
    button("停止")!.props.onClick();
    expect(calls).toEqual(["stop"]);
  });

  it("写了字仍是发送", () => {
    const { calls, button } = setup("改成周六", false, true);
    expect(button("停止")).toBeUndefined();
    button("发送")!.props.onClick();
    expect(calls).toEqual(["blur", "submit"]);
  });
});

describe("有字就向左铺满", () => {
  it("有字时「以前的会话」收起，也不能被键盘和读屏碰到；清空后回来", () => {
    const typed = setup("买");
    expect(typed.root.props["data-wide"]).toBe(true);
    expect(typed.button("以前的会话")!.props).toMatchObject({ tabIndex: -1, "aria-hidden": true });
    const empty = setup("");
    expect(empty.root.props["data-wide"]).toBeUndefined();
    expect(empty.button("以前的会话")!.props).toMatchObject({ tabIndex: 0, "aria-hidden": undefined });
  });

  it("正看着会话列表时圆钮留着，否则退不回对话", () => {
    expect(setup("买", true).root.props["data-wide"]).toBeUndefined();
  });

  it("测量框独立于动画中的输入框，共用文字排版，不能接收键盘焦点", () => {
    const value = "买牛奶\n".repeat(8);
    const { all, root } = setup(value);
    const fields = all.filter(e => e.type === "textarea");
    const mirror = fields.find(e => e.props.readOnly)!;
    const input = fields.find(e => !e.props.readOnly)!;
    expect(mirror.props).toMatchObject({ value, rows: 1, tabIndex: -1, style: { height: 21 } });
    expect(input.props.className).toContain("text-[16px] leading-[21px]");
    expect(mirror.props.className).toContain("text-[16px] leading-[21px]");
    expect(root.props.style["--as-resize"]).toBe(`${DURATION.base}ms ${EASE.out}`);
  });
});

describe("整屏输入", () => {
  afterEach(() => vi.unstubAllGlobals());

  const sheet = (value: string) => {
    const { all, calls, selection } = setup(value);
    const props = all.find((e) => e.type === ComposerSheet)!.props;
    props.input.current = { blur: () => calls.push("sheet blur"), selectionStart: 0, selectionEnd: 0 };
    return { props, calls, selection };
  };

  it("在抽屉里点发送：同样先失焦再发送", () => {
    const { props, calls } = sheet("买牛奶");
    props.onSubmit();
    expect(calls).toEqual(["sheet blur", "submit"]);
  });

  it("没有字时发送不了", () => {
    const { props, calls } = sheet("  ");
    props.onSubmit();
    expect(calls).toEqual([]);
  });

  it.each([true, false])("收回时带回选区，只有还在输入时才聚焦（输入中 %s）", typing => {
    const { props, calls, selection } = sheet("买牛奶");
    const from = props.input.current;
    from.selectionStart = 1;
    from.selectionEnd = 3;
    vi.stubGlobal("document", { activeElement: typing ? from : null });
    props.onCollapse();
    expect(selection).toHaveBeenCalledWith(1, 3);
    expect(calls).toEqual(typing ? ["sheet blur", "focus"] : ["sheet blur"]);
  });

  it("超过 6.5 行之前「展开」不可操作，读屏也碰不到", () => {
    const { root, button } = setup("买牛奶");
    expect(root.props["data-over"]).toBeUndefined();
    expect(button("展开成整屏输入")!.props).toMatchObject({ disabled: true, "aria-hidden": true });
  });
});
