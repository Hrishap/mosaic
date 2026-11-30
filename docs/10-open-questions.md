# Open questions and known gaps

## Decide before Phase 2
1. **AI and Search as panels.** Look v3 shows an 880 px panel with sample content. The current full layers (1372 × 900) have facets, results, preview, plan editing and review, which are not redrawn for a panel. Proposed: keep their content and layout, inset the panel 44 px from the top, right and bottom and 16 px from the Spine so the blur shows around it; then adjust widths. Check it visually before accepting.
2. **Reduce transparency control** has no design in Settings, Quick Settings or setup. Reuse the existing toggle row beside the animation setting.
3. **Which layers blur.** Approved for AI and Search only. Spaces, launcher and window switcher stay as they are.
4. **00b board** still says no glass, glow or blur. Update it on the canvas to match docs/03.

## Not designed
- Sizes other than 1440 × 900 (except setup at 1280 × 800), touch and phones
- Interactive multi-display and gestures (proposals only)
- Device Bridge
- Spaces and window switcher in the v3 style
- Real error states for network, disk or model failures beyond those shown

## Differences between sources
- Window-open time: 240 ms in 00b, 220 ms in the prototype. Use 240.
- Inactive window dimming: 00b and the prototype use 60% / 78%; Look v3 boards used a softer value. Use 00b.
- The blueprint describes a top command strip and rail. The current design replaces both with the Spine. Follow the current design.
- `Handoff.dc.html` and `System.dc.html` belong to the first direction and are archived.

## Check before building
- Shortcut conflicts with browsers and KDE
- Contrast of every new surface, in code
- What each agent command-line tool really exposes; install commands on board 16 were noted on 28 November 2026 and should be re-checked against official documentation
- Name and trademark clearance
- Font licences for redistribution in a disk image
