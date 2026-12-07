"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useAI } from "../features/ai/store";
import { lockRows } from "../features/notify/engine";
import { APPS } from "../features/notify/fixtures";
import { useNotify } from "../features/notify/store";
import { PAUSE_MS } from "../features/session/engine";
import { OTHERS } from "../features/session/fixtures";
import { useSafe } from "../features/safe/store";
import { useSession } from "../features/session/store";
import { formatClock, FICTIONAL_NOW } from "../sim/clock";
import { usePreferences } from "../store/preferences";
import { Button } from "../ui/Button";
import css from "./Login.module.css";
import { Wallpaper } from "../shell/Wallpaper";
import { Access } from "./setupSteps/parts";
import { Tile } from "./Tile";

type Who = { id: string; name: string; hint: string; accent: string; shape: "cut" | "step" | "slant"; sub: string };

export function Login({ mode }: { mode: "login" | "lock" }) {
  const u = useSession((s) => s.profile);
  const paused = useSession((s) => s.paused);
  const preview = usePreferences((s) => s.lockPreview);
  const list_ = useNotify((s) => s.list);
  const rules = useNotify((s) => s.rules);
  const st = useSession.getState;
  const [pick, setPick] = useState("me");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [shown, setShown] = useState(false);
  const [entering, setEntering] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [a11y, setA11y] = useState(false);
  const [power, setPower] = useState(false);
  const [confirm, setConfirm] = useState<null | "restart" | "off">(null);
  const input = useRef<HTMLInputElement>(null);
  const unlock = useRef<HTMLButtonElement>(null);
  const me: Who = { id: "me", name: u.name || "Your profile", hint: "Local account", accent: u.accent, shape: u.shape, sub: `${u.username} · local account` };
  const list: Who[] = [me, ...OTHERS];
  const cur = mode === "lock" ? me : list.find((x) => x.id === pick) ?? me;
  const pin = u.method === "pin";
  const clock = formatClock(FICTIONAL_NOW);
  const level = preview === "hidden" || hidden ? "hidden" : preview;
  const running = (useAI.getState().phase === "running" ? 1 : 0) + (useSafe.getState().phase === "running" ? 1 : 0);

  useEffect(() => { (input.current ?? unlock.current)?.focus({ preventScroll: true }); }, [pick, entering]);
  // The pause ends by itself: its message goes with it.
  const message = !paused && error.startsWith("Too many") ? "" : error;

  const submit = () => {
    const r = st().trySecret(secret);
    if (r.ok) return;
    setSecret("");
    setError(r.message);
  };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); submit(); } };
  const act = (a: "sleep" | "restart" | "off" | "recovery") => () => { setPower(false); setConfirm(null); st().power(a); };
  const ask = (a: "restart" | "off") => () => (running ? setConfirm(a) : act(a)());

  const field = (
    <div onKeyDown={onKey}>
      <label className={css.fieldLabel} htmlFor="login-secret">{pin ? "PIN" : "Password"}</label>
      <div className={css.form}>
      <input id="login-secret" ref={input} className={css.input} type={shown ? "text" : "password"} value={secret} aria-invalid={!!message} aria-describedby="login-err"
        disabled={paused} autoComplete="off" onChange={(e) => { setSecret(e.target.value); if (!paused) setError(""); }} />
      <button type="button" className={css.btn} aria-pressed={shown} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button>
      <Button variant="primary" disabled={paused} onClick={submit}>{mode === "lock" ? "Unlock" : "Sign in"}</Button>
      </div>
    </div>
  );
  const errLine = <div id="login-err" className={css.error} role="alert">{message}</div>;
  const demo = <p className={css.demo}>Demonstration sign-in, not real security. {pin ? "Any 6 digits unlock." : "Any 4 or more characters unlock."} Type “wrong” to see the error. After three failures entry pauses for {PAUSE_MS / 1000} seconds.</p>;

  const bar = (
    <div className={css.bar}>
      <button type="button" className={css.btn} aria-expanded={a11y} onClick={() => { setA11y(!a11y); setPower(false); }}>Accessibility</button>
      <button type="button" className={css.btn} aria-expanded={power} onClick={() => { setPower(!power); setA11y(false); setConfirm(null); }}>Power</button>
    </div>
  );
  const powerPanel = power && (
    <div role="dialog" aria-label="Power options" className={css.power} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setPower(false); } }}>
      {confirm ? (
        <div className={css.confirm} role="alertdialog" aria-label={confirm === "off" ? "Shut down now?" : "Restart now?"}>
          <p><strong>{confirm === "off" ? "Shut down now?" : "Restart now?"}</strong><br />{running} run{running === 1 ? "" : "s"} will stop. Anything already recorded stays in Action History. This cannot be undone.</p>
          <div className={css.row}><Button size={32} variant="danger" onClick={act(confirm)}>{confirm === "off" ? "Shut down" : "Restart"}</Button><Button size={32} autoFocus onClick={() => setConfirm(null)}>Cancel</Button></div>
        </div>
      ) : (
        <>
          <button type="button" className={css.item} autoFocus onClick={act("sleep")}><b>Sleep</b><span>Keeps your session</span></button>
          <button type="button" className={css.item} onClick={ask("restart")}><b>Restart</b><span>Closes the session</span></button>
          <button type="button" className={css.item} onClick={ask("off")}><b>Shut down</b><span>Turns the computer off</span></button>
          <button type="button" className={css.item} onClick={act("recovery")}><b>Recovery options</b><span>If something is not starting</span></button>
        </>
      )}
    </div>
  );
  const extras = <>{bar}{powerPanel}{a11y && <Access onClose={() => setA11y(false)} />}</>;

  const rows = lockRows(list_, rules);
  const total = rows.reduce((m, r) => m + r.count, 0);
  const full = level === "full" && rules.previews;
  const wall = <div className={css.art}><Wallpaper /></div>;

  if (mode === "lock") {
    return (
      <div className={css.root}>
        {wall}
        <div className={css.lockPanel} />
        <div className={css.accentBar} style={{ background: me.accent }} aria-hidden="true" />
        <div className={css.big} aria-label={`${clock.hh}:${clock.mm}`} role="img"><span>{clock.hh}</span><span>{clock.mm}</span></div>
        <div className={css.lockDate}>Friday, 27 November</div>
        <div className={css.lockCard}>
          <Tile name={me.name} accent={me.accent} shape={me.shape} size={64} />
          <div className={css.grow}><div className={css.name}>{me.name}</div><div className={css.sub}>Locked · your session is kept</div></div>
          {!entering && <Button ref={unlock} variant="primary" onClick={() => setEntering(true)}>Unlock</Button>}
          {entering && <div style={{ flexBasis: "100%" }}>{field}{errLine}</div>}
        </div>
        <div className={css.lockFoot}>
          <button type="button" className={css.btn} onClick={() => st().signOut("login")}>Switch user</button>
          {demo}
        </div>
        <section className={css.notes} aria-label="Notifications while locked">
          <div className={css.notesHead}>
            <h2>{level === "hidden" ? "Notifications hidden" : `${total} notification${total === 1 ? "" : "s"}`}</h2>
            {preview !== "hidden" && <button type="button" className={css.btn} aria-pressed={hidden} onClick={() => setHidden(!hidden)}>{hidden ? "Show again" : "Hide for now"}</button>}
          </div>
          {level !== "hidden" && rows.map((r) => {
            const name = r.app ? APPS[r.app].name : `${r.apps.length} more apps`;
            const more = r.titles.length - 2;
            const body = !r.app ? r.apps.map((a) => APPS[a].name).join(", ") : `${r.titles.slice(0, 2).join(" · ")}${more > 0 ? ` · and ${more} more` : ""}${r.ask ? ". Unlock to review." : ""}`;
            return (
              <div key={name} className={css.note} data-tone={r.warn ? "amb" : "mint"}>
                <span><b>{name}</b>{full ? body : `${r.count} new notification${r.count === 1 ? "" : "s"}${r.ask ? " · unlock to review" : ""}`}</span>
              </div>
            );
          })}
          <div className={css.sample}>Sample list. {level === "hidden" ? "Contents hidden." : !full ? "Showing app names only." : "Showing full previews."} Previews can only be changed after unlocking. Approvals are never answered from the lock screen.</div>
        </section>
        {extras}
      </div>
    );
  }

  return (
    <div className={css.root}>
      {wall}
      <nav className={css.list} aria-label="Accounts">
        <div className={css.brand}>
          <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true"><path d="M0 0H19V13H0Z" fill="var(--mint)" /><path d="M22 0H32V22H22ZM0 16H10V32H0Z" fill="var(--tx)" /><path d="M13 16H19V25H32V32H13Z" fill="var(--mu)" /><path d="M13 13H19L13 19Z" fill="var(--amb)" /></svg>
          <span>MOSAIC</span>
        </div>
        <div className={css.lede}>Who is working?</div>
        {list.map((x) => (
          <button key={x.id} type="button" className={css.acct} aria-current={x.id === cur.id} onClick={() => { setPick(x.id); setSecret(""); setError(""); }}>
            <Tile name={x.name} accent={x.accent} shape={x.shape} size={40} />
            <span><b>{x.name}</b><span>{x.hint}</span></span>
          </button>
        ))}
      </nav>
      <div className={css.clock}>
        <div className={css.time}>{clock.hh}:{clock.mm}</div>
        <div className={css.date}>Friday, 27 November</div>
      </div>
      <section className={css.card} aria-label={`Sign in as ${cur.name}`}>
        <div className={css.who}>
          <Tile name={cur.name} accent={cur.accent} shape={cur.shape} size={64} />
          <div><div className={css.name}>{cur.name}</div><div className={css.sub}>{cur.sub}</div></div>
        </div>
        {cur.id === "me" && <>{field}{errLine}{demo}</>}
        {cur.id === "guest" && <><p className={css.demo}>A temporary session with an empty desktop. Nothing is kept after sign-out.</p><div style={{ marginTop: 16 }}><Button ref={unlock} variant="primary" onClick={() => st().guest()}>Start guest session</Button></div></>}
        {cur.id === "studio" && <><p className={css.demo}>The home folder is on the drive “ASSETS”, which is not connected.</p><div style={{ marginTop: 16 }}><Button ref={unlock} variant="primary" onClick={() => st().toPhase("recovery", { reason: "profile" })}>See what is wrong</Button></div></>}
      </section>
      {extras}
    </div>
  );
}
