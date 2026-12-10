"use client";

// Source: design/source/HubAdd.dc.html. Choosing a provider only opens its page; nothing is installed or signed in.
import { agentName, type AgentId } from "../../features/agents/engine";
import { AGENTS } from "../../features/agents/fixtures";
import { useAgents } from "../../features/agents/store";
import { AgentTile } from "./AgentTile";
import { CONNECTION, toneOf } from "./Home";
import css from "./Hub.module.css";

const CARDS: [AgentId, string][] = [
  ["claude", "The command-line tool opens your browser. You sign in on Anthropic’s own page."],
  ["codex", "Codex offers “Sign in with ChatGPT” or another method of its own. You choose inside Codex."],
  ["gemini", "Gemini CLI asks how to authenticate. You complete it in the CLI with Google."],
  ["custom", "Name a command-line program you already trust. It handles its own sign-in."],
];

export function Add() {
  const s = useAgents();
  return (
    <div className={`${css.page} ${css.addPage}`}>
      <h1 className={css.h1small}>Add an agent</h1>
      <p className={css.intro}>Pick a provider. You connect through the provider’s own supported sign-in. MOSAIC never asks for a password, API key or token.</p>
      <div className={css.cards}>
        {CARDS.map(([id, how], i) => {
          const st = s.st[id], name = agentName(s, id);
          return (
            <button key={id} type="button" className={`${css.card} ${i === 0 ? css.first : ""} ${i > 1 ? css.short : ""}`} data-custom={id === "custom" || undefined} style={{ boxShadow: `inset 0 5px 0 var(${AGENTS[id].tone})` }} aria-label={`Choose ${name}`} aria-describedby={`hub-add-${id}`} onClick={() => s.show("detail", id)}>
              <span className={css.cardHead}>
                <AgentTile id={id} size={i === 0 ? 56 : 46} />
                <span>
                  <span className={css.cardName}>{name}</span>
                  <span className={css.by}>by {id === "custom" ? "you · for future extensions" : AGENTS[id].by}</span>
                </span>
              </span>
              <span className={css.how}>{how}</span>
              <span id={`hub-add-${id}`} className={css.cardFoot}>
                <span className={css.conn} data-tone={toneOf(st)}>{st === "missing" ? "Not installed" : CONNECTION[st]}</span>
                <span className={css.cta}>{st === "ready" ? "Manage" : st === "missing" ? "Set up" : "Connect"} <span aria-hidden="true">→</span></span>
              </span>
            </button>
          );
        })}
      </div>
      <button type="button" className={css.link} onClick={() => s.show("detail", "agy")}>Also on this system list: Antigravity CLI by Google <span aria-hidden="true">→</span></button>
    </div>
  );
}
