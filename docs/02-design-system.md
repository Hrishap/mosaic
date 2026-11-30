# Design system (from board 00b, "Design system v2")

Source: `design/source/SystemV2.dc.html`, screenshot `design/screens/SystemV2.jpg` (the screenshot may clip the lower sections; the source is complete). Direction: `Spec.dc.html`.

## Principles
1. Windows are the work. No home dashboard.
2. One Spine. A single left edge holds launch, places, running apps, status and time.
3. Asymmetry carries rank. The leading window is larger and inverted; equal quarters are never the default.
4. Cut, don't round. Slanted tabs, one clipped corner, hard offset shadows. (Glass and glow: see docs/03 for the approved exceptions.)
5. Consent is a line. Reading above the amber gate, changing below it.

## Colour
| Token | Dark | Light | Job |
|---|---|---|---|
| `--ink` | #12171D | #DCE2DE | Ground, wallpaper base |
| `--spine` | #0D1116 | #F6F8F5 | The Spine |
| `--win` | #1C242D | #FBFCFA | Window body |
| `--win2` | #252F39 | #EDF1EE | Panels, menus, sidebars |
| `--win3` | #33414D | #DDE4E0 | Controls, hover, menu highlight |
| `--tab` | #303D48 | #C3CEC8 | Inactive tab |
| `--tx` | #F1F4F2 | #151A20 | Text; the active tab is this colour, inverted |
| `--mu` | #9FB1BB | #46565F | Secondary text |
| `--mint` | #70D6C2 | #70D6C2 | Active, safe, done (fill) |
| `--mintx` | #70D6C2 | #0B5E51 | Mint as text |
| `--amb` / `--ambx` | #E9AD69 / #E9AD69 | #E9AD69 / #7A490B | Approval, isolation, caution (fill / text) |
| `--red` | #F28B82 | #A8231C | Destructive only |

The terminal stays dark in both themes. Workspace colours: DevPulse mint, Thesis amber, Demo reel coral (#E0A090).

## Type
| Use | Spec |
|---|---|
| Workspace number | Geist 700, 92 px, -0.06em |
| Command and search fields | Geist 500, 38-40 px, -0.035em |
| Window and panel heading | Geist 600, 24 px, -0.03em |
| Section heading | Geist 600, 15-19 px |
| Interface text | Geist 400, 13/20 px |
| Code, paths, times, counts | JetBrains Mono, 11-12 px |
| Label | Geist 700, 11 px, 0.04em |

Large type belongs to the wallpaper and command or search fields, never to window headers.

## Geometry
- Radius 0. One cut corner: 9 px primary actions and tiles, 14 px menus and cards, 16 px result bars.
- Spacing: 4, 8, 12, 16, 24, 32. Desktop gutters 16. Menu side padding 14.
- Shadows (no blur): active window 16/16, black 48% dark, 22% light. Inactive 6/6, 18% dark, 6% light. Menus, toasts, banners 12/12.
- Inactive windows: saturation 60%, brightness 78% (93% in light).

## Shell measures
| Part | Value |
|---|---|
| Stage | 1440 × 900; layers use the 1372 × 900 area right of the Spine |
| Spine | 68 px |
| Window tab | 34 px high, 62% of window width, minimum 300, 20 px slant |
| Window body | 3 px top edge; window minimum 340 × 220 |
| Resize | right edge, bottom edge, 18 px stepped corner |
| Snap | left 808 px, right 516 px, top fills; mint outline previews |
| Menus | 272 px wide, 32 px items, clamped to screen, destructive last |
| Drop targets | 236 × 64 px, only while dragging |
| Buttons | 32, 40 or 46 px high |

Window states: active, inactive, linked (mint edge), minimized, maximized, isolated (amber stripes, 5 px amber border).

## Motion
Easing `cubic-bezier(.2,.8,.2,1)` unless noted.

| Event | Duration |
|---|---|
| Window opens | 240 ms (the prototype code uses 220 ms; use 240). Rises from lower left, from 97% |
| Arrange, maximize | 320 ms |
| Minimize, show desktop | 180-200 ms ease-in, toward the Spine |
| Close | 180 ms ease-in |
| Workspace restore | +55 ms per window, up to six steps |
| Layers | 180 ms fade and 12 px lift |
| Menus, snap preview | 120 ms |
| Focus change | 200 ms |
| Toast | stays 7 s |

Reduce motion (setting or operating system) turns animation off.

## Components and writing
- Amber is the only button colour that approves a change. Focus: 2 px mint outline inside the control.
- Status badges are words: Read only, Needs approval, Skipped, Done, Undone, Cannot undo.
- Menu: title and context, actions, destructive item last in red.
- Conversation: mint bar = answered from named sources; amber bar = missing or hidden context.
- Toast: what happened and where to find it.
- Icons: 32 grid with cut top-right corner and one flat dark glyph; system glyphs on a 24 grid, filled, square ends.
- Before an action: say what will change, where, and whether it can be undone.

## Accessibility acceptance
Keyboard reaches everything; focus visible; layers focus their field on open and return focus on close; Esc closes the top layer; roles and names on dialogs, menus and tabs; live regions for status; 4.5:1 text contrast in both themes; higher-contrast and interface-scale settings (90, 100, 110, 125%) honoured.
