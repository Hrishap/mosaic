# Components

Generated from the source files. "Inputs" are the values the parent passes in. Sizes are the design size. Parts show nothing useful on their own when their data comes from the desktop.

| Part | Size | Inputs | Contains | Used by |
|---|---|---|---|---|
| `AgentChanges` | 660 × 226 | v, onAct | - | Desktop |
| `AgentExplorer` | 220 × 834 | v, onAct | - | Desktop |
| `AgentFile` | 436 × 218 | v, onAct | - | Desktop |
| `AgentOverview` | 436 × 358 | v, onAct | - | Desktop |
| `AgentTerm` | 660 × 562 | v, onAct | - | Desktop |
| `AppAgent` | 728 × 502 | ag, onAct | - | Desktop |
| `AppCode` | 756 × 570 | none | - | Desktop, LookBlur, LookCompare, LookDepth, LookFrost, LookGlow |
| `AppFiles` | 760 × 466 | moved, folder, picked, onFolder, onOpen, onMenu, onOpenWith, onCopyFile, onDragFile, store, onStore, onLog, shown | - | Desktop, LookBlur, LookCompare, LookDepth, LookFrost, LookGlow |
| `AppGit` | 600 × 402 | ag, onAct | - | Desktop |
| `AppHub` | 1160 × 766 | v, onAct | HubAdd, HubDetail, HubHome, HubLaunch, HubPrefs, HubRooms, HubSessions | Desktop |
| `AppLedger` | 1040 × 666 | entries, onUndo | - | Desktop |
| `AppMemory` | 1260 × 794 | m, onAct | MemActivity, MemContext, MemOverview, MemPrivacy, MemSearch, MemSources | Desktop |
| `AppModes` | 1240 × 794 | m, onAct | ModeEditor, ModeHome, ModeSuggest | Desktop |
| `AppNotes` | 560 × 486 | note | - | Desktop, LookBlur, LookCompare, LookDepth, LookFrost, LookGlow |
| `AppPdf` | 700 × 726 | none | - | Desktop, LookBlur, LookCompare, LookDepth, LookFrost, LookGlow |
| `AppProject` | 260 × 402 | ag | - | Desktop |
| `AppRoom` | 1260 × 766 | v, onAct | RoomCopies, RoomList, RoomLive, RoomMerge, RoomReview, RoomSession, RoomSetup, RoomSummary, RoomTasks, RoomTests, RoomTracks | Desktop |
| `AppSafe` | 1080 × 706 | onLog | - | Desktop |
| `AppSettings` | 940 × 646 | prefs, section, onPref, onSection, account, onSession, memory | - | Desktop |
| `AppStore` | 1260 × 786 | store, onSw | SoftArt, SoftDetail, SoftLibrary, SoftPerms, SoftSources, SoftUpdates | Desktop |
| `AppTerm` | 520 × 316 | ran | - | Desktop, LookBlur, LookCompare, LookDepth, LookFrost, LookGlow |
| `AppWeb` | 760 × 486 | none | - | Desktop, LookBlur, LookCompare, LookDepth, LookFrost, LookGlow |
| `HubAdd` | 984 × 766 | v, onAct | - | AppHub |
| `HubDetail` | 984 × 766 | v, onAct | - | AppHub |
| `HubHome` | 984 × 766 | v, onAct | - | AppHub |
| `HubLaunch` | 984 × 766 | v, onAct | - | AppHub |
| `HubPrefs` | 984 × 766 | v, onAct | - | AppHub |
| `HubRooms` | 984 × 766 | v, onAct | RoomList | AppHub |
| `HubSessions` | 984 × 766 | v, onAct | - | AppHub |
| `LayerApproval` | 1372 × 900 | v, ag, req, onDecide | - | Desktop |
| `LayerCommand` | 1372 × 900 | context, spaceName, privateMode, start, onClose, onDone, onSearch, onHistory, onOpen, onUndo, testsFixed | - | Desktop |
| `LayerSearch` | 1372 × 900 | moved, grant, onClose, onOpen, onReveal, mem, onMemory | MemShot | Desktop |
| `LayerSpaces` | 1372 × 900 | spaces, current, onClose, onSwitch, onRestore, onSave, onSession | - | Desktop |
| `MemActivity` | 1040 × 794 | m, onAct | - | AppMemory |
| `MemAsk` | 1040 × 700 | m, onAct | MemShot | MemSearch |
| `MemColl` | 1040 × 740 | m, onAct | - | MemContext |
| `MemContext` | 1040 × 794 | m, onAct | MemColl | AppMemory |
| `MemOverview` | 1040 × 794 | m, onAct | - | AppMemory |
| `MemPreview` | 460 × 794 | p, onAct, meta, tall | MemShot | Desktop, MemSearch |
| `MemPrivacy` | 1040 × 794 | m, onAct | - | AppMemory |
| `MemSearch` | 1040 × 794 | m, onAct | MemAsk, MemPreview | AppMemory |
| `MemShot` | 520 × 320 | kind | - | LayerSearch, MemAsk, MemPreview |
| `MemSources` | 1040 × 794 | m, onAct | - | AppMemory |
| `ModeEditor` | 990 × 794 | m, onAct | ModePreview | AppModes |
| `ModeHome` | 990 × 794 | m, onAct | ModePreview | AppModes |
| `ModePreview` | 640 × 420 | pv, mini | - | ModeEditor, ModeHome, ModeReview, ModeSwitch |
| `ModeReview` | 1440 × 900 | m, onAct | ModePreview | Desktop |
| `ModeSuggest` | 990 × 794 | m, onAct | - | AppModes |
| `ModeSwitch` | 1440 × 900 | m, onAct | ModePreview | Desktop |
| `RoomConflict` | 1044 × 654 | v, onAct | RoomDiff | RoomReview |
| `RoomCopies` | 1344 × 704 | v, onAct | RoomDiff | AppRoom |
| `RoomDiff` | 900 × 420 | d | - | RoomConflict, RoomCopies, RoomReview, RoomSession |
| `RoomList` | 984 × 766 | v, onAct | - | AppRoom, HubRooms |
| `RoomLive` | 1344 × 704 | v, onAct | - | AppRoom |
| `RoomMerge` | 1344 × 704 | v, onAct | - | AppRoom |
| `RoomReview` | 1344 × 704 | v, onAct, compact | RoomConflict, RoomDiff | AppRoom, Desktop |
| `RoomSession` | 1344 × 704 | v, onAct | RoomDiff | AppRoom |
| `RoomSetup` | 1344 × 838 | v, onAct | - | AppRoom |
| `RoomSummary` | 1344 × 704 | v, onAct | - | AppRoom |
| `RoomTasks` | 1344 × 704 | v, onAct | - | AppRoom |
| `RoomTests` | 1344 × 704 | v, onAct | - | AppRoom |
| `RoomTracks` | 1344 × 704 | v, onAct | - | AppRoom |
| `SoftApp` | 760 × 520 | app, onSw | SoftArt | Desktop |
| `SoftArt` | 480 × 300 | kind, color, alt | - | AppStore, SoftApp, SoftDetail |
| `SoftDetail` | 1240 × 900 | app, onSw | SoftArt, SoftPerms | AppStore |
| `SoftLibrary` | 1240 × 800 | items, view, builtins, onSw | - | AppStore |
| `SoftPerms` | 520 × 420 | rows, onSw, appId | - | AppStore, SoftDetail |
| `SoftSources` | 1240 × 800 | sources, onSw | - | AppStore |
| `SoftUpdates` | 1240 × 800 | items, restart, onSw | - | AppStore |
| `SysAccess` | 360 × 300 | prefs, onPref, onClose | - | SysLogin, SysSetup |
| `SysBoot` | 1440 × 900 | hold, quick, onDone, onRecovery | - | Desktop |
| `SysLogin` | 1440 × 900 | mode, user, prefs, requests, running, onUnlock, onSwitch, onGuest, onPower, onPref, onRecovery, notes | SysAccess | Desktop |
| `SysNotePrefs` | 420 × 800 | nc, onN | SysRows | SysNotify |
| `SysNotify` | 470 × 900 | nc, onN | SysNotePrefs | Desktop |
| `SysQuick` | 420 × 760 | qs, onQ | SysQuickDetail | Desktop |
| `SysQuickDetail` | 420 × 760 | qs, onQ | SysRows | SysQuick |
| `SysRecovery` | 1440 × 900 | phase, reason, onAct, onReason | - | Desktop |
| `SysRows` | 420 × 300 | groups | - | SysNotePrefs, SysQuickDetail |
| `SysSetup` | 1440 × 900 | step, user, prefs, reached, editing, onGo, onUser, onPref, onEditing, onFinish | SysAccess | Desktop |
