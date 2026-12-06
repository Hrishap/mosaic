# Phase 3: session and notifications (design)

## Intent
Phases 0 to 2 gave a desktop with the ask, review, approve, undo loop. Phase 3 adds the frame around it: how the computer starts, who is signed in, how it is locked, what it says to you while you work, and the quick controls. Done when (docs/09) the Startup and Notifications scenes match their screenshots, with keyboard use and both Reduce settings passing.

## Goals
Boot, setup (welcome and five steps), sign-in, lock, recovery, sleep and off screens, guest session, safe startup mode; notification centre, banners, notification settings, Focus, quick settings and its flyouts (Wi-Fi, Bluetooth, Sound, Display, Focus), Adaptive Mode offer card.

## Not goals
- Real authentication, real network, Bluetooth, audio or display control. Everything is simulated and labelled. No password, PIN or token is stored or sent; setup stores only that a secret was chosen.
- Modes behind the offer card (Phase 4: the card opens the same `Not built yet (Phase 4)` toast), Software Center, Memory, agent approvals (Phases 4 to 6). Notification samples from those apps are plain data whose destination toasts the phase.
- Clipboard history (stays Phase 3 only if cheap: left out here, toast kept).

Failure even if it works: an approval answered from the lock screen, a password or PIN written to storage, setup left half-applied after leaving it, a banner that steals focus, a Focus rule that holds an approval or an error.

## Constraints
CLAUDE.md, docs/02, docs/03, docs/06 (Stage and session, Notifications), docs/07. Behaviour follows `design/source/Desktop.dc.html` (`initSession`, `toPhase`, `enter`, `signOut`, `recover`, `deliver`, `nc*`) and `Sys*.dc.html`. No new dependency.

## Decided
- **Two plans, one branch and PR each**, each written just before it is built.

| Plan | Contents | Done when |
|---|---|---|
| 3a Session | Session slice and persistence, boot, setup flow with live preview and rollback, sign-in, lock, guest, power, recovery, sleep and off, entry points (Spine menu, Settings session rows, Ctrl Alt L) | Scenes `startup boot welcome profile look ai perms setupreview login lock recovery`; first boot to desktop; lock, sign out and recovery paths |
| 3b Notifications and quick settings | Notification engine (priority, Focus holding, snooze rules, banners cap 3, 7 s), centre, settings, quick panel and flyouts, Focus, mode offer card, lock-screen notification previews fed by the real list | Scenes `notify banner noteprefs quick wifi focus modeoffer noteempty noteexpanded locknotes bluetooth sound display`; Ctrl Alt N and Ctrl Alt Q |

- **The desktop stays the default.** `/` and every existing scene open on the desktop with setup counted as done, so Phase 1 and 2 tests keep passing. Only `?scene=startup` starts at boot with a blank profile and saves progress; every other session scene is a state and writes nothing.
- **Session screens are a full-stage layer above the desktop,** drawn only while the phase is not `desktop`. The desktop and Spine are inert and hidden from assistive tech under it; no key or event reaches them.
- **Sign-in is a demonstration.** Password: 4 or more characters; PIN: 6 digits; the text `wrong` always fails; 3 failures pause entry for 8 s. The screen says so.
- **Setup preview is live and reversible:** the preferences at entry are kept; leaving setup without finishing (recovery, restart) restores them.
- **Setup completion** records a final History entry (`System`, `Finished first-time setup`, no Undo, says why) and toasts a welcome.
- **Persistence:** `mosaic.setup.v1` = `{v:1, done, step, reached, user (no secret), prefs subset}`; `mosaic.system.v1` keeps notifications in 3b. Reset demo data clears both.
- **Sign out and restart stop** any AI run, Safe Space run and (later) agent runs; lock keeps them but nothing can approve while locked.

## Left to the builder
Component and file boundaries within docs/07, copy not given by the source, exact timings of the boot animation within the source's values.
