"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { canReach, STEPS, validateProfile, type Step } from "../features/session/engine";
import { IDEAS } from "../features/session/fixtures";
import { useSession } from "../features/session/store";
import { Button } from "../ui/Button";
import css from "./Setup.module.css";
import { AIStep } from "./setupSteps/AIStep";
import { Look, LookPreview } from "./setupSteps/Look";
import { Access } from "./setupSteps/parts";
import { Perms } from "./setupSteps/Perms";
import { Profile, ProfilePreview, type Secrets } from "./setupSteps/Profile";
import { Review } from "./setupSteps/Review";

const NAMES: [Step, string, string][] = [["profile", "Profile", "Name and sign-in"], ["look", "Personalize", "Display and keyboard"], ["ai", "AI", "Where it runs"], ["perms", "Privacy", "Folders and approvals"], ["review", "Review", "Confirm and finish"]];
const HEAD: Record<string, [string, string]> = {
  profile: ["Create your profile", "A local account for this computer. No online account is needed."],
  look: ["Make it yours", "Every change previews immediately."],
  ai: ["Choose how AI works", "You can change this at any time, and the desktop works without it."],
  perms: ["Draw the boundaries", "MOSAIC does not need to read everything. Nothing is selected until you select it."],
  review: ["Review your setup", "Check what will apply, then finish."],
};

export function Setup() {
  const { step, reached, editing, profile: u } = useSession();
  const st = useSession.getState;
  const [sec, setSec] = useState<Secrets>({ pw: "", pw2: "", tried: false, touched: {} });
  const [note, setNote] = useState("");
  const [a11y, setA11y] = useState(false);
  const [learn, setLearn] = useState(false);
  const head = useRef<HTMLHeadingElement>(null);
  const shown = useRef(step); // Strict Mode runs effects twice, so compare steps instead of counting mounts
  const E = validateProfile(u, sec.pw, sec.pw2);
  const complete = !E.name && !E.username && u.secretSet;
  const i = STEPS.indexOf(step);

  // The heading takes focus when a step changes, so a screen reader starts at its title; the first screen keeps its own focus.
  useEffect(() => {
    if (shown.current !== step) head.current?.focus({ preventScroll: true });
    shown.current = step;
  }, [step]);

  const go = (to: Step) => { setNote(""); setA11y(false); st().go(to); };
  const advance = (to: Step) => {
    if (step === "profile") {
      if (E.name || E.username || E.secret || E.repeat) { setSec({ ...sec, tried: true }); setNote("Fix the highlighted fields to continue."); return; }
      st().setProfile({ name: u.name.trim(), secretSet: true });
    }
    go(to);
  };
  const next = () => (step === "review" ? (complete ? st().finish() : undefined) : advance(STEPS[i + 1]));
  const enter = (e: KeyboardEvent) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); next(); } };

  if (step === "welcome") {
    return (
      <div className={css.welcome}>
        <svg className={css.art} viewBox="0 0 600 900" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
          <path d="M60 0H600V780L480 900H60Z" fill="var(--wall-dev-1)" /><path d="M60 0H300V240A240 240 0 0 1 60 480Z" fill="var(--wall-dev-2)" /><path d="M304 244H600V480H304Z" fill="var(--wall-dev-3)" />
          <path d="M304 484A236 236 0 0 1 540 720H304Z" fill="var(--wall-dev-a)" /><path d="M60 484H300V900H60Z" fill="var(--wall-dev-2)" opacity=".7" /><path d="M544 484H600V724H544Z" fill="var(--wall-dev-b)" /><path d="M200 780H300V880H200Z" fill={u.accent} />
        </svg>
        <div className={css.hero}>
          <div className={css.brand}>
            <svg width="34" height="34" viewBox="0 0 32 32" aria-hidden="true"><path d="M0 0H19V13H0Z" fill="var(--mint)" /><path d="M22 0H32V22H22ZM0 16H10V32H0Z" fill="var(--tx)" /><path d="M13 16H19V25H32V32H13Z" fill="var(--mu)" /><path d="M13 13H19L13 19Z" fill="var(--amb)" /></svg>
            <span>MOSAIC</span>
          </div>
          <h1 className={css.h1} ref={head} tabIndex={-1}>Your computer.<br />Your context.<br /><span>Your intelligence.</span></h1>
          <div className={css.ideas}>
            {IDEAS.map((d) => (
              <div key={d.name} className={css.idea}>
                <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d={d.d} fill="var(--mintx)" fillRule="evenodd" /></svg>
                <span><b>{d.name}</b><span>{d.desc}</span>{learn && <span>{d.more}</span>}</span>
              </div>
            ))}
          </div>
          <div className={css.row}>
            <Button variant="primary" autoFocus onClick={() => go("profile")}>Get started</Button>
            <Button aria-expanded={a11y} onClick={() => setA11y(!a11y)}>Accessibility options</Button>
            <Button aria-expanded={learn} onClick={() => setLearn(!learn)}>{learn ? "Show less" : "Learn more"}</Button>
          </div>
        </div>
        {a11y && <Access onClose={() => setA11y(false)} />}
      </div>
    );
  }

  const [title, lede] = HEAD[step];
  return (
    <div className={css.shell}>
      <nav aria-label="Setup progress" className={css.track}>
        <div className={css.trackBrand}>
          <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true"><path d="M0 0H19V13H0Z" fill="var(--mint)" /><path d="M22 0H32V22H22ZM0 16H10V32H0Z" fill="var(--tx)" /><path d="M13 16H19V25H32V32H13Z" fill="var(--mu)" /><path d="M13 13H19L13 19Z" fill="var(--amb)" /></svg>
          <span>MOSAIC</span>
        </div>
        {NAMES.map(([id, name, hint], n) => (
          <button key={id} type="button" className={css.step} aria-current={id === step ? "step" : undefined} disabled={!canReach(id, reached)} onClick={() => (step === "profile" && n > 0 ? advance(id) : go(id))}>
            <span className={css.num}>{n < reached && id !== step ? "✓" : n + 1}</span>
            <span className={css.stepText}><b>{name}</b><span>{id !== step && n > reached ? `${hint} · locked` : hint}</span></span>
          </button>
        ))}
        <span className={css.grow} />
        <button type="button" className={`${css.small} ${css.linkBtn}`} aria-expanded={a11y} onClick={() => setA11y(!a11y)}>Accessibility options</button>
      </nav>
      <div className={css.main}>
        <div className={css.body}>
          <div className={css.col}>
            <h1 ref={head} tabIndex={-1}>{title}</h1>
            <p className={css.lede}>{lede}</p>
            {step === "profile" && <Profile {...sec} set={(p) => setSec({ ...sec, ...p })} enter={enter} />}
            {step === "look" && <Look />}
            {step === "ai" && <AIStep />}
            {step === "perms" && <Perms />}
            {step === "review" && <Review complete={complete} />}
          </div>
          {(step === "profile" || step === "look") && (
            <aside className={css.aside} aria-label="Live preview">{step === "profile" ? <ProfilePreview /> : <LookPreview />}</aside>
          )}
        </div>
        <div className={css.foot}>
          <Button onClick={() => go(i <= 0 ? "welcome" : STEPS[i - 1])}>Back</Button>
          <span role="status">{step === "profile" && complete ? "" : note}</span>
          {step === "ai" && <Button onClick={() => { st().skipAI(true); st().setProvider(null); st().go(editing ? "review" : "perms"); }}>Skip AI setup</Button>}
          {editing && step !== "review" && <Button onClick={() => advance("review")}>Save and return to review</Button>}
          <Button variant="primary" disabled={step === "review" && !complete} onClick={next}>{step === "review" ? "Finish setup" : "Continue"}</Button>
        </div>
      </div>
      {a11y && <Access onClose={() => setA11y(false)} />}
    </div>
  );
}
