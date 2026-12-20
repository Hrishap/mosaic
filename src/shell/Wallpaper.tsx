"use client";

import { useSyncExternalStore, type CSSProperties } from "react";
import { DEFAULT_PREFS } from "../features/preferences/engine";
import { usePreferences } from "../store/preferences";
import { useShell } from "../store/shell";
import css from "./Wallpaper.module.css";

// Source: Desktop.dc.html wallpaper svg. Solid fills only; the palette follows the chosen wallpaper (or the current space) and theme through tokens.
export function Wallpaper() {
  const space = useShell((s) => s.current);
  // The server renders the default: the stored choice may only appear after hydration.
  const choice = useSyncExternalStore(usePreferences.subscribe, () => usePreferences.getState().wallpaper, () => DEFAULT_PREFS.wallpaper);
  const wall = choice === "space" ? space : choice;
  const v = (k: string) => `var(--wall-${wall}-${k})`;
  const style = { "--w1": v("1"), "--w2": v("2"), "--w3": v("3"), "--wa": v("a"), "--wb": v("b") } as CSSProperties;
  return (
    <svg className={css.wall} width="1372" height="900" viewBox="0 0 1372 900" aria-hidden="true" style={style} data-testid="wallpaper" data-space={space} data-wall={wall}>
      <path d="M-2000 0H1372V900H-2000Z" fill="var(--ink)" />
      <path d="M868 0H1372V612L1244 740H868Z" fill="var(--w1)" />
      <path d="M868 0H1060V196A192 192 0 0 1 868 388Z" fill="var(--w2)" />
      <path d="M1060 388A184 184 0 0 1 1244 204H1372V388Z" fill="var(--w3)" />
      <path d="M1060 392H1244V576H1060Z" fill="var(--w2)" />
      <path d="M1248 392H1372V612L1248 736Z" fill="var(--wa)" opacity=".5" />
      <path d="M868 392H1056V740H868Z" fill="var(--w3)" opacity=".7" />
      <path d="M868 740A188 188 0 0 1 1056 552V740Z" fill="var(--wa)" />
      <path d="M1248 744H1372V900H1092Z" fill="var(--w2)" />
      <path d="M1060 580H1150V670H1060Z" fill="var(--wb)" />
      <path d="M700 0H864V120H700ZM780 124H864V208H780Z" fill="var(--w1)" opacity=".75" />
      <path d="M740 744H864V868H740Z" fill="var(--w1)" />
      <path d="M-2000 726H1372M866 0V900M1058 0V900" stroke="var(--line)" fill="none" />
      <path d="M1154 674h22v22h-22zM1180 700h14v14h-14zM1198 718h9v9h-9zM836 212h24v24h-24zM814 238h16v16h-16z" fill="var(--wa)" />
    </svg>
  );
}
