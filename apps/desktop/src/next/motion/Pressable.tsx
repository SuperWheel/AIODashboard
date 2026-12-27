import { createElement, type ComponentPropsWithoutRef, type ElementType } from "react";
import type { PressKind } from "./press";

export type PressableProps<T extends ElementType = "button"> = {
  as?: T;
  press?: PressKind;
} & Omit<ComponentPropsWithoutRef<T>, "as" | "press">;

export function Pressable<T extends ElementType = "button">({
  as, press = "button", ...props
}: PressableProps<T>) {
  return createElement(as ?? "button", { ...props, "data-press": press });
}
