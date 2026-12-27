import { createContext, useContext } from "react";
import { CountUp } from "../motion";

export const Playback = createContext("");
export const usePlayKey = () => useContext(Playback);

const decimal = (n: number) => n.toFixed(1);

export function StatNumber({ value, tenths }: { value: number; tenths?: boolean }) {
  return <CountUp inView playKey={usePlayKey()} value={value} format={tenths ? decimal : undefined} />;
}
