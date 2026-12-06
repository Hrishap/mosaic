"use client";

import { usePreferences } from "../../store/preferences";
import css from "../Setup.module.css";
import { Seg } from "./parts";

export function Look() {
  const p = usePreferences();
  return (
    <div className={css.stack}>
      <Seg label="Appearance" value={p.theme} options={[["dark", "Dark"], ["light", "Light"]]} pick={(theme) => p.set({ theme })} />
      <Seg label="Wallpaper" value={p.wallpaper} options={[["space", "Follow the space"], ["dev", "Teal blocks"], ["study", "Ochre blocks"], ["reel", "Clay blocks"]]} pick={(wallpaper) => p.set({ wallpaper })} note="Follow the space changes colour with each workspace." />
      <Seg label="Interface scale" value={p.scale} options={[[90, "90%"], [100, "100%"], [110, "110%"], [125, "125%"]]} pick={(scale) => p.set({ scale })} note="Applies to window contents and sign-in screens." />
      <Seg label="Animation" value={p.motion} options={[["on", "Full motion"], ["off", "Reduced motion"]]} pick={(motion) => p.set({ motion })} note="Your computer’s own reduce-motion setting is always respected." />
      <Seg label="Keyboard layout" value={p.keyboard} options={[["us", "English (US)"], ["in", "English (India)"], ["uk", "English (UK)"], ["dvorak", "Dvorak"]]} pick={(keyboard) => p.set({ keyboard })} note="The choice is saved. In this prototype, typing still follows your real computer." />
      <Seg label="Display colour" value={p.night} options={[["off", "Neutral colour"], ["on", "Night light"]]} pick={(night) => p.set({ night })} />
      <Seg label="Brightness" value={p.bright} options={[[100, "Full brightness"], [75, "Dimmed"]]} pick={(bright) => p.set({ bright })} />
      <label className={css.label}><span>Try typing</span><input className={css.input} placeholder="Type to check your keys" /></label>
    </div>
  );
}

export function LookPreview() {
  const { wallpaper, scale, theme, night, bright } = usePreferences();
  const w = `var(--wall-${wallpaper === "space" ? "dev" : wallpaper}`;
  return (
    <>
      <h2>Preview</h2>
      <div className={css.mini} aria-hidden="true" data-theme={theme}>
        <svg width="100%" height="100%" viewBox="0 0 360 300" preserveAspectRatio="xMidYMid slice">
          <path d="M180 0H360V200L320 240H180Z" fill={`${w}-1)`} />
          <path d="M180 0H270V60A90 90 0 0 1 180 150Z" fill={`${w}-2)`} />
          <path d="M272 90H360V170H272Z" fill={`${w}-3)`} />
          <path d="M180 240A80 80 0 0 1 260 160V240Z" fill={`${w}-a)`} />
          <path d="M270 180H310V220H270Z" fill={`${w}-b)`} />
        </svg>
        <div className={css.miniWin} style={{ zoom: scale / 100 }}>
          <div className={css.hint}>Notes</div>
          <div><strong>Standup, Fri 27 Nov</strong><br /><span className={css.hint}>API review with Ananya at 15:00.</span></div>
        </div>
        <div className={css.warm} style={{ background: night === "on" ? "color-mix(in srgb, var(--amb) 18%, transparent)" : "transparent" }} />
        <div className={css.warm} style={{ background: "var(--veil)", opacity: (100 - bright) / 50 }} />
      </div>
      <div className={css.hint}>{`Preview of scale ${scale}% in ${theme} appearance.`}</div>
    </>
  );
}
