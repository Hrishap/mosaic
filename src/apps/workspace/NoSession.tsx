"use client";

import { useAgents } from "../../features/agents/store";
import { Button } from "../../ui/Button";
import css from "./Workspace.module.css";

export default function NoSession() {
  return (
    <div className={css.none}>
      <h2>No session selected</h2>
      <p>Open one from Agent Hub.</p>
      <Button size={32} onClick={() => useAgents.getState().openHub("sessions")}>Open sessions</Button>
    </div>
  );
}
