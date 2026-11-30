# Approved effects (from Look v3)

Idea: effects carry meaning. Work surfaces stay solid. System layers get light and depth.

These four are approved. They override "no glass, glow or gradient" in board 00b only as written here. Reference: `LookBlur`, `LookGlow`, `LookDepth`, `LookCompare` in `design/source/` and `design/screens/`.

## 1. Blur and dim behind MOSAIC AI and Search
- Desktop behind the layer: `filter: blur(24px)`, plus a veil of rgba(0,0,0,.35) dark or rgba(21,26,32,.35) light, covering the stage right of the Spine. 180 ms ease.
- The Spine is not blurred. The layer is solid `--win`, 14 px cut corner, 16 px hard shadow.
- Shown in the exploration as a panel 880 px wide at stage x 330, y 44. This replaces the full-stage AI and Search layers. See open question 1 for how the complete layer content fits.

## 2. AI state glow
Only the AI glows, only one glowing element at a time.

| State | Treatment |
|---|---|
| Reading | Mint aura, breathing 2.4 s (opacity .35 to 1). A 2 px scan line runs across each "MOSAIC sees" chip being read (1.2 s, 0.3 s stagger). |
| Waiting for approval | Amber aura, steady (opacity .8). Amber line 5 px with `drop-shadow(0 0 4px rgba(233,173,105,.7))`. |
| Running | No aura. Light flows down the running step's number block (1 s) and sweeps the row (1.3 s). Each finished step is stamped (240 ms). |
| Done | No aura. Result bar: `inset 4px 0 0 #70D6C2, 0 0 18px rgba(112,214,194,.4)`. |
| Idle, error, stopped | No glow. |

Aura: dark `0 0 68px 14px` at 80% of the state colour; light `0 0 64px 16px` at 100%. Draw it on a separate element behind the panel and animate opacity only. Every state also has words; the glow never carries meaning alone.

## 3. Soft ambient shadow under the hard shadow
Active window adds `0 24px 48px rgba(0,0,0,.25)`; inactive adds `0 12px 28px rgba(0,0,0,.16)`.

## 4. Reduce transparency
A setting beside Reduce motion, in Settings, Quick Settings and setup. With either one on:
- No blur. Keep the 35% dim.
- No glow. AI panel gets `inset 0 0 0 2px` mint or amber for its state; running step gets a 2 px mint inset; result bar a 2 px mint edge.
- No ambient shadow. Short 150 ms fades.
Also follow `prefers-reduced-motion` and `prefers-reduced-transparency`, and fall back to solid when `backdrop-filter` or filters are unsupported.

## Not approved
| Effect | Status |
|---|---|
| Frosted Spine and panels | Optional, off. Do not build in the first version. |
| Living wallpapers, split-flap number | Optional, off. |
| Pointer light | Dropped. |
| Glowing snap targets | Dropped. Keep the mint outline preview. |

`LookCompare` shows a frosted Spine and living wallpaper in its middle column. Do not copy those parts.

Keyframes:
```css
@keyframes ai-breathe { 0%,100% { opacity:.35 } 50% { opacity:1 } }
@keyframes ai-scan    { from { left:-40% } to { left:100% } }
@keyframes ai-flow    { from { top:-45% } to { top:100% } }
@keyframes ai-sweep   { from { transform:translateX(-100%) } to { transform:translateX(260%) } }
@keyframes ai-stamp   { from { opacity:0; transform:scale(1.5) } to { opacity:1; transform:none } }
```
