import type { Profile } from "../features/session/engine";
import css from "./Tile.module.css";

// The person's identity tile: initial on their chosen colour and shape. Colour is data, the shape also tells accounts apart.
export function Tile({ name, accent, shape, size, plain }: { name: string; accent: string; shape: Profile["shape"]; size: number; plain?: boolean }) {
  return (
    <span className={css.tile} data-shape={shape} aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * 0.44), background: accent }}>
      {plain ? null : (name.trim()[0] || "?").toUpperCase()}
    </span>
  );
}
