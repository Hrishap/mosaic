"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Prefs } from "../../features/preferences/engine";
import { effectiveTheme } from "../../shell/scenes";
import { useSession } from "../../features/session/store";
import { sources, summary } from "../../features/memory/engine";
import { useAgents } from "../../features/agents/store";
import { useRooms } from "../../features/rooms/store";
import { useMemory } from "../../features/memory/store";
import { useModes } from "../../features/modes/store";
import { hintFor } from "../../features/modes/engine";
import { useNotify } from "../../features/notify/store";
import { useQuick } from "../../features/quick/store";
import { useSoftware } from "../../features/software/store";
import { usePreferences } from "../../store/preferences";
import { focusWindow } from "../../shell/Spine";
import { useShell } from "../../store/shell";
import { Button } from "../../ui/Button";
import css from "./App.module.css";
import { SECTIONS, type SettingsSection } from "./sections";

function Group({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section className={css.group}>
      <h3 className={css.groupName}>{name}</h3>
      {children}
    </section>
  );
}

function Row({ name, desc, children }: { name: string; desc?: string; children: ReactNode }) {
  return (
    <div className={css.row}>
      <div className={css.text}>
        <div>{name}</div>
        {desc && <div className={css.desc}>{desc}</div>}
      </div>
      {children}
    </div>
  );
}

function Switch({ name, desc, on, flip }: { name: string; desc: string; on: boolean; flip: () => void }) {
  return (
    <Row name={name} desc={desc}>
      <button type="button" role="switch" aria-checked={on} aria-label={name} className={css.switch} onClick={flip}>
        <span className={css.word}>{on ? "On" : "Off"}</span>
        <span className={css.track} aria-hidden="true"><span className={css.knob} /></span>
      </button>
    </Row>
  );
}

function Choice<T extends string | number>({ name, desc, value, options, pick }: { name: string; desc?: string; value: T; options: [T, string][]; pick: (v: T) => void }) {
  return (
    <Row name={name} desc={desc}>
      <div role="group" aria-label={name} className={css.choices}>
        {options.map(([v, label]) => (
          <button key={v} type="button" className={css.choice} aria-pressed={v === value} onClick={() => pick(v)}>{label}</button>
        ))}
      </div>
    </Row>
  );
}

const Value = ({ name, desc, value }: { name: string; desc?: string; value: string }) => (
  <Row name={name} desc={desc}><span className={css.value}>{value}</span></Row>
);

const Action = ({ name, desc, label, run }: { name: string; desc?: string; label: string; run: () => void }) => (
  <Row name={name} desc={desc}><Button size={32} onClick={run}>{label}</Button></Row>
);

const THEMES: [Prefs["theme"], string][] = [["dark", "Dark"], ["light", "Light"]];
// Swatch colours are wallpaper tokens: [value, name, ground, block, corner].
const WALLS: [Prefs["wallpaper"], string, string, string, string][] = [
  ["space", "Follow the space", "--wall-dev-1", "--wall-dev-a", "--wall-dev-b"],
  ["dev", "Teal blocks", "--wall-dev-1", "--wall-dev-a", "--wall-dev-2"],
  ["study", "Ochre blocks", "--wall-study-1", "--wall-study-a", "--wall-study-2"],
  ["reel", "Clay blocks", "--wall-reel-1", "--wall-reel-a", "--wall-reel-2"],
];

function Appearance() {
  const p = usePreferences();
  const theme = effectiveTheme(p.theme, useShell((s) => s.themeOverride));
  const pickTheme = (t: Prefs["theme"]) => {
    p.set({ theme: t });
    useShell.setState({ themeOverride: null }); // also when the stored theme already is t, under a scene override
  };
  return (
    <>
      <h3 className={css.swatchHead}>Theme</h3>
      <div role="group" aria-label="Theme" className={css.swatches}>
        {THEMES.map(([id, name]) => (
          <button key={id} type="button" className={css.swatch} aria-pressed={theme === id} onClick={() => pickTheme(id)}>
            <svg data-theme={id} width="176" height="108" viewBox="0 0 176 108" aria-hidden="true">
              <path d="M0 0H176V108H0Z" fill="var(--ink)" />
              <path d="M0 0H12V108H0Z" fill="var(--spine)" />
              <path d="M26 18H92L98 28H128V92H26Z" fill="var(--win2)" />
              <path d="M26 18H92L98 28H26Z" fill="var(--hi)" />
              <path d="M134 46H176V108H134Z" fill="var(--mint)" />
            </svg>
            <span>{name}</span>
          </button>
        ))}
      </div>
      <h3 className={css.swatchHead}>Wallpaper</h3>
      <div role="group" aria-label="Wallpaper" className={css.swatches}>
        {WALLS.map(([id, name, ground, block, corner]) => (
          <button key={id} type="button" className={css.swatch} aria-pressed={p.wallpaper === id} onClick={() => p.set({ wallpaper: id })}>
            <svg width="124" height="76" viewBox="0 0 124 76" aria-hidden="true">
              <path d="M0 0H124V76H0Z" fill={`var(${ground})`} />
              <path d="M62 0H96V12A32 32 0 0 1 62 44Z" fill={`var(${block})`} />
              <path d="M62 76A34 34 0 0 1 96 42V76Z" fill={`var(${corner})`} />
              <path d="M99 42H124V56L99 76Z" fill={`var(${block})`} />
            </svg>
            <span>{name}</span>
          </button>
        ))}
      </div>
      <Group name="Display">
        <Choice name="Interface scale" desc="Window contents" value={p.scale} options={[[90, "90%"], [100, "100%"], [110, "110%"], [125, "125%"]]} pick={(scale) => p.set({ scale })} />
        <Switch name="Higher contrast" desc="Stronger secondary text and dividers" on={p.contrast === "on"} flip={() => p.set({ contrast: p.contrast === "on" ? "off" : "on" })} />
      </Group>
      <Group name="Motion">
        <Switch name="Window motion" desc="Windows glide to new positions. Follows reduced-motion when off at system level." on={p.motion === "on"} flip={() => p.set({ motion: p.motion === "on" ? "off" : "on" })} />
        <Switch name="Reduce transparency" desc="No blur, no glow, no ambient shadow. The system setting is followed too." on={p.transparency === "off"} flip={() => p.set({ transparency: p.transparency === "off" ? "on" : "off" })} />
      </Group>
    </>
  );
}

function Windows() {
  const p = usePreferences();
  return (
    <>
      <Group name="Arranging">
        <Switch name="Snap at screen edges" desc="Left takes the wide side, right the narrow side, top fills." on={p.snap === "on"} flip={() => p.set({ snap: p.snap === "on" ? "off" : "on" })} />
        <Value name="Confirm before restoring a snapshot" desc="Shows what is available and what is missing first." value="Always" />
      </Group>
      <Group name="Keyboard (proposed)">
        <Value name="Ask MOSAIC" desc="Rebindable; editors often use it" value="Ctrl Space" />
        <Value name="Search" value="Ctrl K" />
        <Value name="Close a layer" value="Esc" />
      </Group>
    </>
  );
}

const AI_DESC: Record<Prefs["ai"], string> = {
  local: "On this computer. Nothing is sent out.",
  cloud: "Asks before each send and shows the data. Simulated: no provider is connected.",
  off: "The command layer accepts no requests.",
};

function AIPermissions() {
  const p = usePreferences();
  return (
    <>
      <Group name="Model">
        <Choice name="Where requests run" desc={AI_DESC[p.ai]} value={p.ai} options={[["local", "On device"], ["cloud", "Ask for cloud"], ["off", "Disabled"]]} pick={(ai) => p.set({ ai })} />
      </Group>
      <Group name="Approval rules">
        <Value name="Read inside granted folders" desc="Sources are shown with the answer" value="Allowed" />
        <Value name="Open apps and files" desc="Only when your request asks" value="Allowed" />
        <Value name="Move, rename or edit files" desc="Preview, approve, record" value="Always ask" />
        <Value name="Delete" desc="Prefers Trash" value="Always ask" />
        <Value name="Administrator actions" desc="Handled by the system password prompt" value="Never AI" />
      </Group>
      <Group name="Record">
        <Value name="Keep Action History" desc="Needed for undo" value="Always on" />
      </Group>
    </>
  );
}

// The confirm box is the only step before something is removed for good.
function Confirmed({ name, desc, label, title, body, yes, no, run, done }: { name: string; desc: string; label: string; title: string; body: string; yes: string; no: string; run: () => void; done?: string }) {
  const uid = useId();
  const [confirm, setConfirm] = useState(false);
  const trigger = useRef<HTMLElement>(null);
  const back = useRef(false); // focus returns to the trigger, or what replaced it, once that is rendered
  useEffect(() => {
    if (confirm || !back.current) return;
    back.current = false;
    trigger.current?.focus();
  }, [confirm]);
  const keep = () => {
    back.current = true;
    setConfirm(false);
  };
  // Bound on capture: the Stage's native keydown listener runs before any bubbling React handler.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault(); // the desktop's Esc must not also close the toast or a panel
    keep();
  };
  return (
    <>
      <Row name={name} desc={desc}>
        {done ? <span ref={trigger} tabIndex={-1} className={css.value}>{done}</span>
          : !confirm && <button ref={(el) => { trigger.current = el; }} type="button" className={css.reset} onClick={() => setConfirm(true)}>{label}</button>}
      </Row>
      {confirm && (
        <div role="alertdialog" aria-label={name} aria-describedby={`${uid}body`} className={css.confirm} onKeyDownCapture={onKey}>
          <strong>{title}</strong>
          <p id={`${uid}body`}>{body}</p>
          <div className={css.actions}>
            <Button size={32} variant="danger" onClick={() => { run(); keep(); }}>{yes}</Button>
            <Button size={32} autoFocus onClick={keep}>{no}</Button>
          </div>
        </div>
      )}
    </>
  );
}

function MemoryIndex() {
  const m = useMemory();
  const list = sources(m);
  const state = m.deleted ? "The index is deleted. Rebuild it in Memory."
    : !list.some((x) => x.perm) ? "No folder is selected, so nothing is indexed"
    : m.indexing ? `${summary(m).total.toLocaleString("en-US")} sample items indexed` : "Paused. Existing entries remain searchable.";
  return (
    <>
      <Group name="Index">
        <Switch name="Index new and changed files" desc={state} on={m.indexing} flip={m.indexing ? m.pauseAll : m.resumeAll} />
        <Action name="Personal Memory" desc="Sources, search, activity and exclusions" label="Open Memory" run={() => { m.show({ section: "overview" }); focusWindow("memory"); }} />
        <Confirmed name="Delete the memory index" desc={m.deleted ? "Deleted. Nothing is indexed." : "Your files are kept. Simulated: no real index exists."} done={m.deleted ? "Deleted" : undefined} label="Delete index…" title="Delete the whole memory index?" body="Search loses content matches until folders are indexed again. Your files stay where they are. This cannot be undone." yes="Delete index" no="Keep index" run={m.deleteIndex} />
      </Group>
      {list.length > 0 && (
        <Group name="Folders search may read (simulated)">
          {list.map((x) => <Switch key={x.id} name={x.path} desc={x.status} on={x.perm} flip={() => (x.perm ? m.revoke(x.id) : m.grant(x.id))} />)}
        </Group>
      )}
    </>
  );
}

function Session() {
  const profile = useSession((x) => x.profile);
  const reset = () => {
    usePreferences.getState().reset();
    useSession.getState().reset();
    useNotify.getState().reset();
    useQuick.getState().reset();
    useSoftware.getState().reset(); // after the session reset: a visit would keep the saved software data
    useMemory.getState().reset(); // likewise
    useModes.getState().reset();
    useAgents.getState().reset(); // likewise
    useRooms.getState().reset();
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full reload is the point: it re-reads the cleared storage
    window.location.assign(`${window.location.origin}/`);
  };
  return (
    <>
      <Group name="This profile">
        <Value name={profile.name} desc={`/home/${profile.username}`} value="Local account" />
        <Action name="Lock screen" label="Lock now" run={() => useSession.getState().lock()} />
        <Action name="Sign out" desc="Stops agent sessions and returns to sign-in" label="Sign out" run={() => useSession.getState().signOut("login")} />
      </Group>
      <Group name="Startup">
        <Action name="Restart" desc="Shows the startup screen again" label="Restart" run={() => useSession.getState().power("restart")} />
        <Action name="Startup recovery" desc="Preview startup failure screens" label="Recovery" run={() => useSession.getState().power("recovery")} />
      </Group>
      <Group name="Prototype testing">
        <Confirmed name="Reset demo setup" desc="Clears the preferences saved in this browser" label="Reset…" title="Reset demo setup?" body="Clears the preferences saved in this browser and reloads. Everything from this session is lost. This cannot be undone." yes="Reset and reload" no="Cancel" run={reset} />
      </Group>
    </>
  );
}

function ModesPage() {
  const m = useModes();
  return (
    <>
      <Group name="Adaptive Modes · simulated">
        <Action name="Configure modes" desc="Built-in and custom modes" label="Open Adaptive Modes" run={() => { useShell.getState().open("modes"); focusWindow("modes"); }} />
        <Row name="Suggestions" desc="A card offers a mode; nothing switches until you choose">
          <button type="button" role="switch" aria-checked={m.suggest.on} className={css.reset} onClick={() => m.setSuggest(!m.suggest.on)}>{m.suggest.on ? "On" : "Off"}</button>
        </Row>
        {m.suggest.never.map((k) => (
          <Row key={k} name={hintFor(k)?.title ?? k} desc="You asked not to be offered this">
            <button type="button" className={css.reset} aria-label={`Allow again: ${hintFor(k)?.title ?? k}`} onClick={() => m.restoreHint(k)}>Restore</button>
          </Row>
        ))}
      </Group>
      <Group name="Reset">
        <Confirmed name="Reset modes" desc="Restores the built-in modes and removes your own" label="Reset…" title="Reset modes?" body="Custom modes and their settings are removed and the built-in modes return to their defaults. This cannot be undone." yes="Reset modes" no="Keep modes" run={() => useModes.getState().reset()} />
      </Group>
    </>
  );
}

const PAGES: Record<SettingsSection, () => ReactNode> = {
  appearance: Appearance,
  windows: Windows,
  memory: MemoryIndex,
  ai: AIPermissions,
  modes: ModesPage,
  devices: () => (
    <>
      <Group name="Device Bridge · sample">
        <Value name="Pixel 9" desc="Paired 3 November, nearby" value="Paired" />
        <Value name="Shared automatically" desc="Clipboard, files and notifications" value="Nothing" />
      </Group>
      <Group name="Connections">
        <Action name="Network, sound and power" label="Quick controls" run={() => useShell.getState().setPanel("control")} />
      </Group>
    </>
  ),
  software: () => (
    <Group name="Software Center">
      <Action name="Applications" desc="Sources, permissions and updates" label="Open Software Center" run={() => { useSoftware.getState().openStore(); focusWindow("store"); }} />
    </Group>
  ),
  notify: () => (
    <Group name="Notifications">
      <Action name="Delivery and lock screen" desc="Banners, sound, previews, grouping" label="Open Notifications" run={() => { useNotify.getState().setView("prefs", "general"); useShell.getState().setPanel("notify"); }} />
    </Group>
  ),
  session: Session,
};

export default function SettingsApp() {
  const section = useShell((s) => s.settings);
  const page = SECTIONS.find((s) => s.id === section)!;
  const Page = PAGES[section] as () => ReactNode;
  return (
    <div className={css.root}>
      <nav aria-label="Settings categories" className={css.nav}>
        {SECTIONS.map((s) => (
          <button key={s.id} type="button" className={css.cat} aria-current={s.id === section ? "true" : undefined} onClick={() => useShell.setState({ settings: s.id })}>
            <span className={css.catName}>{s.name}</span>
            <span className={css.hint}>{s.hint}</span>
          </button>
        ))}
      </nav>
      <div className={css.page}>
        <h2 className={css.title}>{page.title}</h2>
        <p className={css.lede}>{page.lede}</p>
        <p className={css.sim}>Simulated: these change this prototype only, saved in this browser.</p>
        <Page />
      </div>
    </div>
  );
}
