# Task 5 report: Safe Space window and entry points
Changes: new src/apps/safe/{App.tsx,App.module.css}; AppId/APPS/AI_BLIND `safe`, appBody, scene `safe` (120,56,1130x780), Spine button now opens it (no running tile), Spaces HOLDS.safe, `--amb2:#DB9C55`, Window `data-app` + striped tab / 5 px amber body CSS, Files toolbar `Run in Safe Space` + Enter + status text for f1, search item `safe` (typed queries only), OPEN_NAME exported from the store.
Tests: scenes, search engine (also `apps` query now yields two results), launcherApps, contrast (--on-amb on --amb2), e2e phase2c (4 safe tests incl. axe per phase, both themes); desktop.spec later-phase toast list loses Safe Space.
Gate: lint, typecheck, 461 unit, build clean; e2e 256 total: 254 passed on the full run, the 2 failures (known flake "Close removes the window within 200 ms" and a toast status-region test hit by a collision with a second concurrent run) both pass alone.
Deviations: on Cancel of discard focus goes to the row's first button (Keep environment), per plan. Focus effect treats the window's own tab buttons as "mine" so a reopened window still moves focus.
Deferred minors: none.
