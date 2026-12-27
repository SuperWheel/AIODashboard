import glass from "./assets/glass.png";
import jade from "./assets/jade.png";
import mint from "./assets/mint.png";
import orbPetals from "./assets/orb-petals.png";
import petals from "./assets/petals.png";

/** 可动的小球：voice 为真时光瓣收拢成流动声波，并从 52px 放大到 64px */
export function MotionOrb({ voice }: { voice: boolean }) {
  return (
    <span className="ago-orb" data-state={voice ? "voice" : "idle"} aria-hidden="true">
      <img className="ago-glass" src={glass} alt="" draggable={false} />
      <img className="ago-petals" src={petals} alt="" draggable={false} />
      <img className="ago-wave ago-jade" src={jade} alt="" draggable={false} />
      <img className="ago-wave ago-mint" src={mint} alt="" draggable={false} />
    </span>
  );
}

/** 对话里的静态头像 */
export function OrbAvatar({ size }: { size: number }) {
  return (
    <img
      src={orbPetals}
      alt=""
      aria-hidden="true"
      draggable={false}
      width={size}
      height={size}
      className="block flex-none rounded-full"
      style={{ boxShadow: "0 2px 8px color-mix(in srgb, var(--as-ac) 22%, transparent)" }}
    />
  );
}
