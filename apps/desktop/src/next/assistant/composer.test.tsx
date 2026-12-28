import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Composer } from "./Composer";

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
function setup(value: string) {
  const calls: string[] = [];
  const call = (name: string) => () => void calls.push(name);
  let tree: ReactNode;
  function Probe() {
    tree = Composer({
      value,
      focus: false,
      historyOpen: false,
      hidden: false,
      onFocused: call("focused"),
      onGrow: () => {},
      onChange: call("change"),
      onSubmit: call("submit"),
      onHistory: call("history"),
      onAdd: call("add"),
      onVoice: call("voice"),
    });
    return null;
  }
  renderToStaticMarkup(<Probe />);
  const all = elements(tree);
  const textarea = all.find((e) => e.type === "textarea") as ReactElement & { ref: { current: unknown } };
  textarea.ref.current = { blur: call("blur"), focus: call("focus") };
  const button = (label: string) => all.find((e) => e.type === "button" && e.props["aria-label"] === label);
  const preventDefault = vi.fn();
  const enter = ({ isComposing = false, ...over }: { isComposing?: boolean; keyCode?: number; shiftKey?: boolean } = {}) =>
    textarea.props.onKeyDown({ key: "Enter", keyCode: 13, shiftKey: false, nativeEvent: { isComposing }, preventDefault, ...over });
  return { calls, button, enter, preventDefault };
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
