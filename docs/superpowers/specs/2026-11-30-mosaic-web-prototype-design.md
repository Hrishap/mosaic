# MOSAIC OS web prototype: design

Status: awaiting approval. The handoff (`mosaic-handoff.zip`: CLAUDE.md, docs/01–10, tokens, design/source) is the product and visual spec. This file only records scope and build decisions on top of it.

## Intent
A simulated, static web prototype of MOSAIC OS for showing the idea to developers: restore a workspace, ask MOSAIC AI for a plan, approve, undo. No backend, no real commands, no credentials.

## Scope (decided: full)
Phases 0–7 of docs/09 Track A, in order. Track B (real Linux shell) is out of scope.
0 Foundations · 1 Desktop · 2 Core flows · 3 Session and notifications · 4 Memory, Modes, Software · 5 Agents · 6 Rooms · 7 Release.
A phase is done only when its docs/09 checks pass (lint, type check, unit, e2e, axe, visual by eye).
Checkpoint: after Phase 2 the public demo script (docs/01) must work, so a release is possible before 3–6.

## Non-goals / anti-goals
Touch or phones; sizes other than 1440×900 (setup 1280×800); real shell, Git, agents or installs; any real credential field; claiming anything is really connected. Anti-goal: a pretty shell where approve/undo rules (CLAUDE.md product rules) are not enforced.

## Approaches considered
1. Port Desktop.dc.html feature by feature into a typed, tested Next.js app (chosen; docs/07 prescribes it).
2. Translate the .dc.html files mechanically into one big component (rejected: untestable, handoff says not to).
3. Canvas/WebGL stage (rejected: breaks accessibility and real-button rule).

## Decisions (my calls, correctable)
- Stack as docs/07: Next.js App Router with `output: 'export'`, React, TypeScript strict, zustand, CSS Modules on tokens.css, vitest, Playwright, axe. Versions pinned to what `create-next-app` installs; TS 7 only if tooling supports it.
- Project root: `C:\Users\hrish\OneDrive\Desktop\mosaic`; handoff unzipped there, `git init`, CLAUDE.md at root. Note: OneDrive sync of `node_modules` is slow; I will add `node_modules`/`.next` to .gitignore and suggest excluding them from OneDrive.
- Structure, state slices, localStorage keys, scenes, scheduler, fictional clock (Fri 27 Nov 2026 14:20): exactly docs/07.
- One feature = one commit, each with tests. Dependencies beyond docs/07 need your ask.
- Phase 2 open questions (docs/10 items 1–4): I propose answers when Phase 2 starts and check them visually before accepting.

## Left to the builder
Exact component APIs, CSS for clip-paths and effects (docs/03), engine internals, fixture content.

## Risks
Browser-reserved shortcuts (Ctrl K); blur/glow performance on integrated GPUs; font licences; Desktop.dc.html size (search by method name).
