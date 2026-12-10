"use client";

// Source: design/source/HubDetail.dc.html. Sign-in, install and every status here are simulated.
import { agentName, type AgentId, type Level, type PermKey } from "../../features/agents/engine";
import { AGENTS } from "../../features/agents/fixtures";
import { useAgents } from "../../features/agents/store";
import { useShell } from "../../store/shell";
import { Button } from "../../ui/Button";
import { AgentTile } from "./AgentTile";
import { CONNECTION, INSTALL, sessionsLater } from "./Home";
import css from "./Hub.module.css";

const WORD: Record<Level, string> = { allow: "Allow", ask: "Ask", off: "Off" };

export function Detail() {
  const s = useAgents();
  const id: AgentId = s.detail;
  const a = AGENTS[id], name = agentName(s, id), st = s.st[id];
  const custom = id === "custom";
  const provider = custom ? "your program" : a.by;
  const installed = st !== "missing" && st !== "installing";
  const cmd = custom ? s.custom.cmd || "not set" : a.cmd;

  const track: [string, string, string][] = [
    ["Installation", INSTALL(st), installed ? "mint" : "off"],
    ["Authentication", st === "ready" ? "Authenticated" : st === "signingin" ? "In progress" : st === "failed" ? "Failed" : installed ? "Not authenticated" : "Waiting for install", st === "ready" ? "mint" : st === "failed" ? "red" : installed ? "amb" : "off"],
    ["Connection", CONNECTION[st], st === "ready" ? "mint" : st === "signingin" ? "amb" : st === "failed" ? "red" : "off"],
  ];

  const btn = (label: string, onClick: () => void, variant?: "primary" | "amber", pressed?: boolean) => (
    <Button key={label} variant={variant} aria-pressed={pressed} className={pressed ? css.pressed : undefined} onClick={onClick}>{label}</Button>
  );
  const locate = () => s.ask({ kind: "locate", agent: id });
  const actions = st === "missing"
    ? custom ? [btn("Add this program", s.addCustom, "primary")]
      : id === "agy" ? [btn("Locate an existing install", locate, "primary"), btn("Show official download page", () => useShell.getState().say("Official download page", `In MOSAIC this opens ${a.source} in your browser. Nothing is downloaded here.`, "mint"))]
      : [btn("Review install command", () => s.ask({ kind: "install", agent: id }), "amber"), btn("Locate an existing install", locate)]
    : st === "signedout" ? [btn(custom ? "Connect program" : `Connect with ${a.by}`, () => s.connect(id), "primary"), custom && btn("Remove", s.removeCustom)]
    : st === "failed" ? [btn("Try again", () => s.connect(id), "primary"), btn("Back to not authenticated", () => s.cancelConnect(id))]
    : st === "ready" ? [
        id !== "agy" && btn("Launch session", sessionsLater, "primary"),
        id !== "agy" && btn(s.def === id ? "Default agent ✓" : "Make default", () => s.makeDefault(id), undefined, s.def === id),
        btn("Disconnect", () => s.disconnect(id)),
      ]
    : [];

  const first = cmd.split(" ")[0];
  const found: [string, string?][] = [[`$ command -v ${first}`, "mu"], ["found on this computer (sample)", "mint"]];
  const term: [string, string?][] = st === "missing"
    ? a.install ? [[`$ command -v ${cmd}`, "mu"], [`${cmd}: not found`, "amb"], [`Install command published by ${a.by}:`, "mu"], [a.install], ["Nothing runs until you approve it, and nothing runs in this prototype.", "mu"]]
      : custom ? [["Nothing to show until you add a program.", "mu"]]
      : [["$ command -v agy", "mu"], ["agy: not found", "amb"], ["MOSAIC ships no install command for this agent.", "mu"]]
    : st === "installing" ? [[`$ ${a.install}`, "mu"], ["installing for this user (simulated)…"]]
    : st === "ready" ? [...found, ["Sample status: connected. No provider was contacted.", "mint"]]
    : [...found, st === "signingin" ? ["waiting for authentication…", "amb"] : st === "failed" ? ["authentication did not complete", "red"] : ["not authenticated", "amb"]];

  const facts: [string, string][] = [["Command", cmd], ["Account", a.account], ["Official source", a.source], ["Last used", s.used[id] ?? "Never"]];

  const lim = s.limits[id] ?? {};
  const limit = (key: PermKey, label: string, desc: string) => {
    const level = lim[key] ?? "allow";
    const value = level === "off" && (key === "read" || key === "edit") ? "Deny" : WORD[level];
    return { label, desc, level, value, change: () => s.cycleLimit(id, key) };
  };
  const perms = [
    limit("read", "Read files", "Project folders only"),
    limit("edit", "Edit files", "Inside the project"),
    limit("run", "Terminal commands", "Allow, Ask or Off"),
    limit("net", "Internet access", "Beyond the provider’s service"),
    { label: `Send content to ${custom ? "the program’s service" : a.by}`, desc: "Prompts, code it reads, command output. Off by default.", level: s.share[id] ? "allow" : "off", value: s.share[id] ? "Allow" : "Off", change: () => s.toggleShare(id) },
  ];

  return (
    <div className={css.detail}>
      <div className={css.main}>
        <button type="button" className={css.back} onClick={() => s.show("home")}><span aria-hidden="true">← </span>Overview</button>
        <div className={css.detailHead}>
          <AgentTile id={id} size={56} />
          <div className={css.grow}>
            <h1 className={css.h1detail}>{name}</h1>
            <p className={css.mu}>{custom ? "Your own agent. You are responsible for what it does." : `Third-party agent by ${a.by}. ${a.by} operates it and its sign-in.`}</p>
          </div>
        </div>
        <ul className={css.track} aria-label="Connection progress">
          {track.map(([k, v, tone]) => (
            <li key={k} data-tone={tone}><span>{k}</span><strong>{v}</strong></li>
          ))}
        </ul>
        {st === "signingin" && (
          <div role="status" className={css.signing}>
            <strong>Connecting · waiting for {provider}</strong>
            <p>{a.sign} MOSAIC cannot see your password, key or token, and the provider’s screens are not reproduced here.</p>
            <div className={css.actions}>
              <Button size={32} variant="amber" onClick={() => s.signedIn(id)}>Simulate: approved</Button>
              <Button size={32} onClick={() => s.connectFailed(id)}>Simulate: connection fails</Button>
              <Button size={32} onClick={() => s.cancelConnect(id)}>Cancel</Button>
            </div>
          </div>
        )}
        {st === "failed" && <div role="alert" className={css.failed}><strong>Connection failed (simulated)</strong><p>{a.fail}</p></div>}
        {st === "installing" && <div role="status" className={css.box}><strong>Installing (simulated)</strong><p className={css.mu}>Nothing is downloaded.</p></div>}
        {custom && st === "missing" && (
          <div className={css.box}>
            <strong>Describe your program</strong>
            <div className={css.fields}>
              <label>Agent name<input type="text" autoComplete="off" value={s.custom.name} placeholder="My agent" onChange={(e) => s.setCustom({ name: e.target.value })} /></label>
              <label>Start command<input type="text" autoComplete="off" spellCheck={false} value={s.custom.cmd} placeholder="my-agent --workspace ." onChange={(e) => s.setCustom({ cmd: e.target.value })} /></label>
            </div>
            <p className={css.note}>No keys or passwords here. Do not paste secrets into the command.</p>
          </div>
        )}
        {s.error && <p role="alert" className={css.error}>{s.error}</p>}
        <div className={css.detailActions}>{actions}</div>
        {(id === "claude" || id === "codex" || id === "gemini") && (st === "ready" || st === "signedout") && (
          <button type="button" className={css.forget} onClick={() => s.forget(id)}>Show the not-installed state (demo)</button>
        )}
        <h2 className={css.h2}>How connecting works</h2>
        <ol className={css.steps}>{a.how.map((t) => <li key={t}>{t}</li>)}</ol>
        <div className={css.term} data-theme="dark" role="group" aria-label="Sample terminal output (simulated)">
          {term.map(([text, tone]) => <p key={text} data-tone={tone}>{text}</p>)}
        </div>
        <dl className={css.facts}>
          {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      </div>
      <section className={css.access} aria-label={`Access for ${name}`}>
        <h2>Access for {name}</h2>
        <p className={css.note}>The most a new session with this agent may have. A session’s profile can narrow this, never widen it.</p>
        <ul className={css.perms}>
          {perms.map((p) => (
            <li key={p.label}>
              <div className={css.grow}>{p.label}<span className={css.desc}>{p.desc}</span></div>
              <button type="button" className={css.level} data-level={p.level} aria-label={`${p.label}: ${p.value}. Change`} onClick={p.change}>{p.value}</button>
            </li>
          ))}
        </ul>
        <p className={css.anything}>Anything else on this computer: <strong>no access</strong>. Other external data sharing: <strong>off</strong>.</p>
        <p className={css.note}>The agent also has its own permission settings; the stricter one applies. Data already sent to a provider cannot be recalled.</p>
      </section>
    </div>
  );
}
