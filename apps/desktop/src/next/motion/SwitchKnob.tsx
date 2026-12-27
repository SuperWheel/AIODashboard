import type { ComponentPropsWithoutRef } from "react";
import { useReducedMotion } from "./MotionRoot";
import { EASE } from "./tokens";
import "./stats.css";

const SWITCH_MS = 180;

export type SwitchKnobProps = Omit<ComponentPropsWithoutRef<"span">, "children"> & { on: boolean };

/** 开关外观，由外层按钮控制，例如 <button role="switch" aria-checked={on}><SwitchKnob on={on} /></button>。 */
export function SwitchKnob({ on, className = "", style, ...props }: SwitchKnobProps) {
  const reduced = useReducedMotion();
  return <span aria-hidden="true" {...props} data-on={on} data-reduced={reduced}
    className={"mo-switch " + className}
    style={{ transitionDuration: (reduced ? 0 : SWITCH_MS) + "ms", transitionTimingFunction: EASE.out, ...style }} />;
}
