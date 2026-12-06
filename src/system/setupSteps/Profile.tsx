"use client";

import type { KeyboardEvent } from "react";
import { slugUser, validateProfile } from "../../features/session/engine";
import { ACCENTS, SHAPES } from "../../features/session/fixtures";
import { useSession } from "../../features/session/store";
import { Tile } from "../Tile";
import css from "../Setup.module.css";

export type Secrets = { pw: string; pw2: string; tried: boolean; touched: Record<string, boolean> };
type Props = Secrets & { set(p: Partial<Secrets>): void; enter(e: KeyboardEvent): void };

export function Profile({ pw, pw2, tried, touched, set, enter }: Props) {
  const u = useSession((s) => s.profile);
  const st = useSession.getState;
  const E = validateProfile(u, pw, pw2);
  const pin = u.method === "pin";
  const untouched = u.secretSet && !pw && !pw2;
  const F = (key: keyof typeof E, label: string, type: string, value: string, change: (v: string) => void, help: string, ph = "") => {
    const bad = (tried || touched[key]) && !!E[key];
    return (
      <div key={key} className={key === "name" || key === "username" ? `${css.label} ${css.full}` : css.label}>
        <label htmlFor={`pi-${key}`}>{label}</label>
        <input id={`pi-${key}`} className={css.input} type={type} value={value} placeholder={ph} autoComplete="off" aria-invalid={bad} aria-describedby={`pf-${key}`}
          onChange={(e) => change(e.target.value)} onBlur={() => value && set({ touched: { ...touched, [key]: true } })} />
        <span id={`pf-${key}`} className={css.help} role={bad ? "alert" : "note"}>{bad ? E[key] : help}</span>
      </div>
    );
  };
  return (
    <div className={`${css.stack} ${css.pair}`} onKeyDown={enter}>
      <div className={`${css.group} ${css.full}`}>
        <div>Sign in with</div>
        <div role="group" aria-label="Sign in with" className={css.seg}>
          {([["password", "Password"], ["pin", "6-digit PIN"]] as const).map(([v, name]) => (
            <button key={v} type="button" className={css.opt} aria-pressed={u.method === v} onClick={() => { if (u.method !== v) { set({ pw: "", pw2: "", tried: false, touched: {} }); st().setProfile({ method: v, secretSet: false }); } }}>{name}</button>
          ))}
        </div>
      </div>
      {F("name", "Display name", "text", u.name, (v) => st().setProfile(u.userTouched ? { name: v } : { name: v, username: slugUser(v) }), "Shown on sign-in and lock screens", "Your name")}
      {F("username", "Username", "text", u.username, (v) => st().setProfile({ username: v, userTouched: true }), u.username ? `Home folder: /home/${u.username}` : "Used for your home folder", "username")}
      {F("secret", pin ? "PIN" : "Password", "password", pw, (v) => { set({ pw: v }); if (u.secretSet) st().setProfile({ secretSet: false }); }, untouched ? "Already set for this setup. Type to replace it." : pin ? "6 digits" : "At least 8 characters")}
      {F("repeat", pin ? "Repeat PIN" : "Repeat password", "password", pw2, (v) => set({ pw2: v }), "")}
      <div className={`${css.note} ${css.full}`}>Demonstration only. No Linux account is created and the password is never saved. Do not type a password you use anywhere.</div>
    </div>
  );
}

export function ProfilePreview() {
  const u = useSession((s) => s.profile);
  const st = useSession.getState;
  return (
    <>
      <h2>How you will appear</h2>
      <div className={css.me}>
        <Tile name={u.name} accent={u.accent} shape={u.shape} size={96} />
        <b>{u.name.trim() || "Your name"}</b>
        <span>{u.username ? `${u.username} · local account` : "local account"}</span>
      </div>
      <div className={css.hint}>Tile shape</div>
      <div className={css.shapes}>
        {SHAPES.map(([v, name]) => (
          <button key={v} type="button" className={css.shapeBtn} aria-label={name} aria-pressed={u.shape === v} onClick={() => st().setProfile({ shape: v })}>
            <Tile name="" accent="var(--tx)" shape={v} size={28} plain />
          </button>
        ))}
      </div>
      <div className={css.hint}>Profile accent</div>
      <div className={css.accents}>
        {ACCENTS.map(([hex, name]) => (
          <button key={hex} type="button" className={css.accentBtn} aria-label={`${name} accent`} aria-pressed={u.accent === hex} style={{ background: hex }} onClick={() => st().setProfile({ accent: hex })} />
        ))}
      </div>
      <div className={css.hint}>Used for your identity. Mint and amber stay reserved for system states.</div>
    </>
  );
}
