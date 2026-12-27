import {
  createContext, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore,
  type ComponentPropsWithoutRef,
} from "react";
import { attachPress } from "./press";
import "./motion.css";

const Reduced = createContext<boolean | undefined>(undefined);
const Overlay = createContext<HTMLDivElement | null>(null);
const media = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

function subscribe(update: () => void) {
  if (media?.addEventListener) {
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }
  media?.addListener(update);
  return () => media?.removeListener(update);
}
const skip = () => () => {};
const systemReduced = () => media?.matches ?? false;

function usePreference(forced?: boolean) {
  const system = useSyncExternalStore(forced === undefined ? subscribe : skip, systemReduced, () => false);
  return forced ?? system;
}

export function useReducedMotion() {
  return usePreference(useContext(Reduced));
}

export function useOverlayHost() {
  return useContext(Overlay);
}

export type MotionRootProps = ComponentPropsWithoutRef<"div"> & { reduced?: boolean };

export function MotionRoot({ reduced, children, ...props }: MotionRootProps) {
  const root = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const preference = usePreference(reduced);
  useLayoutEffect(() => {
    if (root.current) return attachPress(root.current, preference);
  }, [preference]);

  return (
    <Reduced.Provider value={preference}>
      <Overlay.Provider value={host}>
        <div {...props} ref={root}>
          {children}
          <div ref={setHost} className="mo-overlay-host" />
        </div>
      </Overlay.Provider>
    </Reduced.Provider>
  );
}
