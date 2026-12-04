"use client";

import { useState } from "react";
import { NOTE } from "./fixtures";
import css from "./App.module.css";

export default function NotesApp() {
  const [text, setText] = useState(NOTE.text); // local state only, nothing persisted
  return (
    <div className={css.root}>
      <h2 className={css.title}>{NOTE.title}</h2>
      <p className={css.meta}>
        {NOTE.path} · <span>Simulated: edits stay in this tab and are not saved</span>
      </p>
      {/* Typing must never reach window or shell shortcuts. */}
      <textarea
        className={css.editor}
        aria-label={`Edit ${NOTE.file}`}
        value={text}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
    </div>
  );
}
